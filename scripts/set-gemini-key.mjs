#!/usr/bin/env node
/**
 * scripts/set-gemini-key.mjs — one-command Gemini enablement (Version 6.15.1).
 *
 * WHY THIS EXISTS: the shipped zip's .env carries an EMPTY GEMINI_API_KEY on
 * purpose (the Version 6.9 packaging rule — the download page is public, and
 * a live key inside a publicly downloadable zip would leak to anyone who
 * downloads it). The Gemini panel then honestly says "not set up". This
 * helper closes that gap in one command, run inside the unzipped folder:
 *
 *     node scripts/set-gemini-key.mjs YOUR_KEY
 *
 * It rewrites the GEMINI_API_KEY line in THIS copy's .env only, prints a
 * masked confirmation (never the whole key), and reminds you to restart.
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const ENV_PATH = join(ROOT, '.env');

// v6.36 — a CLI argument is visible in shell history and the process list.
// Prefer piping the key with GEMINI_KEY_FROM_STDIN=1. The argument form stays
// for compatibility with the published setup notes.
async function readPipedKey(): Promise<string> {
  let data = '';
  for await (const chunk of process.stdin) data += chunk;
  return data.trim();
}
const key = (process.env.GEMINI_KEY_FROM_STDIN ? await readPipedKey() : (process.argv[2] ?? '')).trim();

if (!key) {
  console.error('Usage: echo -n "KEY" | GEMINI_KEY_FROM_STDIN=1 node scripts/set-gemini-key.mjs');
  console.error('       node scripts/set-gemini-key.mjs YOUR_GEMINI_KEY   (argument stays in shell history)');
  console.error('Get a free key at https://aistudio.google.com/app/apikey');
  process.exit(1);
}
if (!existsSync(ENV_PATH)) {
  console.error(`No .env found at ${ENV_PATH}`);
  console.error('Run this from inside the unzipped app folder (the one that contains package.json).');
  process.exit(1);
}
if (!/^(AIza|AQ\.)/.test(key)) {
  console.log('Heads-up: that does not look like a Google API key (real ones start with "AIza" or the newer "AQ.").');
  console.log('Saving it anyway — the Gemini panel will tell you if the key is rejected.');
}

const env = readFileSync(ENV_PATH, 'utf8');
const LINE = `GEMINI_API_KEY=${key}`;
const next = /^GEMINI_API_KEY=.*$/m.test(env)
  ? env.replace(/^GEMINI_API_KEY=.*$/m, LINE)
  : `${env.replace(/\s*$/, '')}\n\n# ── Gemini (the editor's AI assistant) ────────────────────────────\n${LINE}\n`;
writeFileSync(ENV_PATH, next);

console.log(`GEMINI_API_KEY saved (${key.length} characters). The value is not printed.`);
console.log('Now restart the app: stop it, then npm run dev (or npm run start for the production build).');
console.log('The Gemini panel should greet you instead of the "not set up" notice.');
