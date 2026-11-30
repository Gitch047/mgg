# MGG Drive — Version 6.15.1 (the production-ready zip)

> **Historical document.** This was the launch guide for v6.15.1. The running
> application is **v6.22.0**: six roles (Guest → Admin), a Recycle Bin, billing,
> client visits, a first-run `/setup` wizard, and the marker-only confidential
> rule described in `README.md`. Three statements below are now out of date:
> the role list ("five"), the confidential rule ("Managers see everything"),
> and the Admin setup instructions. For deployment, use the **Production notes**
> in `README.md` and section 11 of `CHANGES-GOOGLE-AUTH-AND-SETUP.md`. The
> v6.15 launch detail below is kept for the upload/drop design history.

A law-firm document management system: a FOLDER-FIRST card wall (one folder per
client, documents and subfolders inside), five drafting templates, a TipTap
rich-text editor with autosave, a scoped Gemini AI assistant (summaries,
drafts, research and document chat — everything else politely declined, every
AI change audited and visibly marked), access levels (Guest / Commenter /
Editor / Manager / Owner), per-resource GUEST sharing, and a full audit trail.

New in Version 6.15 (the production-ready zip):
- **Drag-and-drop upload — files AND whole folders.** Drag from the desktop
  onto the drive: a dropped folder tree is recreated as real nested folders
  (find-or-create, so re-dropping the same tree files INTO it instead of
  duplicating), and every file lands as the same read-only file document the
  client intake form produces. Documents-only drops ASK first — the
  destination dialog offers "file into an existing folder" (pre-set to where
  you stand) or "create a new folder for them" — exactly the two choices a
  filer actually faces.
- **The Upload button is the no-drag door.** Touch devices cannot drag, so
  the toolbar carries Upload → files / folder (a real webkitdirectory folder
  picker). Both doors ride one pipeline: destination dialog → folder
  mirroring → one-file-at-a-time uploads with an honest per-file progress
  list → ONE audit headline and ONE owner bell per batch (never one per
  file).
- **The gates are the intake form's gates.** The same type allowlist
  (PDF/Word/RTF/text/spreadsheets/images) with a 10 MB per-file cap,
  re-checked server-side on every file; editors and above only; folders can
  never reach across matters. Skipped and refused files are announced in the
  dialog BEFORE anything uploads.
- **One Next.js limit learned the hard way:** request bodies are buffered at
  10 MiB by default (`experimental.proxyClientMaxBodySize`), which a 10 MB
  upload plus multipart overhead crosses — the config now allows 15 MB so
  the route's own friendly 413 answers instead of a vague parser error.

New in Version 6.14.1 (the production-ready zip):
- **A clean `npm install` on every supported Node.** One nested dev-only lint
  helper (`eslint-visitor-keys@5.0.1`, under the TypeScript ESLint tooling)
  demanded Node 22.13+ and printed an EBADENGINE warning on Node 22.12 and
  older 22.x. It is now pinned to 4.2.1 — the same version the rest of the
  tree already used — via an `overrides` entry, so `npm install` finishes
  silent on Node 20.9+, every 22.x, and 24. The app never used the 5.x copy;
  lint and build are proven green on the pinned version.
