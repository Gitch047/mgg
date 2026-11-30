#!/usr/bin/env node
/**
 * scripts/audit-pristine.mjs — the "pristine code" audit (Version 6.7 discussion).
 *
 * Checks the SHIPPED app tree (src/**, public/**, package.json deps, prisma models):
 *   1. src files nobody imports (entries exempt: page/layout/route/layout css/middleware)
 *   2. named exports from src/lib/* that nothing references
 *   3. API routes nothing in src/ or tests/ calls (URL derived from folder path)
 *   4. package.json dependencies nothing imports (config files checked too)
 *   5. Prisma models nothing queries (db.<model>)
 *   6. public/ files nothing references
 *   7. src/ files git IGNORES (v6.15.1: the silent-loss tripwire — an
 *      unanchored ignore rule once hid a whole route from every commit, and
 *      a sandbox recycle then destroyed the only copy)
 * Read-only: prints a report, changes nothing.
 */
import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { join, relative, basename, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

// Version 6.13 — the root is WHERE THE SCRIPT LIVES, not a hardcoded machine
// path: this script ships inside the delivery zip, so it must work on any
// machine (Windows included) with no edits.
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = join(ROOT, 'src');
const problems = { files: [], exports: [], routes: [], deps: [], models: [], public: [], gitignored: [] };

// ---------- gather sources ----------
function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}
const srcFiles = walk(SRC);
const srcRel = srcFiles.map((p) => relative(SRC, p).replaceAll('\\', '/'));
const readSrc = (rel) => readFileSync(join(SRC, rel), 'utf8');
const allSrcText = srcRel.map((rel) => readSrc(rel)).join('\n@@FILE@@\n');

// ---------- 1. src files nobody imports ----------
const isEntry = (rel) =>
  /(^|\/)(page|layout|route)\.tsx?$/.test(rel) ||
  /(^|\/)globals?\.css$/.test(rel) ||
  rel === 'middleware.ts' ||
  rel === 'proxy.ts' || // Next.js 16 convention: proxy.ts auto-loaded (was middleware.ts)
  rel === 'app/favicon.ico';
const aliasOf = (rel) => {
  const noExt = rel.replace(/\.(tsx?|css|ico)$/, '');
  return [`@/${noExt}`, `./${noExt}`, `../${noExt}`];
};
for (const rel of srcRel) {
  if (isEntry(rel)) continue;
  const base = basename(rel).replace(/\.(tsx?|css)$/, '');
  // a file is "referenced" if any OTHER file's text mentions its alias path OR its unique basename as an import
  const others = srcRel
    .filter((r) => r !== rel)
    .map((r) => readSrc(r))
    .join('\n@@FILE@@\n');
  const aliases = aliasOf(rel);
  const importRegex = new RegExp(
    `from ["'][^"']*\\/${base}["']|from ["']\\./${base}["']|import\\(["'][^"']*\\/${base}["']\\)`,
  );
  const referenced =
    aliases.some((a) => others.includes(a)) || importRegex.test(others);
  if (!referenced) problems.files.push(rel);
}

// ---------- 2. unused named exports in src/lib ----------
for (const rel of srcRel.filter((r) => r.startsWith('lib/') && r.endsWith('.ts'))) {
  const text = readSrc(rel);
  const exportRe = /export\s+(?:async\s+)?(?:function|const|class|type|interface|enum)\s+([A-Za-z0-9_]+)/g;
  const othersText = srcRel
    .filter((r) => r !== rel)
    .map((r) => readSrc(r))
    .join('\n@@FILE@@\n');
  let m;
  while ((m = exportRe.exec(text))) {
    const name = m[1];
    if (['mmgFetch', 'db', 'prisma'].includes(name)) continue;
    const re = new RegExp(`\\b${name}\\b`);
    if (!re.test(othersText)) problems.exports.push(`${rel} :: ${name}`);
  }
}

// ---------- 3. API routes nobody calls ----------
const routeFiles = srcRel.filter((r) => /(^|\/)route\.tsx?$/.test(r));
const clientText = srcRel
  .filter((r) => !/(^|\/)route\.tsx?$/.test(r))
  .map((r) => readSrc(r))
  .join('\n@@FILE@@\n');
const testsDir = join(ROOT, 'tests');
const testsText = (existsSync(testsDir) ? walk(testsDir) : [])
  .concat(
    // the version suites live in scripts/ as .mjs files
    walk(join(ROOT, 'scripts')).filter((p) => p.endsWith('.mjs') && /test|smoke/.test(basename(p))),
  )
  .map((p) => readFileSync(p, 'utf8'))
  .join('\n@@FILE@@\n');
