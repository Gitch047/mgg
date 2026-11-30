// scripts/copy-standalone.mjs — the post-build step for MMG Drive.
// Run automatically by "npm run build" (right after "next build" finishes).
// You never need to run it by hand.
//
// ─────────────────────────────────────────────────────────────────────────────
// WHAT IT DOES (three jobs, all cross-platform — no "cp" command needed, so
// it works identically on Windows, macOS and Linux)
//
//   1. Copy .next/static  →  .next/standalone/.next/static
//      (the compiled CSS and JavaScript bundles the production server serves)
//   2. Copy public/  →  .next/standalone/public
//      (static files like logo.svg and robots.txt)
//   3. Write .next/standalone/.env with the ABSOLUTE database address,
//      every secret from the root .env (AUTH_SECRET above all — NextAuth
//      cannot sign cookies without it), plus the split-brain guard below.
//
// ─────────────────────────────────────────────────────────────────────────────
// WHY JOB 3 WRITES AN ABSOLUTE ADDRESS (the 60-second story behind the fix)
//
// The .env in the project root says  DATABASE_URL=file:../db/custom.db  — a
// RELATIVE address. "Relative to what?" is the whole bug: Prisma anchors a
// relative SQLite path to the folder of the GENERATED CLIENT. In dev that
// anchor resolves back into your project and everything works. In the
// standalone build the client lives in .next/standalone/node_modules/, so
// the same relative path now points somewhere that does not exist. SQLite
// answers: Error code 14, "cannot open the database file" — and every sign-in
// failed with a server error.
//
// Version 1 copied the root .env into the standalone folder unchanged, which
// carried the relative address into production and produced exactly that
// failure. The 100% reliable cure: at build time, write the ABSOLUTE path of
// the one true database into .next/standalone/.env. Absolute means "relative
// to what" has no answer to guess. One address, one database, no ambiguity.
//
// WHY IT DELETES .next/standalone/db (the split-brain guard)
//
// An earlier workaround COPIED db/custom.db into .next/standalone/db/. That
// made the error disappear and created a trap: the server opened the COPY,
// writes went into the copy and never back to the real database, and every
// rebuild overwrote the copy with a build-time snapshot. Two databases that
// slowly disagree = split-brain. This script deletes any copy it finds and
// prints a loud message, so the mistake can never hide.
// ─────────────────────────────────────────────────────────────────────────────

import { cpSync, existsSync, readFileSync, rmSync, writeFileSync, statSync } from "node:fs";
import { join } from "node:path";

const root = process.cwd();
const staticSrc = join(root, ".next", "static");
const staticDest = join(root, ".next", "standalone", ".next", "static");
const publicSrc = join(root, "public");
const publicDest = join(root, ".next", "standalone", "public");
const dbFile = join(root, "db", "custom.db");
const staleCopyDir = join(root, ".next", "standalone", "db");
const standaloneEnvFile = join(root, ".next", "standalone", ".env");

function fail(message) {
  console.error(`[copy-standalone] PROBLEM: ${message}`);
  process.exit(1);
}

// Job 1 — the compiled CSS and JavaScript bundles.
if (!existsSync(staticSrc)) {
  fail(".next/static was not found. Run the real build first (npm run build) — " +
    "this script is the second half of that command, not a solo act.");
}
cpSync(staticSrc, staticDest, { recursive: true });

// Job 2 — the public folder (logo, robots.txt).
if (existsSync(publicSrc)) {
  cpSync(publicSrc, publicDest, { recursive: true });
}

// Job 3a — split-brain guard: delete any stale database COPY inside standalone.
if (existsSync(staleCopyDir)) {
  try {
    rmSync(staleCopyDir, { recursive: true, force: true });
    console.log(
      "[copy-standalone] Deleted the leftover copy at .next/standalone/db — " +
        "that was a build-time snapshot, not the real database. " +
        "One database, one address: the original at db/custom.db."
    );
  } catch (error) {
    fail(
      `Could not delete .next/standalone/db (${error.code ?? error.message}). ` +
        "On Windows this usually means a node process still holds the folder. " +
        "Close every terminal running the app (or stop node), then build again."
    );
  }
}

// Job 3b — write the standalone .env: every variable from the root .env,
// with DATABASE_URL replaced by the absolute address.
//
// WHY THE WHOLE FILE IS CARRIED OVER (Version 6.3): production used to get
// ONLY the database address. That starved NextAuth of AUTH_SECRET, and every
// sign-in died with "MissingSecret" -> the login page answered
// ?error=Configuration. Dev never noticed because dev reads the ROOT .env.
// Carrying the whole file keeps AUTH_SECRET, AUTH_TRUST_HOST and the Google
// keys identical in dev and production. The database address stays absolute.
let dbInfo = "does not exist yet";
if (existsSync(dbFile)) {
  dbInfo = `${statSync(dbFile).size.toLocaleString("en-US")} bytes`;
}
// Forward slashes are the safest shape for a file: URL on every operating
// system, and the quotes protect the address from spaces in folder names
// (for example a project living in "...\\MGG LLP\\App").
const absoluteUrl = "file:" + dbFile.split("\\").join("/");
const rootEnvFile = join(root, ".env");
const carriedLines = existsSync(rootEnvFile)
  ? readFileSync(rootEnvFile, "utf8").split(/\r?\n/).filter((line) => line.trim() !== "" && !line.trim().startsWith("#") && !line.startsWith("DATABASE_URL="))
  : [];
const carriedCount = carriedLines.length;
const envContent = `# Written by scripts/copy-standalone.mjs at build time. Do not edit by hand —
# rebuilding rewrites this file. Two guarantees:
#   1. DATABASE_URL below is ABSOLUTE on purpose: the standalone server must
#      always open the firm's one true database.
#   2. Every secret from the root .env is carried over (${carriedCount} variables),
#      so production signs session cookies with the same AUTH_SECRET as dev.
DATABASE_URL="${absoluteUrl}"
${carriedLines.join("\n")}
`;

try {
  writeFileSync(standaloneEnvFile, envContent, "utf8");
} catch (error) {
  fail(
    `Could not write .next/standalone/.env (${error.code ?? error.message}). ` +
      "If Windows reports the file is locked, stop every node process and rebuild."
  );
}

console.log(
  "[copy-standalone] Standalone output completed: static assets and public folder copied.\n" +
    `[copy-standalone] Wrote .next/standalone/.env: absolute DATABASE_URL + ${carriedCount} variable(s) carried over from the root .env.\n` +
    `                  DATABASE_URL="${absoluteUrl}"\n` +
    `                  The real database: ${dbFile} (${dbInfo}).\n` +
    "[copy-standalone] Start production with:  npm start   (or: node .next/standalone/server.js)"
);