- **The other notice is npm's own housekeeping.** `npm notice This endpoint is
  being retired…` comes from npm 10.x calling an old registry audit endpoint;
  it says nothing about this project. Upgrade npm (`npm install -g npm@11`) to
  silence it, or ignore it — `npm audit` still reports correctly (0
  vulnerabilities as of this release).

New in Version 6.14 (the production-ready zip):
- **The quick sign-in buttons are gone — code, server door and all.** The
  evaluation era's one-click buttons (and the passwordless `quick` provider
  behind them) were removed outright: the login page now offers exactly two
  doors — email + password, and Google. Nothing on the sign-in screen works
  without proving identity, in dev and in production alike.
- **The suites sign in the same way the firm does** — every test script and
  health check now walks the password door with the demo credentials.

New in Version 6.9 (the production-ready zip):
- **No machine-pinned URLs ship anymore** — the zip's .env arrives with
  APP_ORIGIN empty. That address belonged to a development preview sandbox;
  on any other machine it silently switched the app into strict-cookie mode
  (SameSite=None + Secure cookies) for every access method. Localhost and
  ngrok need nothing — .env.example documents the one deployment shape that
  ever needs the pin.
- **The calendar dialog no longer slams shut on the space bar** — a space
  typed in a dialog field used to "click" the card behind it (React portal
  events bubble through the component tree); the folder and document cards
  now answer only to their own focused keystroke.
- **Sharing over ngrok is documented end-to-end** — the production build
  (npm run build + npm start) is the tunnel-proof path, verified by the
  firm; the dev server's origin allow-list already covers every ngrok
  domain family.

New in Version 6.4 (the folder-first redesign — same engine, new shape):
- **The wall shows FOLDERS, never loose documents** — the main page is a grid of
  folder cards, one per client, because a top-level folder is always named after
  the client. Each card says how many documents sit anywhere inside it and how
  many subfolders you will see when you open it.
- **Clicking a folder reveals what is inside** — subfolder cards first, then the
  documents filed directly in that folder; documents inside subfolders live one
  click deeper, exactly like Google Drive. A breadcrumb (All folders / Client /
  Subfolder / …) sits above the wall and every segment walks you back up.
- **The sidebar lists only folders** — the old "All documents" entry and the
  matter rows are gone. The top level is one row per client; opening one shows
  its subfolders flattened across all of the client's matters (matters are now
  invisible plumbing, not a level you browse).
- **A limited number of folders** — an opened level in the sidebar shows the
  first 5 folders and a "Show all N folders" button reveals the rest, so the map
  stays small even for a busy firm.
- **Creation follows where you stand** — "New Folder" at the top creates a client
  folder (managers and owners; a hidden first case file is opened for it
  automatically); inside a folder it creates a subfolder with one field. "New
  Document" no longer asks for matter or folder — it files into the folder you
  have open, or asks you to pick the client folder when you are at the top.
- **Nothing about the rules changed** — the same five roles, the same guest
  slicing, the same confidential visibility, the same audit trail. The test
  batteries pass unchanged (17/17 + 34/34), which is the proof.

New in Version 6.3:
- **The name correction** — every visible "MMG" became "MGG" (login, sidebar,
  page title, toasts), and the demo universe follows the brand: all six accounts
  are now `@mgg.co.ke` and the shared demo password is `mgg1234`.
- **The sidebar opens only under your hand** — the folder map ships fully
  collapsed; a level unfolds only when you click it, never by itself.

New in Version 2 (design and functionality identical to Version 1 — this release
fixes how the app behaves outside the dev server):
- **ngrok fix** — in dev mode, Next.js serves its compiled files ONLY to origins it
  trusts, and localhost was the only default. A browser arriving through an
  `*.ngrok-free.app` address used to be refused (403) and the page froze on
  "Loading MGG Drive" forever. next.config.ts now lists the ngrok domain families
  as trusted (`allowedDevOrigins`), so the tunnel works. Verified: an asset request
  carrying the Origin header of an ngrok domain now returns 200. Production builds
  never had this wall — it is a dev-only check — so `npm start` is ngrok-safe
  automatically.
- **Production database fix (Error code 14)** — the build's post-build script
  (scripts/copy-standalone.mjs) now writes the ABSOLUTE address of your real
  database into .next/standalone/.env instead of copying the relative one from the
  project root. Relative addresses were the whole bug: inside the standalone folder
  they point somewhere that does not exist, so every sign-in failed with a server
  error. One address, one database, no guessing.
- **Split-brain guard** — an earlier workaround copied db/custom.db into
  .next/standalone/db/, which made the app write into a throwaway COPY that every
  rebuild overwrote. The build script now deletes any such copy it finds and says
  so out loud, so the real database in db/custom.db is always the only one.
- **Verified end-to-end** — sign-in, workspace load, home page, and ngrok-origin
  assets were all tested against BOTH the dev server and the production build
  before this zip was made (scripts/verify-http.mjs ships with the app so you can
  re-run the same four checks any time).

New in Version 1:
- **GUEST replaces VIEWER** — a guest sees NO folder and NO document until a
  manager or owner explicitly shares one with them (the Share button).
- **Per-resource shares** — a folder share covers the folder's whole subtree
  (normal documents ride along); confidential documents always need their own
  direct share. Every grant and revoke is audited (ACCESS_GRANTED / ACCESS_REVOKED).
- **Versioned deliveries** — every complete app folder from your mentor is named
  MMG_Version[n]; this one is MMG_Version1. The version chip in the header matches.

Also includes everything from Week 2: create matters, create folders AND subfolders,
file documents into any folder, move documents between folders, delete empty folders —
every action gated by the same access engine and written to the audit log.

Built as a learning codebase — every file is commented to explain what it does and why.

---

## What you need installed (once)

1. **Node.js 20.9 or newer** (Next.js 16's requirement) — install the current
   **LTS** release (22 or 24) from https://nodejs.org. This also installs
   **npm**, the package runner you will use below. Check what you have with
   `node -v`. The project declares this requirement in package.json under
   "engines", so npm will warn you if the version is too old.
2. That is all. You do NOT need to install Prisma globally, and you do not need
   PostgreSQL — this project uses an SQLite database that lives inside the
   project folder (db/custom.db), pointed at by the hidden .env file. Do not
   delete .env — it is what tells Prisma where the database is.

---

## Windows notes

- The dev script is plain `next dev -p 3000`. If an OLD copy of this project
  shows `| tee dev.log` in its dev script, that copy predates the fix — its
  output dies in a pipe to a command Windows does not have. Replace
  package.json with the one from the fix pack or the current zip.
- If npm install prints `npm warn cleanup ... EPERM ... rmdir`, the install
  still succeeded; Windows just could not delete temporary files that another
  program held open. Details and prevention: SETUP-AND-MERGE-GUIDE.md.

## Updating to a new version of this app (when your mentor ships a new folder)

Copy everything from the new folder over yours EXCEPT node_modules and .next,
then delete your node_modules folder and run npm install once. Your database
(db/custom.db) survives the merge. Full step-by-step, including a PowerShell
robocopy variant: SETUP-AND-MERGE-GUIDE.md, section 3.

---

## How to launch (after downloading and unzipping)

Open a terminal (Terminal on Mac, PowerShell or Command Prompt on Windows),
then run these commands one at a time, in the folder you unzipped:

    npm install

Installs every dependency exactly as recorded in package-lock.json (the
receipt of the security-audited tree). This also auto-generates the Prisma
Client (the postinstall script does it for you). 2–4 minutes on a normal
Windows machine — if it takes 20+, add the project folder to Windows
Defender's exclusions (see SETUP-AND-MERGE-GUIDE.md, section 1).

    npm run db:push

Creates the SQLite database file (db/custom.db) from prisma/schema.prisma.

    npm run db:seed

Fills the database with the demo universe: 6 users, 3 clients, 4 matters,
7 folders (including one subfolder), 9 documents, 2 guest shares, 22 audit
entries. Safe to re-run any time — it wipes and recreates.

    npm run dev

Starts the app. Open **http://localhost:3000** in your browser.
Stop it any time with Ctrl + C in the terminal.

---

## Turning on the Gemini AI assistant (2 minutes)

The zip ships with an EMPTY `GEMINI_API_KEY` **on purpose** — the download page
is public, and a live key inside a downloadable zip would leak to anyone who
downloads it. Everything else about the AI assistant is ready; it needs one
free key from you:

1. Get a key at **aistudio.google.com/app/apikey** (free, a minute).
2. In the unzipped folder, run:

        node scripts/set-gemini-key.mjs YOUR_KEY

   That writes the key into this copy's `.env` (it never prints the whole key).
3. Restart the app (`npm run dev` again) and open any document → the Gemini
   panel answers instead of showing the "not set up" notice.

The same advice as always: treat the key like a password — never paste it into
a chat, a screenshot, or a public repository.

---

## Running the production build (works, not just dev)

The dev server is for building features. When you want to DEMO the app the way it
would really run, use the production build:

    npm run build

Produces .next/standalone — a self-contained server — and automatically copies in
the static files and writes the absolute database address (read the script's
output; it prints the address it wrote).

    npm start

Serves the built app on http://localhost:3000. Stop it with Ctrl + C. On Windows,
if a rebuild ever fails with EPERM unlink ...query_engine-...dll.node, a node
process is still holding the engine file: stop the running app (and close extra
terminals), then build again.

## Sharing over ngrok

The proven recipe (verified by the firm on Version 6.9):

1. Build and start the PRODUCTION server — it has no dev-mode origin checks,
   so tunnels just work:

       npm run build
       npm start

2. In a SECOND terminal run your ngrok command for port 3000, e.g.
   `ngrok http 3000`, and open the forwarding URL it prints. On the free plan
   the URL CHANGES every time ngrok restarts, and first-time visitors see an
   interstitial "Visit Site" page — that is ngrok's own gate, not a bug in
   the app.
3. Prefer the DEV server while coding? `npm run dev` works behind ngrok too:
   next.config.ts lists every ngrok domain family (*.ngrok-free.app,
   *.ngrok.app, *.ngrok.dev, *.ngrok.io) in its allowedDevOrigins list. If a
   dev-server page ever freezes on "Loading MGG Drive…", that allow-list is
   the first thing to check — and if you share from a different tunnel
   provider, add its domain family to that same list. Restart the dev server
   after touching next.config.ts; the list is read at startup only.
4. Nothing needs pinning in .env for a tunnel — the zip ships APP_ORIGIN
   empty on purpose (see .env.example for the one deployment shape that
   ever needs it).

## If sign-in fails

- **"Could not reach MGG Drive. Check your connection and try again."** — the
  server answered with an error. Nine times out of ten the server cannot open the
  database (the old Error code 14). In production, run `npm run build` again and
  read the script output: it must print an ABSOLUTE `DATABASE_URL`. In dev, check
  that db/custom.db exists and .env points at it.
- **"That email or password doesn't match our records."** — the six accounts use
  the password `mgg1234`; type it into the Sign in tab together with your email.
- **Signed in but the drive is empty** — you are Nova (Guest) or a new account:
  guests see only what was shared with them. Sign in as David (Manager) and share
  a folder, or sign in as an Owner to see everything.
- **After a database reseed** the browser may hold a stale session: sign out and
  sign in again so the browser re-syncs.

## Where is Prisma on the command line?

Prisma is NOT a global tool. It ships inside this project as a project dependency
(check package.json — you will see "prisma" there). You never install it globally;
you run it through npm scripts or with npx:

    npx prisma db push      (same as npm run db:push)
    npx prisma studio       (bonus: a visual database browser at localhost:5555)

---

## The six pre-configured accounts

The login screen has one-click buttons for all six (password for all: **mgg1234**):

| Name              | Email                       | Access level | Notes                                   |
|-------------------|-----------------------------|--------------|-----------------------------------------|
| Gicharu K         | gicharu.k@mgg.co.ke         | OWNER        |                                         |
| Kenneth M         | kenneth.m@mgg.co.ke         | OWNER        |                                         |
| Gicharu M         | gicharu.m@mgg.co.ke         | OWNER        |                                         |
| David Karanja     | david.karanja@mgg.co.ke     | MANAGER      |                                         |
| Catherine Muthoni | catherine.muthoni@mgg.co.ke | EDITOR       |                                         |
| Nova Ondari       | nova.ondari@mgg.co.ke       | GUEST        | Client — sees only what is shared with her |

Nova starts with TWO shares (both granted by David, visible in the audit log):
the **Correspondence** folder in JAMB-001, and the **Motor Insurance Coverage
Summary** document in JAMB-002. Everything else is invisible to her.

You can also create a new account on the "Create account" tab — new accounts
join as Guests (they see only what is shared with them) until a manager or
owner promotes them.

## A 5-minute demo script (for your presentation)

1. Sign in as **Nova** (Guest). The headline: she sees TWO documents — nothing
   else. No Billing button, no Audit Log tab, New Document / New Folder /
   New Matter all disabled. The server refuses her anyway; the UI merely
   shows it.
2. Sign out, sign in as **David** (Manager). Expand Jambo Freight in the
   sidebar, hover the **Contracts** folder, click the people icon (Manage
   guest access), pick Nova, click Share. Then open the Audit Log:
   ACCESS_GRANTED — who shared what with whom, recorded.
3. Sign out, sign in as **Nova** again: the Contracts document appears. That
   is per-resource authorization, live.
4. Sign back in as **Catherine** (Editor). Open the JAMB-001 matter: the
   folder tree (Contracts, Negotiation, with Correspondence nested). She can
   create folders and documents — but New Matter is greyed out, and she has
   NO Share button: sharing is a manager decision.
5. Sign in as **David** again: New Matter with a blank reference
   auto-generates the next one (e.g. JAMB-003); create a subfolder inside
   Negotiation and move a document into it. Try deleting a folder that still
   has documents: refused, with a reason. Open the Audit Log one more time:
   CREATED_MATTER, CREATED_FOLDER, MOVED, ACCESS_GRANTED — the whole story.

## Where the permission logic lives

- src/lib/acl.ts — the whole permission engine, ~35 lines. Three of these functions
  are your Day 2b answers, now guarding real doors. canEditFloor guards folder
  creation, canManageAccess guards matter creation AND guest shares,
  canDeleteDocument (the two exact keys) guards folder/document deletion.
- src/lib/guest-access.ts — the GUEST visibility rules as pure functions
  (grant a folder -> its subtree + ancestors become visible). Return-only:
  data in, new data out.
- src/app/api/ — every route checks the gate BEFORE touching the database;
  the guest document read re-derives the share from the folder chain.
- src/components/mmg/share-dialog.tsx — the manager's share console.
- src/components/mmg/ — the UI hides what you cannot use, but the API never trusts the UI.

## Map of the code (suggested reading order)

1. prisma/schema.prisma — the tables; note Folder pointing at ITSELF and the
   ResourceGrant model (one share = one guest + one folder OR document)
2. prisma/seed.ts — the demo universe, including Nova's two seeded shares
3. src/lib/acl.ts — the door guards
4. src/lib/guest-access.ts — the three share rules as loops
5. src/lib/folder-tree.ts — flat rows to nested tree, three pure functions (Day 3 preview)
6. src/lib/templates.ts — the five drafting templates
7. src/lib/auth.ts — sign-in, the account directory, the session
8. src/lib/mmg-api.ts — how the browser talks to the server
9. src/app/api/ — the server routes and their gates (folders, matters, documents, grants)
10. src/app/page.tsx — the app shell and view switching
11. src/components/mmg/ — one file per screen piece; start with drive-view.tsx

──

## Production day checklist (Version 6.14)

The app now ships SAFE BY DEFAULT for a live deployment, because the demo
conveniences compile themselves OUT of every production build:

- The one-click quick sign-in buttons were REMOVED entirely in Version 6.14
  (no buttons, no passwordless server door). The demo-password hint on the
  login page and the legacy `x-mmg-user` test header are still DEV-ONLY: they
  exist under `npm run dev` (teaching, preview panel, test suites) and are
  compiled shut in every `npm run build` + `npm start`. Production identity
  is the session cookie, full stop.
- The shipped zip's `.env` carries NO live secrets: a demo-labelled
  `AUTH_SECRET` placeholder and empty Gemini/Google keys. The preview panel's
  runtime `.env` (this machine) keeps the real keys — that is the one place
  they live.

Before the firm goes live, walk this list:

1. **Fresh secrets.** `AUTH_SECRET`: `openssl rand -base64 32` on the live
   server — never reuse the tracked demo-machine value. Rotate the Gemini key
   if it ever travelled in an old zip (pre-6.13 ones did). Set
   `AUTH_URL=https://your-live-address` so session cookies come out Secure.
