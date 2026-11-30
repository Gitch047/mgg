# MGG Drive — Setup, Merge and Security Guide (Windows edition)

You asked four things after your first local install: how to merge a new app
folder from me into the one you already have, whether the EPERM warnings during
npm install matter, what to do about the 9 vulnerabilities npm audit reported,
and why npm run dev sat there silent. You also asked whether you should upgrade
Node, and whether I check the security of the packages I choose. This guide
answers all of it, in order, and the fixes are already applied in the files I
shipped with it. Read sections 1 and 2 first — they are the only ones you need
to act on today. The rest is the explanation, and the explanation is the lesson.

---

## 0. Your four questions, one line each

1. **Merging folders** — copy everything from my new folder over yours EXCEPT
   the node_modules folder and the .next folder, then run npm install once.
   Full recipe in section 3.
2. **The EPERM warnings** — harmless. Your install succeeded ("added 892
   packages" is the success line). Windows simply refused to delete some
   temporary files because another program was holding them. Section 4.
3. **The 9 vulnerabilities** — real findings, mostly in packages this app never
   actually uses, and I have eliminated every one of them: the shipped
   package-lock.json now audits clean at zero. Section 5.
4. **The silent npm run dev** — my bug, not yours. The startup script piped
   output into a Unix command that does not exist on Windows, so everything the
   server tried to say was thrown away. Fixed. Section 6.

And the two bonus questions: yes, check your Node version before anything else
(section 1), and yes, checking the packages I chose was exactly the right
instinct — I did it again today and the results are in section 5.

---

## 1. One-time machine setup (do this before installing anything)

### 1a. Check your Node version

Open PowerShell and run:

    node -v
    npm -v

Write down what they print. This app uses Next.js 16, which requires
**Node.js 20.9.0 or newer**. If node -v prints something like v22.14.0 or
v24.x, you are fine. If it prints v18.x or v20.x below 20.9, you must upgrade
before anything else will behave.

### 1b. Should you upgrade to the latest Node?

Upgrade **yes**, "latest" **no**. The professional default is the **LTS**
(Long Term Support) release — the even-numbered versions Node promises to
support for years. Right now that means Node 22 or Node 24; either works. The
odd-numbered "current" releases are where new features land first, and
production tools (including Next.js) formally support the LTS lines.

To upgrade: download the **LTS** Windows installer from https://nodejs.org,
run it, click through, then **close every open terminal and open a new one**
(terminals only learn about a new Node when they start). Verify with node -v.

One consequence of upgrading Node: packages containing native code (compiled
C/C++ binaries) must be re-installed so they match the new Node. After
upgrading, delete the node_modules folder in the app folder and run
npm install again. Section 3 does this anyway, so if you follow this guide in
order you get it for free.

### 1c. The 28-minute install — and how to make it 3 minutes

Your npm install took 28 minutes. A normal Windows machine does this project
in 2–4 minutes. The difference is almost always **Windows Defender real-time
scanning**, which opens and scans every one of the ~40,000 files npm writes
into node_modules. The fix is to tell Defender that your project folder is
trusted. Open PowerShell **as Administrator** (right-click → Run as
administrator) and run, adjusting the path to wherever the project lives:

    Add-MpPreference -ExclusionPath "C:\dev\mmg-drive"

That is not a hack — it is the standard developer setup on Windows. Every
major dev stack recommends it, because source folders get rewritten thousands
of times per minute during installs and builds.

### 1d. Move the project off the Desktop (recommended)

Your current path is C:\Users\HP_User\Desktop\MGG LLP\App. Two problems live
on the Desktop. First, if your Desktop is synced by OneDrive (check whether
the folder icons show little cloud or check-mark badges, or whether the real
path contains "OneDrive"), then every file npm writes gets queued for upload,
which causes exactly the file-lock errors you saw and doubles install time.
Second, the space in "MGG LLP" is harmless but means every command that
mentions the path needs quotes.

The comfortable setup: keep the project at **C:\dev\mmg-drive** (create the
C:\dev folder first). Not synced, short, no spaces, and the Defender exclusion
from 1c points at it. This is also the moment to say: nothing about the app
itself changes — the database file, your accounts and the seeded demo universe
travel with the folder when you move it.

---

## 2. Fastest path: start from the fresh folder I shipped

I ship every complete app as MMG_Version[n].zip — as of this guide, **MMG_Version1.zip**. It is the complete, fixed app:
every repair from this guide already inside, including a corrected
package.json, a security-clean package-lock.json, the previously missing .env
file (section 7 — this one genuinely mattered), and a pristine seeded database
with all six accounts, four matters and the nested folder tree.

1. Unzip it into C:\dev\ (right-click → Extract All), so you end up with
   C:\dev\mmg-drive (rename the extracted folder if it has a version suffix).
2. Open PowerShell and run:

       cd C:\dev\mmg-drive
       npm install
       npm run dev

3. When you see the Ready banner (section 6 shows what it looks like), open
   http://localhost:3000 and sign in — password for all six one-click accounts
   is mgg1234.

Your old folder (Desktop\MGG LLP\App) becomes your backup. Leave it alone for
a week; once the new one is comfortable, delete it. Nothing is lost by
switching: the database in the new folder is the same demo universe, and any
documents you created in the old one were practice data you can recreate in
two minutes with the New Document button.

## 3. The merge recipe (how ANY new folder from me joins an existing one)

This is the general procedure you asked about in question 1. It works for this
delivery and every future one. The rule underneath all of it: **node_modules
and .next are never copied, never moved, never merged — they are rebuilt by
npm install on each machine.** node_modules is machine-specific (some packages
contain compiled Windows binaries; copying them between machines or zips is
how people get "works on my machine" bugs), and .next is disposable build
output.

**Explorer method (simplest):**

1. Stop the dev server if it is running: click the terminal and press
   Ctrl + C.
2. Extract my new zip somewhere temporary.
3. Open the extracted folder, select everything INSIDE it (Ctrl + A), copy.
4. Paste into your existing app folder. Windows asks about replacing files —
   choose **Replace**.
5. **Delete the node_modules folder** in your app folder (this is the step
   people skip, and skipping it is why merges misbehave — the old install
   still matches the OLD package.json).
6. In the terminal: npm install, then npm run dev.

**PowerShell method (same thing, scriptable):**

    Expand-Archive mmg-drive-week2-folders-2.zip -DestinationPath C:\temp\newapp
    robocopy "C:\temp\newapp\mmg-drive" "C:\dev\mmg-drive" /E /XD node_modules .next
    cd C:\dev\mmg-drive
    npm install
    npm run dev

The /XD flags are the "except" list — robocopy copies everything (/E) but
skips node_modules and .next.

**What about the database?** Your data lives in one file: db\custom.db inside
the app folder. The merge recipes above never delete it, so your documents
survive. If my zip also contains db\custom.db and Explorer asks whether to
replace it: replacing it resets you to the pristine demo universe (fine for
presentations), keeping yours keeps your practice data (fine for learning).
Either choice is safe; the seed command npm run db:seed can always rebuild the
demo universe later.

---

## 4. The EPERM warnings, decoded

What you saw — npm warn cleanup, errno -4048, code EPERM, syscall rmdir —
translates to: "after finishing the install, npm tried to delete some
temporary folders, and Windows refused permission." An install has a cleanup
phase; during it, npm removes temporary copies of packages it decided not to
keep (both packages named in your log, the @unrs and @img wasm variants, are
alternative-platform binaries that Windows machines never use — npm downloads
and then discards them). While npm was trying to delete them, another program
had those exact files open for scanning: Windows Defender, the search indexer,
OneDrive, or an open editor. Windows says "not permitted", npm shrugs, prints
a warning, and finishes.

You can confirm the install succeeded from your own log: "added 892 packages,
and audited 893 packages in 28m" is the success line. Warnings during cleanup
did not corrupt anything.

To make the warnings rare: do 1c (Defender exclusion) and 1d (leave OneDrive
territory), and close VS Code while running npm install. If you ever want a
perfectly fresh dependency tree anyway:

    Remove-Item -Recurse -Force node_modules
    npm install

## 5. The npm audit report, decoded

First, what npm audit is. Every package version can have published
advisories — "version X of this package has a weakness, fixed in version Y."
npm audit compares the exact versions recorded in your package-lock.json
against that advisory database and prints matches. Two things follow. Your
numbers will never match mine exactly, because the database changes daily and
your report was generated on your install day. And "9 vulnerabilities" never
meant "9 ways hackers are already in" — it means 9 version matches to read and
triage. Running the report was the professional move; reading it before
acting on it is what separates an engineer from a script runner.

**Triage rule: severity asks how bad it would be IF exploited; exposure asks
how likely our app is to let it happen.** A high-severity weakness in a
package that never runs is a paperwork problem; the same weakness in a package
sitting on the network border is an incident. So I checked each of your four
findings against what this app actually imports:

| Finding | What the package is | How it got in | What I did |
|---|---|---|---|
| js-yaml (high) | YAML file parser | Bundled inside @mdxeditor/editor, a markdown editor this app never imported (I verified with a project-wide search — zero references) | **Package removed.** The whole chain disappears. |
| prismjs (moderate) | Syntax highlighter for code blocks | Bundled inside react-syntax-highlighter, also never imported | **Package removed.** Chain gone. |
| sharp (high) | Image processing engine | Was listed directly, but nothing uses it — the app has no image optimization. Its Windows binaries were also the ones in your EPERM warnings | **Removed from our dependencies.** Next.js keeps its own copy, and the lockfile pins Next's copy at 0.35.5 — the fixed version. |
| deepmerge-ts (high) | Object-merging helper | Inside the Prisma command-line tool — a development-time tool, not part of the running app | **Avoided by resolution**: the lockfile pins Prisma CLI at 6.12.0, which sits below the vulnerable range. |

Then I went further: I resolved the entire dependency tree from scratch today,
which surfaced additional findings in tooling packages (babel, browserslist,
zod, uuid and friends — your count will differ from mine and from your own
earlier 9, for the daily-database reason above), and applied **npm audit fix**,
which bumps packages only within the version ranges package.json already
allows — the safe, non-breaking kind of update. Result, verified on the exact
lockfile I shipped to you:

    found 0 vulnerabilities

**Why I did not run npm audit fix --force.** The --force flag is allowed to
jump major versions — replacing packages with versions whose APIs may have
changed — which is how "fix the audit" turns into "the app no longer builds,"
the week of your presentation. The professional order is: npm audit fix first
(safe bumps), then targeted upgrades one package at a time for anything left,
and --force only when you have read what it will change and have the time to
test the result. We never needed it.

One small correction while we are here: the command is npm audit (two words).
npm --audit (two dashes) is not a flag npm knows; your paste showed you found
the right one anyway.

## 6. Why npm run dev went silent — and the fix

The old script was: next dev -p 3000 2>&1 | tee dev.log. My intention was
good — tee copies the server's output into a log file I could ask you to send
me when something broke. The execution was careless: **tee is a Unix command.
npm runs package.json scripts through cmd.exe on Windows, and cmd.exe has no
tee.** So Windows started the server, pointed all of its output at a pipe, and
the command at the far end of the pipe never existed. Everything the server
said was written into a pipe to nowhere. From your seat: the script name
echoes, then silence — while the server possibly runs invisibly. (Amusing
consequence worth knowing: your app may have been alive at
http://localhost:3000 the whole time. A silent terminal and a dead server are
not the same thing; when in doubt, check the browser.)

The fix is already in the package.json I shipped — the dev script is now just
next dev -p 3000, and the console is the log. If you ever want a log file, run
this directly in PowerShell (PowerShell's own Tee-Object works when YOU run
the pipe — it was npm's cmd.exe layer that lacked it):

    npm run dev 2>&1 | Tee-Object dev.log

**What healthy startup looks like now:**

    ▲ Next.js 16.x
    - Local:   http://localhost:3000
    ✓ Ready in 900ms

followed, when you open the page in a browser, by lines like GET / 200 and
prisma:query SELECT ... — the 200 is HTTP for "here is your page", and the
query lines are the app reading the database. On the first run the very first
page load compiles in the background and can take a minute or two; with the
Defender exclusion from 1c it drops to seconds.

If port 3000 is ever busy (error: listen EADDRINUSE), either close the other
process using it or run on another port for one session:

    npx next dev -p 3001

## 7. The missing .env file — a defect of mine, now fixed

Hidden inside every install of this app is a one-line file named .env:
DATABASE_URL=file:../db/custom.db. It tells Prisma where the SQLite database
lives. The app boots without it, and then dies on the first click with
"Environment variable not found: DATABASE_URL" — confusing, because the
failure appears far from the cause.

You would have hit exactly that after fixing the dev script, because my week-2
zip omitted the file: zip tools and hidden files do not mix, and the command I
used skipped every file whose name starts with a dot. That is a delivery bug
of mine, and it is fixed: both the fresh zip and the fix pack contain .env,
and the new build script copies it into the production output as well. Two
habits to take from it: treat .env as part of the app's anatomy (it is loaded
by every serious framework), and treat anything it contains as private — this
one only holds a file path, but in real systems .env holds passwords and API
keys, which is why it must never be committed to git or emailed around.

## 8. Everything that changed in this delivery

| File | Change | Why |
|---|---|---|
| package.json (scripts) | dev is now plain next dev -p 3000; build and start made cross-platform | The tee pipe broke Windows; cp and bun in build/start were Unix/sandbox-only |
| package.json (deps) | Removed @mdxeditor/editor, react-syntax-highlighter; sharp now managed by Next at the fixed version | Two audit chains eliminated at the root; unused packages cost install time for nothing |
| package.json (engines) | Added node >= 20.9.0 | npm now warns if someone installs with an old Node — the README used to say 18+, which was wrong for Next 16 |
| package-lock.json | Shipped for the first time, audited clean | Your npm install now reproduces my exact, verified tree — the receipt |
| .env | Now included in zips | Its absence would have broken the app on first click (section 7) |
| scripts/copy-standalone.mjs | New | Replaces the Unix-only cp commands in the build, works on Windows |
| README-LAUNCH.md | Node requirement corrected, Windows notes added | Matches reality |

## 9. The checklist, in order

    node -v                      → 20.9+ ? if not, install Node 22/24 LTS first
    (admin PowerShell) Add-MpPreference -ExclusionPath "C:\dev\mmg-drive"
    unzip mmg-drive-week2-folders-2.zip into C:\dev\  (or use section 3 merge)
    cd C:\dev\mmg-drive
    npm install                  → ends with "added NNN packages"
    npm audit                    → "found 0 vulnerabilities"
    npm run dev                  → the Ready banner appears
    open http://localhost:3000   → login screen; sign in as Gicharu K (mgg1234)
    create a folder, a subfolder inside it, and a document in the subfolder

That last line matters: it is the feature you originally asked for. Confirm it
works on your machine, because that is the demo.

## 10. If anything still misbehaves

Send me three things and nothing else: the output of node -v and npm -v; the
full console text of npm run dev (all of it, from the script-name line down);
and whether http://localhost:3000 answers in the browser while the terminal is
silent. With those three, I can place the fault in one move.

## 11. Version 2 addendum — ngrok and the production database

Version 2 changes exactly two files from Version 1 (plus a version bump and an
updated README-LAUNCH.md): next.config.ts and scripts/copy-standalone.mjs.
Your database, your data, and every feature are untouched.

- **next.config.ts** gains an `allowedDevOrigins` list. Next.js's dev server
  refuses to serve its compiled files to origins it does not trust, and only
  localhost was trusted — so a browser arriving through an ngrok tunnel got 403
  on every /_next request and the page sat on "Loading MGG Drive" forever. The
  ngrok domain families are now trusted. Production never checks this list, so
  `npm start` needs nothing extra.
- **scripts/copy-standalone.mjs** now writes the ABSOLUTE database address into
  .next/standalone/.env at build time (Version 1 copied the project's relative
  .env unchanged, which is what produced Error code 14 inside the standalone
  folder — the relative address pointed at a place that does not exist there).
  It also DELETES any leftover .next/standalone/db copy before building, the
  split-brain guard: that copy used to swallow writes and get overwritten on
  every rebuild. One database, one address: db/custom.db.
- New in scripts/: **verify-http.mjs**. Run `node scripts/verify-http.mjs
  http://localhost:3000` while the app runs (dev or production) and it performs
  the four browser checks — sign-in, workspace load, home page, and an asset
  fetched with an ngrok Origin header — printing PASS/FAIL for each. If all
  four print PASS, the tunnel will reach the app.
- package.json version is 2.0.0 and the login screen chip says Version 2.
  Nothing else moved.