for (const rf of routeFiles) {
  let url = rf.replace(/^app\//, '/').replace(/\/?route\.tsx?$/, '');
  if (url === 'api') url = '/api';
  const staticPrefix = url.split('/[')[0]; // /api/documents/[id]/file -> /api/documents
  if (url === '/api/auth/[...nextauth]') continue; // NextAuth handler, framework-called
  const hit =
    clientText.includes(staticPrefix) ||
    testsText.includes(staticPrefix) ||
    clientText.includes(`'${url}'`) ||
    clientText.includes(`"${url}"`);
  if (!hit) problems.routes.push(url);
}

// ---------- 4. unused dependencies ----------
const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
const configTexts = ['tailwind.config.ts', 'next.config.ts', 'postcss.config.mjs', 'prisma/schema.prisma', 'components.json']
  .map((f) => {
    try { return readFileSync(join(ROOT, f), 'utf8'); } catch { return ''; }
  })
  .join('\n');
const everything = allSrcText + '\n' + configTexts + '\n' + testsText;
const tooling = new Set([
  'typescript', '@types/node', '@types/react', '@types/react-dom', '@types/bun',
  'eslint', 'eslint-config-next', '@eslint/eslintrc', 'tailwindcss', 'tailwindcss-animate',
  'tailwind-merge', 'postcss', 'prettier', 'prettier-plugin-tailwindcss', 'prisma', 'next',
  'react', 'react-dom', '@tailwindcss/postcss',
]);
for (const dep of Object.keys(pkg.dependencies || {})) {
  if (tooling.has(dep)) continue;
  const re = new RegExp(`["']${dep.replace(/\//g, '\\/')}["']|from ["']${dep.replace(/\//g, '\\/')}`);
  if (!re.test(everything)) problems.deps.push(dep);
}
for (const dep of Object.keys(pkg.devDependencies || {})) {
  if (tooling.has(dep)) continue;
  const re = new RegExp(`["']${dep.replace(/\//g, '\\/')}["']|from ["']${dep.replace(/\//g, '\\/')}`);
  if (!re.test(everything)) problems.deps.push(`${dep} (dev)`);
}

// ---------- 5. Prisma models nothing queries ----------
const schema = readFileSync(join(ROOT, 'prisma/schema.prisma'), 'utf8');
const modelRe = /^model\s+([A-Za-z0-9_]+)/gm;
let mm;
while ((mm = modelRe.exec(schema))) {
  const model = mm[1];
  const re = new RegExp(`db\\.${model[0].toLowerCase()}${model.slice(1)}\\b`);
  const used = re.test(allSrcText) || re.test(testsText) || re.test(walk(join(ROOT, 'scripts')).map((p) => readFileSync(p, 'utf8')).join('\n'));
  if (!used) problems.models.push(model);
}

// ---------- 6. public/ files nothing references ----------
const PUBLIC_EXEMPT = new Set([
  'latest.zip', // delivery alias written by the packaging script, served via the gateway
  'download.html', // chat-delivery page written by the packaging script, served via the gateway
  'robots.txt', // crawler convention, read by crawlers not by code
]);
const pubDir = join(ROOT, 'public');
if (existsSync(pubDir)) {
  for (const p of walk(pubDir)) {
    const name = basename(p);
    if (PUBLIC_EXEMPT.has(name)) continue;
    if (!allSrcText.includes(name) && !configTexts.includes(name) && !testsText.includes(name)) {
      problems.public.push(relative(ROOT, p));
    }
  }
}

// ---------- 7. src/ files git IGNORES (the silent-loss tripwire) ----------
// Any src/ file git would refuse to track is one sandbox recycle away from
// vanishing with NO commit to restore it from. This check must stay quiet
// on a healthy tree — anything it names is a live incident.
try {
  const ignored = execSync('git ls-files --others --ignored --exclude-standard -- src/', {
    cwd: ROOT,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  })
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  problems.gitignored.push(...ignored);
} catch {
  problems.gitignored.push('(git unavailable here — check skipped)');
}

// ---------- report ----------
const section = (title, items) => {
  console.log(`\n== ${title} ==`);
  if (!items.length) console.log('  clean');
  else items.forEach((i) => console.log('  ' + i));
};
section('1. src files nobody imports', problems.files);
section('2. unused named exports in src/lib', problems.exports);
section('3. API routes with no client/test caller', problems.routes);
section('4. unused dependencies', problems.deps);
section('5. Prisma models nothing touches', problems.models);
section('6. public/ files nothing references', problems.public);
section('7. src/ files git ignores (would be lost in a recycle)', problems.gitignored);
console.log(
  `\nTotals: ${problems.files.length} files, ${problems.exports.length} exports, ${problems.routes.length} routes, ${problems.deps.length} deps, ${problems.models.length} models, ${problems.public.length} public files, ${problems.gitignored.length} gitignored src files.`
);