2. **Untrack .env.** `git rm --cached .env` + a `.gitignore` entry on the
   production repo. The tracked-.env rule is a SANDBOX survival trick, not a
   production pattern.
3. **Own accounts only (decide).** Anyone may still self-register as a Guest
   and use the public intake form — that is the designed front door. If the
   firm wants invite-only accounts, close `/api/auth/register` and the login
   page's Create-account tab before go-live.
4. **AI policy (decide).** The Gemini panel sends the open document's text to
   Google's API. The panel says so on screen; decide whether the firm allows
   that for client-confidential material, and if not, leave `GEMINI_API_KEY`
   empty on the live server (the panel then answers honestly that it is not
   set up, and nothing leaves the building).
5. **Database hygiene.** `npm run db:push --accept-data-loss` is a DEMO
   reset command — never run it against the live data. Back up
   `db/custom.db` on a schedule (it is one file — copy it while the server
   is stopped, or use SQLite's backup API). `npm run db:seed` wipes ALL
   tables including real users: never on production.
6. **Run the health check.** After `npm run build` + `npm start`:
   `node scripts/verify-http.mjs http://localhost:3000` — it signs in through
   the real credentials door, checks the session, the home page and the
   asset wall, and exits non-zero on any failure.
7. **HTTPS at the edge.** Terminate TLS at your reverse proxy (the included
   Caddyfile shows the forwarding headers NextAuth needs) and keep
   `AUTH_TRUST_HOST=true` so the Host header survives the hop.
