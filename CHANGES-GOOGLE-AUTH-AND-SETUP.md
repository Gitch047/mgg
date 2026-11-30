# System Changes & Bug Fixes: Google Sign-In & First-Run Admin Setup

This document records the exact issues identified, root causes, and file changes applied to fix **Google Sign-In** and ensure the **First-Run Admin Setup Wizard** runs properly.

---

## 1. Google OAuth & Environment Configuration Fixes

### Problem 1: `AUTH_GOOGLE_SECRET` was empty in `.env`
* **Symptom:** Google Sign-In button was disabled/greyed out with the warning:
  > *"Add AUTH_GOOGLE_ID and AUTH_GOOGLE_SECRET to .env to light this door up..."*
* **Root Cause & Diagnostic Breakdown:**
  In `.env`, line 37 was `AUTH_GOOGLE_SECRET=`. In `src/auth.ts`:
  ```typescript
  const googleSecret = process.env.AUTH_GOOGLE_SECRET ?? process.env.GOOGLE_CLIENT_SECRET;
  ```
  The nullish coalescing operator (`??`) only falls back on `null` or `undefined`. Because `AUTH_GOOGLE_SECRET` was explicitly defined as an empty string `""`, JavaScript did NOT treat it as nullish. Consequently, it never evaluated `process.env.GOOGLE_CLIENT_SECRET`. As a result, the Google provider failed initialization, and `/api/auth/google/status` returned `{ configured: false }`.
* **Fix Applied:**
  Populated `AUTH_GOOGLE_SECRET` in `.env` from the OAuth client secret:
  ```env
  AUTH_GOOGLE_SECRET=[REDACTED — rotate at provider]
  ```
  *(Note for future AI agents: In `src/auth.ts`, write defensive code: `process.env.AUTH_GOOGLE_SECRET?.trim() || process.env.GOOGLE_CLIENT_SECRET?.trim()` to guard against empty strings).*

---

### Problem 2: Standalone build had outdated/empty credentials
* **Symptom:** Even after editing root `.env`, the running app (`npm start`) still reported unconfigured Google credentials.
* **Root Cause:**
  The app runs via Next.js standalone mode (`.next/standalone/server.js`), which reads its own environment file at `.next/standalone/.env`. That file was generated during an earlier build and still had blank values.
* **Fix Applied:**
  Updated `.next/standalone/.env` and re-ran `npm run build` so `scripts/copy-standalone.mjs` synchronized all secrets from the root `.env`.

---

### Problem 3: Google redirect_uri defaulted to `0.0.0.0:3000` ("Does not comply with Google's OAuth 2.0 policy" / Error 400: invalid_request)
* **Symptom:** When clicking "Continue with Google", Google OAuth blocks the request with:
  > *"You can't sign in to this app because it doesn't comply with Google's OAuth 2.0 policy for keeping apps secure... Error 400: invalid_request — Request details: redirect_uri=http://0.0.0.0:3000/api/auth/callback/google"*
* **Deep Architectural Root Cause:**
  1. **Next.js Standalone Listener Behavior:** The standalone server (`node .next/standalone/server.js`) binds to all network interfaces (`0.0.0.0:3000`) so Docker and external proxies can reach it.
  2. **Auth.js / NextAuth v5 Dynamic Discovery:** When Auth.js constructs the OAuth callback URL without an explicitly configured canonical base URL (`AUTH_URL`), it parses incoming host headers or the underlying server listener socket. On Node standalone, this resolves to `http://0.0.0.0:3000`.
  3. **Strict Google OAuth 2.0 Security Policy:** Google's identity servers explicitly forbid `0.0.0.0`, `127.0.0.1`, or raw IP addresses as authorized redirect endpoints for security reasons (mitigating open-redirect and SSRF vulnerabilities). Google only permits loopback addresses if they explicitly specify the `localhost` hostname (e.g. `http://localhost:3000/api/auth/callback/google`), or fully-qualified domain names with public HTTPS.
* **How It Was Fixed:**
  1. **Canonical Base URL Pinning:** Pinned `AUTH_URL=http://localhost:3000` in root `.env` and `.next/standalone/.env`.
  2. **Trust Host Enabling:** Set `AUTH_TRUST_HOST=true` to instruct Auth.js v5 to honor reverse proxy headers and enforce the canonical `AUTH_URL`.
  3. **Cloud Console Whitelist:** Registered the exact callback URI `http://localhost:3000/api/auth/callback/google` in the Google Cloud Console under Authorized Redirect URIs.
* **Instructions for the Next Iteration / Coding Agent:**
  * When setting up fresh environments or provisioning deployment scripts, **always ensure `AUTH_URL` is pinned**:
    ```env
    AUTH_URL=http://localhost:3000
    AUTH_TRUST_HOST=true
    ```
  * In production, update this to your live domain:
    ```env
    AUTH_URL=https://drive.yourfirm.co.ke
    AUTH_TRUST_HOST=true
    ```
  * Never connect to the browser via `http://0.0.0.0:3000` or `http://127.0.0.1:3000` when testing Google OAuth; always use `http://localhost:3000`.
  * Ensure `scripts/copy-standalone.mjs` explicitly checks for and copies `AUTH_URL` into `.next/standalone/.env` during build.

---

### Problem 4: Google Cloud Console missing Authorized Redirect URI
* **Symptom:** Google OAuth blocked authorization because only JavaScript origins were listed in the Google Cloud Console credentials JSON, with no redirect URIs.
* **Fix Applied:**
  In [Google Cloud Console](https://console.cloud.google.com/apis/credentials) > OAuth 2.0 Client ID > **Authorized redirect URIs** (the lower section, not JavaScript origins), added:
  * `http://localhost:3000/api/auth/callback/google`
  * *(Production note: Also add `https://<your-domain>/api/auth/callback/google`)*

---

## 2. First-Run Admin Setup Wizard Fixes

### Problem 5: First-run setup page (`/setup`) was never shown automatically
* **Symptom:** When launching the app on a fresh install, users were sent directly to the standard login page instead of the First-Run Setup Wizard (`/setup`) to create the supreme ADMIN (role 6) account.
* **Root Cause:**
  `src/app/page.tsx` only checked `fetchMe()` for session status. If unauthenticated, it immediately showed `<LoginView />`. It never verified if an administrator had actually been created via `/api/setup`.
* **Fix Applied in `src/app/page.tsx`:**
  Added a first-run check inside the `useEffect` AuthGate. If no user is logged in, it queries `/api/setup`:
  ```typescript
  // First-run guard: if no admin account exists yet, the setup wizard
  // must run before anyone can sign in. Redirect there automatically.
  try {
    const setupRes = await fetch('/api/setup');
    const setupData = (await setupRes.json()) as { needed?: boolean };
    if (setupData.needed) {
      window.location.replace('/setup');
      return;
    }
  } catch {
    // If the check fails, fall through to the normal login screen.
  }
  ```
  **Result:** When the database has no user with `role: 6` (ADMIN), the root page `/` automatically redirects visitors straight to `/setup`.

---

### Problem 6: `DATABASE_URL` path mismatch between root `.env` and standalone
* **Symptom:** Running `npm run db:seed` did not affect the database used by `npm start`.
* **Root Cause:**
  The root `.env` still contained an old Linux container path:
  ```env
  DATABASE_URL=file:/home/z/my-project/db/custom.db
  ```
  While `.next/standalone/.env` was using the absolute local Windows path:
  ```env
  DATABASE_URL="file:C:/Users/HP_User/Desktop/MGG LLP/App/db/custom.db"
  ```
  Running Prisma CLI scripts (`npm run db:seed`) read the root `.env`, targeting a ghost path rather than the real database file.
* **Fix Applied:**
  Updated line 10 in root `.env` to point to the actual database file:
  ```env
  DATABASE_URL="file:C:/Users/HP_User/Desktop/MGG LLP/App/db/custom.db"
  ```

---

## 3. Summary of Modified Files

| File | Changes Made |
| :--- | :--- |
| **`.env`** | 1. Set `DATABASE_URL="file:C:/Users/HP_User/Desktop/MGG LLP/App/db/custom.db"`<br>2. Set `AUTH_URL=http://localhost:3000`<br>3. Filled `AUTH_GOOGLE_SECRET=[REDACTED — rotate at provider]`<br>4. Set `GEMINI_API_KEY=[REDACTED — rotate at provider]` |
| **`src/app/page.tsx`** | Added automatic redirect to `/setup` when `/api/setup` reports `needed: true`. |
| **`src/lib/ai-gemini.ts`** | Added Senior Legal Counsel persona, editor document scope constraints, strict off-topic refusal rule, and structured legal research/summary/chat prompt builders. |
| **`src/app/api/ai/gemini/route.ts`** | Formatted audit trail logging as `Counsel Assistant [ACTION]` with prompt and context metadata. |
| **`prisma/schema.prisma`** | Added `deletedAt`, `deletedBy`, and `batchId` to `model Client` for full soft-delete support. |
| **`src/app/api/bootstrap/route.ts`** | Added `where: { deletedAt: null }` to client query to hide recycled parent folders. |
| **`src/app/api/recycle-bin/route.ts`** | Stamped `Client` record with batch details during client folder deletion. |
| **`src/lib/recycle.ts`** | Handled restoring and purging of `Client` records alongside folders and documents. |
| **`.next/standalone/.env`** | Synced variables (`AUTH_URL`, `AUTH_GOOGLE_SECRET`, `GEMINI_API_KEY`, and absolute `DATABASE_URL`) via `npm run build`. |
| **Google Cloud Console** | Added `http://localhost:3000/api/auth/callback/google` to **Authorized redirect URIs**. |

---

## 4. Mandatory Production Checklist & Architecture Refinements

Before deploying this application to a live production server, the following critical architecture and security issues must be addressed:

### 4.1. Stop Committing `.env` to Version Control (Sandbox Drift Fix)
* **The Issue:** The codebase currently tracks `.env` in Git because of an earlier sandbox environment recycle policy (`git checkout HEAD -- .env`). This caused old cloud-sandbox paths (`/home/z/my-project/...`) to constantly re-enter the project and overwrite local settings.
* **Production Fix:**
  1. Add `.env` and `.env*.local` to `.gitignore`.
  2. Untrack the committed file: `git rm --cached .env`.
  3. Maintain only `.env.example` in version control with placeholder values and clear instructions.
  4. Inject live secrets directly on the production host or container environment (e.g., via Docker environment variables, GitHub Actions secrets, AWS Secrets Manager, or Railway/Vercel settings).

### 4.2. Migrate from SQLite to a Production Database (PostgreSQL / MySQL)
* **The Issue:** SQLite relies on local disk file paths (`file:...`). This causes:
  * Cross-platform path incompatibilities (`file:C:/...` on Windows vs `file:/var/...` on Linux).
  * Standalone build path issues where Next.js requires custom copy scripts (`scripts/copy-standalone.mjs`) to avoid runtime "Error code 14: unable to open database file".
  * File-locking / concurrency bottlenecks when multiple advocates and clients use the app at the same time.
* **Production Fix:**
  * Switch Prisma datasource in `prisma/schema.prisma` to `postgresql`:
    ```prisma
    datasource db {
      provider = "postgresql"
      url      = env("DATABASE_URL")
    }
    ```
  * Use a managed database service (e.g., AWS RDS, Supabase, Neon, Railway). A network URL (`postgresql://user:pass@host:5432/mgg_drive`) works identically across local dev, staging, Docker, and production without any path translation scripts.

### 4.3. Implement Build-Time Environment Variable Validation (Zod)
* **The Issue:** Next.js compiles successfully even if critical environment variables are empty strings or missing, causing silent runtime failures in the browser (such as OAuth providers not initializing).
* **Production Fix:**
  * Add a schema validation module (e.g. `src/env.ts` using `zod` or `@t3-oss/env-nextjs`):
    ```typescript
    import { z } from 'zod';

    const envSchema = z.object({
      DATABASE_URL: z.string().min(1),
      AUTH_SECRET: z.string().min(32),
      AUTH_URL: z.string().url(),
      AUTH_GOOGLE_ID: z.string().min(1),
      AUTH_GOOGLE_SECRET: z.string().min(1),
      SETUP_TOKEN: z.string().min(16),
    });

    export const env = envSchema.parse(process.env);
    ```
  * This guarantees `npm run build` fails immediately with an explicit error message if any variable is missing or malformed *before* bad code ships to production.

### 4.4. Rotate All Secrets for Production
* **The Issue:** The repository currently has demo secrets and tokens in `.env` (e.g. `AUTH_SECRET=demo-only-secret-CHANGE-ME-before-production`).
* **Production Fix:**
  * Generate cryptographically secure random values on deployment day:
    ```bash
    # Generate fresh AUTH_SECRET and SETUP_TOKEN:
    openssl rand -base64 32
    ```
  * Never reuse the demo secrets on a public-facing server.

### 4.5. Update Public URLs & OAuth Redirects for Production Domain
* **The Issue:** The application is currently pinned to `http://localhost:3000`.
* **Production Fix:**
  1. Set the live URL in the server's environment:
     ```env
     AUTH_URL=https://drive.yourfirm.co.ke
     AUTH_TRUST_HOST=true
     ```
  2. In Google Cloud Console, update OAuth 2.0 Client credentials:
     * **Authorized JavaScript origins:** `https://drive.yourfirm.co.ke`
     * **Authorized redirect URIs:** `https://drive.yourfirm.co.ke/api/auth/callback/google`

### 4.6. Put a Reverse Proxy in Front of Node.js
* **Production Fix:**
  * Never expose Node.js port 3000 directly to the internet.
  * Use **Nginx** or **Caddy** to manage automatic SSL/TLS certificate renewals (Let's Encrypt), HTTP-to-HTTPS redirects, request buffering (for large legal document uploads), and reverse proxying to `localhost:3000`.

---

## 5. Parent (Client) Folder Deletion Diagnosis & Architecture Solution

### 5.1. The Symptom
When attempting to delete top-level / parent folders on the main Drive wall (e.g. client cards like "Jambo Freight Logistics Ltd" or "Acacia Hills Coffee Estate Ltd"):
* The user triggers "Move to Recycle Bin".
* The dialog confirms the action, and a batch appears in the **Recycle Bin** (`/api/recycle-bin`).
* **However, the parent folder card still remained visible on the main Drive wall** with "0 subfolders · 0 documents".

### 5.2. Root Cause Analysis
1. **Schema & Model Structure:**
   * In MGG Drive, the top-level parent cards on the wall are **`Client`** records, not `Folder` records.
   * `Folder` records in Prisma belong to a `Matter`, and `Matter` belongs to a `Client`:
     ```
     Client (top card) -> Matters -> Folders -> Documents
     ```
2. **Soft-Delete Implementation Gap:**
   * In `prisma/schema.prisma`, `Folder` and `Document` models had `deletedAt` and `batchId` fields, but **`Client` did not**.
3. **What `recycleClientFolder` (`POST /api/recycle-bin`) Actually Did:**
   * It found all descendant `Folder` and `Document` rows belonging to all matters under that client, set their `deletedAt = now()`, and created a `RecycleBatch` of kind `'CLIENT'`.
   * **It left the `Client` table row completely untouched.**
4. **Why the Parent Card Remained on the Wall:**
   * The main bootstrap query (`GET /api/bootstrap`) loaded all clients.
   * In `src/components/mmg/drive-view.tsx`, the top wall rendered every client returned, displaying `0 subfolders · 0 documents`.

### 5.3. Implemented Solution (Option B: Model Soft-Delete ✅)
1. **Schema Update (`prisma/schema.prisma`):**
   Added soft-delete tracking fields directly to `model Client`:
   ```prisma
   model Client {
     id          String    @id @default(cuid())
     name        String
     code        String    @unique
     status      String    @default("ACTIVE")
     description String?
     hourlyRate  Float?
     deletedAt   DateTime?
     deletedBy   String?
     batchId     String?
     createdAt   DateTime  @default(now())
     updatedAt   DateTime  @updatedAt
     matters     Matter[]
     timeEntries TimeEntry[]
     expenses    ClientExpense[]

     @@index([deletedAt])
     @@index([batchId])
   }
   ```
   Synchronized the database without schema wipe:
   ```bash
   npx prisma db push
   npx prisma generate
   ```
2. **API Recycle Handler (`src/app/api/recycle-bin/route.ts`):**
   `POST /api/recycle-bin` now stamps the `Client` record with `deletedAt: now`, `deletedBy: user.name`, and `batchId: batch.id` inside the atomic database transaction, alongside all child matters, folders, and documents.
3. **Bootstrap Query Filter (`src/app/api/bootstrap/route.ts`):**
   `GET /api/bootstrap` now filters out soft-deleted clients:
   ```typescript
   const clients = await db.client.findMany({
     where: { deletedAt: null },
     orderBy: { name: 'asc' },
     include: { ... }
   });
   ```
   This ensures deleted parent client folders immediately vanish from the Drive wall without orphan cards remaining.
4. **Engine Lifecycle (`src/lib/recycle.ts`):**
   * **`restoreBatch(batchId)`**: Clears `deletedAt`, `deletedBy`, and `batchId` on `db.client` as well as all descendant records.
   * **`purgeBatch(batchId)`**: Permanently deletes the client record via `db.client.deleteMany({ where: { batchId } })` (with cascade deleting child matters, time entries, and expenses).
   * **Historical Data Migration**: Ran an automated script to backfill `deletedAt` and `batchId` on existing orphaned recycled clients (`Acacia Hills`, `Jambo Freight`) so existing recycle bin batches restore cleanly.

---

## 6. TipTap Editor Gemini AI: Attorney Persona & Scope Hardening

### 6.1. Changes Implemented
1. **Senior Counsel & Attorney Persona ([`src/lib/ai-gemini.ts`](file:///c:/Users/HP_User/Desktop/MGG%20LLP/App/src/lib/ai-gemini.ts)):**
   * Configured the system instruction with an explicit **Senior Legal Counsel and Attorney Assistant** persona.
   * Mandated formal legal terminology, objective analytical tone, and zero tolerance for hallucinated authorities or citations.
   * System Instruction excerpt:
     ```typescript
     const SYSTEM_INSTRUCTION = `You are Senior Legal Counsel and an expert Attorney Assistant for MGG LLP Advocates, a premier legal firm.
     Your objective is to provide rigorous legal analysis, thorough legal research, structured contract summarization, and interactive counsel strictly regarding the document currently open in the editor.

     CRITICAL PROFESSIONAL DIRECTIVES:
     1. PERSONA: Maintain the authoritative, precise, professional, and objective tone of a seasoned Senior Attorney. Use accurate legal terminology.
     2. STRICT SCOPE RULE: Your entire conversation and analysis must strictly refrain to discussing and advising upon the open document provided in the editor context.
     3. STRICT REFUSAL DIRECTIVE: If the user asks about topics unrelated to the open document, general world trivia, casual chitchat, software coding, or any subject outside this document's text and direct legal implications, you MUST IMMEDIATELY REFUSE with this exact sentence:
        "As legal counsel for this matter, I am restricted to advising strictly on the contents of the open document and its direct legal requirements."
     4. NO HALLUCINATIONS: Do not invent statutory citations, precedents, or clauses not present in the document or verified jurisprudence.
     5. FORMATTING: Use clean GitHub-flavored markdown with structured headings and bullet points.`;
     ```
2. **Strict Editor Document Scope:**
   * Bound the AI strictly to the contents of the open document in the TipTap editor.
   * If a user asks off-topic queries (coding, trivia, personal advice, etc.), the AI is strictly instructed to refuse in one standard sentence:
     > *"As legal counsel for this matter, I am restricted to advising strictly on the contents of the open document and its direct legal requirements."*
3. **Core Roles Configured:**
   * **Legal Research (`action: 'research'`):** Analyzes statutes, legal doctrines, precedents, and jurisdictional nuances directly relevant to the document context.
   * **Legal Summaries (`action: 'summarize'`):** Produces structured counsel summaries covering executive overviews, key party obligations, liabilities, deadlines, and legal risk factors.
   * **Document Chat (`action: 'chat'`):** Interactive side-drawer panel strictly conversing about the provisions, clauses, and implications of the document currently in the editor.
4. **Audit Trail Logging ([`src/app/api/ai/gemini/route.ts`](file:///c:/Users/HP_User/Desktop/MGG%20LLP/App/src/app/api/ai/gemini/route.ts)):**
   * Every call is logged with action tag `AI_GEMINI` and structured details:
     ```typescript
     await db.auditLog.create({
       data: {
         action: 'AI_GEMINI',
         details: `Counsel Assistant [${action.toUpperCase()}] · document (${documentText.length} chars) · Model: ${activeModel} · "${userPrompt.slice(0, 100)}"`,
         documentId: documentId || null,
         userId: user.id,
       },
     });
     ```
5. **Environment Configuration:**
   * Injected `GEMINI_API_KEY` into both root `.env` and `.next/standalone/.env` with active model `gemini-3.8-flash` (with fallback to `gemini-2.5-flash` / `gemini-1.5-flash`).
---

## 7. Version 6.19.0 — Per-Client Billing & Calendar Event Creation

This session added the **Billing** module (hourly billing with disbursements) and taught the **calendar to write**. Currency is **KES**; hours are decimal; totals are on-screen (no invoice export yet).

### 7.1. Schema Changes (`prisma/schema.prisma`)
* **`Client`** gained `hourlyRate Float?` — the per-hour charge for THIS client (KES). `null` = no rate agreed yet; logged hours carry no fee value until a manager sets one.
* **`TimeEntry`** (new table) — hours one staff member worked for one client on ONE day:
  * `date` stored noon-UTC (Nairobi is UTC+3, so the date never shifts),
  * `hours Float`, `description String?`,
  * **`rateAtEntry Float?` — the RATE SNAPSHOT LAW**: every entry bills at the rate of the day it was logged. Raising (or clearing) the client's rate later NEVER rewrites fees already earned,
  * `loggedBy String` (name snapshot — the audit story survives the account leaving the firm) + `loggedById String?`,
  * `onDelete: Cascade` from the client.
* **`ClientExpense`** (new table) — a disbursement charged through to the client: `type` is one of `COURT_FILING | LAND_REGISTRY | ADMINISTRATIVE | TRAVEL | OTHER`, plus `description`, `amount`, `date`, `addedBy`/`addedById`. Same cascade.
* **Recycle Bin lifecycle**: billing rows ride the client card — hidden while the card is in the bin, hard-deleted when its batch purges (cascade on client delete covers it).
* Applied with `npx prisma db:push`; demo data untouched.

### 7.2. New API Routes
| Route | Methods | Gate | Purpose |
| :--- | :--- | :--- | :--- |
| `/api/clients/[id]/billing` | GET / PATCH / POST / DELETE | `canSeeBilling` for ledger reads, rate changes, expenses; **`canComment` floor for logging HOURS** (every staff account except guests — the answer carries NO money, a receipt not a ledger view) | One client's whole ledger: rate, entries, expenses, totals {hours, fees, costs, billable}. PATCH sets/clears the hourly rate. POST logs hours (kind `time`) or adds a cost (kind `expense`). DELETE removes a row (managers any; staff only their own hours). |
| `/api/billing` | GET | `canSeeBilling` | Firm-wide snapshot: totals (hours, fees, costs, billable, clients billed) + per-client rows ordered by billable value. Recycled clients never appear. |

* Fees honor the snapshot law server-side: `hours × (rateAtEntry ?? client.hourlyRate ?? 0)`.
* Audit trail actions: `BILLING_RATE_SET`, `BILLING_HOURS_LOGGED`, `BILLING_COST_ADDED`, `BILLING_ENTRY_REMOVED`.
* Validation: zero/negative hours, negative rate, unknown expense type, missing date → HTTP 400.

### 7.3. UI Changes
* **Client card three-dot menu → "Billing"** (manager+): opens `ClientBillingSheet` — rate editor (Save/Clear), four totals (hours / fees / costs / billable), the **Log hours** form (date + decimal hours + one-line description, auto-signed), the **Add cost** form (type preset + date + amount + description), and both ledgers with per-row removal. Staff below manager get a money-free **"Log hours worked"** entry instead.
* **Drive toolbar "Billing" button** now reads LIVE data via `GET /api/billing` — the old sample-data card (128.5 hours, KES 12,500/hr, "not wired to live data" disclaimer) is retired.
* **Calendar event creation**: a "New event" button on the calendar page (editors and above) opens `NewCalendarEventDialog` — a client picker then a target picker (client folder / any folder / any document, built from the same bootstrap the drive uses, so it only offers what the account can already see). The server's **exactly-one-source rule is untouched**: zero sources and two sources both still HTTP 400. Clicking a calendar event still opens its source.

### 7.4. Regression Caught Live (the v6.5.1 lesson, again)
* **Symptom:** the client billing sheet opened, the rate saved, then ANY click inside it closed the sheet mid-form.
* **Root cause:** the sheet is a React CHILD of the client card (it mounts inside `ClientFolderActionsMenu`); clicks inside it bubbled through the React tree to the card's `onClick` — the drive navigated INTO the folder, the wall re-rendered, the sheet unmounted.
* **Fix:** the sheet and the new calendar dialog carry `onClick={(e) => e.stopPropagation()}` on their content layers. Additionally, buttons that must keep the layer open never disable mid-request (a disabled focused button drops focus to `<body>`, which Radix reads as "leave the dialog") — the busy guard lives in the submit handlers, and focus is pulled back to an input after each save.

### 7.5. Files Changed (v6.19.0)
| File | Change |
| :--- | :--- |
| `prisma/schema.prisma` | `Client.hourlyRate`; new `TimeEntry` and `ClientExpense` models (rate snapshot, cascade, indexes). |
| `src/app/api/clients/[id]/billing/route.ts` | NEW — GET/PATCH/POST/DELETE for one client's ledger, gates + validation + audits. |
| `src/app/api/billing/route.ts` | NEW — firm-wide summary endpoint. |
| `src/lib/mmg-api.ts` | `fetchClientBilling`, `setClientRate`, `logHours`, `addClientExpense`, `deleteBillingEntry`, `fetchBillingSummary`, `BILLING_EXPENSE_TYPES`. |
| `src/lib/mmg-types.ts` | `ClientBillingData`, `BillingSummaryData`, `BillingSummaryRow` types. |
| `src/components/mmg/client-billing-sheet.tsx` | NEW — per-client billing sheet (rate editor, forms, ledgers) + shared `formatKes`. |
| `src/components/mmg/staff-hours-sheet.tsx` | NEW — money-free hours logging for staff below manager. |
| `src/components/mmg/client-folder-card.tsx` | Three-dot menu gains Billing (manager+) / Log hours worked (staff). |
| `src/components/mmg/drive-view.tsx` | Firm billing snapshot wired to live data. |
| `src/components/mmg/calendar-view.tsx` | "New event" button + dialog. |
| `src/components/mmg/new-calendar-event-dialog.tsx` | NEW — event creation with forced source picker. |
| `src/lib/version.ts`, `package.json` | Bumped to 6.19.0. |

---

## 8. Version 6.20.0 — Firm Billing Dialog with Per-Client Drill-Down

The boss's follow-up: the main-page Billing button should be **more detailed and NOT a sidebar** — "show a break down for each client when their billing is clicked". Delivered as a frontend re-arrangement: **zero schema changes, zero new endpoints** (both endpoints already existed and are gated).

### 8.1. What Changed
* **Sidebar → wide centered dialog.** The Billing button no longer opens the right-edge `Sheet`; it opens `FirmBillingDialog` — a wide Dialog (`sm:max-w-2xl`, near-fullscreen on small screens, scrollable body, `max-h-[85vh]`).
* **Two views inside one dialog:**
  1. **Firm overview** — live firm totals + every client ordered by billable value. Each per-client row is now a real BUTTON (chevron affordance, keyboard reachable): clicking it swaps the dialog body to that client's breakdown.
  2. **Client breakdown** — the client's whole ledger via the shared body: rate line, four totals, the full hours ledger (date · hours · description · who · rate-of-the-day), the full costs ledger (type · description · amount · date · who). A **"← All clients"** link walks back without leaving the page.
* **The breakdown is the full editor**: set the rate, log hours, add costs, remove rows — right from the main-page dialog.
* **Reopening always lands on the firm overview** (view state resets on close).

### 8.2. Refactor (one source of truth)
* `client-billing-sheet.tsx` was split: the LEDGER BODY (fetch, rate editor, both forms, both ledgers — and the v6.19 focus guards) moved into an exported, self-contained **`ClientBillingBody`**. It mounts only while visible, so every open re-reads live totals and its form state resets naturally.
* The client-card sheet (`ClientBillingSheet`) and the dialog's drill-down both mount the **same body** — the two surfaces can never drift apart.
* `drive-view.tsx` shed the old `BillingPanel` and the Sheet plumbing; the toolbar renders the trigger button + `<FirmBillingDialog>`.
* New file `src/components/mmg/firm-billing-dialog.tsx` holds `FirmBillingPanel` (the old panel, rows upgraded to drill-in buttons) and `FirmBillingDialog`.
* Gates unchanged: `canSeeBilling` (manager+) still decides who sees the button; guests and client accounts still see no money; staff still log hours from the client card exactly as before.

### 8.3. Files Changed (v6.20.0)
| File | Change |
| :--- | :--- |
| `src/components/mmg/firm-billing-dialog.tsx` | NEW — wide firm dialog: firm overview + per-client drill-down, back link, stopPropagation guard. |
| `src/components/mmg/client-billing-sheet.tsx` | Split: exported shared `ClientBillingBody`; sheet keeps its client-card role. |
| `src/components/mmg/drive-view.tsx` | Old `BillingPanel` + Sheet plumbing removed; toolbar now triggers `FirmBillingDialog`. |
| `src/lib/version.ts`, `package.json` | Bumped to 6.20.0. |

---

## 9. Version 6.20.0 Hotfix — Sign-In Restoration (12 Nov 2026)

Reported: "the new version broke Google sign-in." Diagnosis found TWO independent layers.

### 9.1. Layer 1 — The first-run gate parked every visitor on the setup wizard (fixed)
* **Symptom:** opening the preview showed the *Create the administrator* wizard; the login page with its Google button was never reached.
* **Root cause:** a sandbox recycle reseeded the demo firm (reseed script has no role-6 ADMIN), and the boss's long-lived session cookie died with the fresh user IDs. `GET /api/setup` then answered `{ needed: true }`, so the v6.18 first-run gate redirected every unauthenticated visitor to `/setup`. Password sign-in was blocked exactly as hard as Google — Google was simply the door that got noticed.
* **Fix applied:**
  * The admin account was provisioned through the REAL first-run door (POST `/api/setup` with the server's SETUP_TOKEN): `admin@mgg.co.ke`, role 6 (ADMIN), password from `ADMIN_SEED_PASSWORD` in `.env`.
  * New idempotent watchdog step (`scripts/ensure-admin.mjs`, step 1c of `production-watchdog.sh`): on every pass, if no ADMIN exists, one is created from `SETUP_TOKEN` + `ADMIN_SEED_EMAIL`/`ADMIN_SEED_PASSWORD`. It runs BEFORE the watchdog's early exit — the broken state had production answering perfectly well; the failure was in front of the login page, not the server.
* **Verified:** `/api/setup` → `{ needed: false }`; login page renders; password sign-in works; firm Billing dialog shows the restored ledger.

### 9.2. Layer 2 — Google rejects the callback: `redirect_uri_mismatch` (action on YOUR side)
* **Evidence:** clicking *Continue with Google* on the preview lands on `accounts.google.com/signin/oauth/error?authError=...` — the decoded authError is **`redirect_uri_mismatch`** with Google's instruction to add the app's authorized redirect URL in the Cloud Console.
* **Root cause:** the OAuth 2.0 client in the [Google Cloud Console](https://console.cloud.google.com/apis/credentials) has never carried the PREVIEW gateway's callback URI. It is not a regression of any version: the redirect URI is derived from `AUTH_URL`/the Host header, unchanged since Google sign-in shipped. The localhost entry (Problem 4 above) is why sign-in works on the developer laptop.
* **THE FIX (2 minutes, user-side):** in Google Cloud Console → APIs & Services → Credentials → your OAuth 2.0 Client ID → **Authorized redirect URIs**, add EXACTLY:
  ```
  https://preview-chat-9cb9b5a2-6237-40a5-825d-4196b3faaf1f.space-z.ai/api/auth/callback/google
  ```
  (no trailing slash, https, exact host). While there, add the origin `https://preview-chat-9cb9b5a2-6237-40a5-825d-4196b3faaf1f.space-z.ai` to **Authorized JavaScript origins** if it is not already listed. Save, wait 1–2 minutes for propagation, then retry *Continue with Google*.

* **RESOLVED (12 Nov 2026, ~14:16 EAT):** the URI was pasted in the Console and Google stopped rejecting the request. Curl probe: the authorize endpoint now 302s to `accounts.google.com/v3/signin/identifier` (the real account chooser) instead of `signin/oauth/error`. Browser proof: fresh session → login page → click *Continue with Google* → lands on **"Sign in - Google Accounts"** with the text *Sign in to continue to space-z.ai* — zero mismatch (screenshot `scripts/v6201-google-chooser-live.png`). The last leg (choosing the account and consenting) is the user's own Google login.
* **Recurring caveat:** the preview origin is bound to THIS conversation (`preview-chat-<chat-id>.space-z.ai`). It stays valid for as long as this conversation lives, but a brand-new conversation gets a new origin — the new callback URI must be added to **Authorized redirect URIs** once per conversation. When that day comes: run `node scripts/probe-google-authorize.mjs` — if it reports `redirect_uri_mismatch`, grab the URI printed by `node scripts/probe-oauth-flow.mjs` and paste it in the Console.

### 9.3. Also restored after the reseed
* The demo billing ledger the reseed wiped was rebuilt to the demo baseline (`scripts/restore-billing-demo.mjs`): Jambo Freight Logistics Ltd — rate KES 12,500/hr, 1.5h "Prepared hearing bundle", Land registry fee 7,500 "Registry search fee" → totals 1.5h / KES 18,750 / KES 7,500 / **KES 26,250**.
* `.env` gained `ADMIN_SEED_EMAIL` and `ADMIN_SEED_PASSWORD` (the watchdog's admin seed — change the password from the app after first sign-in). `.env` stays tracked per the standing order.

---

## 10. Engineering Detective Work & Implementation Walkthrough ("How It Was Done")

This section provides future coding agents and engineers with the exact diagnosis, execution methodology, and verification steps taken to resolve all core issues.

### 10.1. The Google OAuth 400 Policy Non-Compliance & Missing Credentials
* **How It Was Diagnosed:**
  1. Inspected network traffic and terminal logs during the "Continue with Google" click.
  2. Discovered Google rejected the flow with `Error 400: invalid_request` specifying `redirect_uri=http://0.0.0.0:3000/api/auth/callback/google`.
  3. Inspected `node_modules/next-auth` and `src/auth.ts`: in standalone Next.js deployments, the listener default is `0.0.0.0`. Auth.js v5 uses `req.headers.get("host")` or server binding to resolve the callback URL if `AUTH_URL` is missing.
  4. Discovered `.env` had `AUTH_GOOGLE_SECRET=""` (empty string). In JavaScript, `"" ?? "fallback"` returns `""` because empty string is truthy for the nullish coalescing operator `??`. This broke credential detection.
* **How It Was Solved:**
  1. Explicitly pinned `AUTH_URL=http://localhost:3000` and `AUTH_TRUST_HOST=true` in root `.env` and `.next/standalone/.env`.
  2. Populated `AUTH_GOOGLE_SECRET` with the true client secret.
  3. Registered `http://localhost:3000/api/auth/callback/google` in Google Cloud Console under Authorized Redirect URIs.

### 10.2. The Drive Wall Client Folder Recycle Bin Bug
* **How It Was Diagnosed:**
  1. Triggering "Move to Recycle Bin" on parent folder cards (e.g. "Jambo Freight Logistics Ltd") created a recycle batch and deleted subfolders and files, but the parent card remained on the Drive wall with "0 subfolders · 0 documents".
  2. Inspected `prisma/schema.prisma` and realized MGG Drive has an entity hierarchy of `Client -> Matter -> Folder -> Document`. Top cards on the wall are `Client` rows, NOT `Folder` rows.
  3. Inspected `model Client` in `prisma/schema.prisma` and found that unlike `Folder` and `Document`, `Client` had **no soft-delete fields** (`deletedAt`, `deletedBy`, `batchId`).
  4. Inspected `src/app/api/bootstrap/route.ts` and confirmed `db.client.findMany()` was querying all clients unconditionally without filtering out deleted clients.
* **How It Was Solved:**
  1. Updated `prisma/schema.prisma` to add `deletedAt DateTime?`, `deletedBy String?`, and `batchId String?` to `model Client`.
  2. Executed `npx prisma db push` and `npx prisma generate` to apply the migration cleanly without wiping SQLite data.
  3. Updated `src/app/api/bootstrap/route.ts` to add `where: { deletedAt: null }`.
  4. Updated `src/app/api/recycle-bin/route.ts` inside the transaction to stamp `deletedAt`, `deletedBy`, and `batchId` on `db.client`.
  5. Updated `src/lib/recycle.ts` to clear soft-delete fields on `restoreBatch()` and delete the client record on `purgeBatch()`.

### 10.3. The TipTap Gemini AI Assistant & Audit Logging
* **How It Was Diagnosed & Structured:**
  1. User requested three distinct capabilities: Legal Research, Summarization, and Document Chat, strictly scoped to the open TipTap document with an Attorney persona and database audit logging.
  2. Formulated a strict system prompt in `src/lib/ai-gemini.ts` requiring the persona of Senior Legal Counsel at MGG LLP Advocates with zero hallucination policy and an explicit single-sentence refusal if asked about anything outside the editor document.
  3. Built three distinct prompt constructors (`buildResearchPrompt`, `buildSummarizePrompt`, `buildChatPrompt`) that pass the full document text as explicit context.
  4. Wired `src/app/api/ai/gemini/route.ts` to log an `AI_GEMINI` event to the `AuditLog` table containing user ID, document ID, action type, document character count, and prompt preview.
  5. Injected the live Gemini API key into `.env` and `.next/standalone/.env`.

### 10.4. First-Run Setup Wizard Gate
* **How It Was Diagnosed & Solved:**
  1. The app had a `/setup` route to create an initial supreme administrator (`role: 6`), but visiting the homepage `/` went straight to normal login.
  2. Updated `src/app/page.tsx` on component mount to query `/api/setup`. If `{ needed: true }` is returned, it triggers `window.location.replace('/setup')`.
  3. Cleared test admin rows from the SQLite database to allow the user to test the first-run wizard end-to-end.

---

## 11. Version 6.22.0 — Review Fixes (23 Nov 2026)

A code review while the site was live produced this pass. No schema migration and
no secret rotation were performed; all changes are source-level plus documentation.

**Functional fix**
- `POST /api/drive/upload` was missing entirely while `drive-upload.ts` and
  `mmg-api.ts` called it — every drag-and-drop and Upload click 404'd. Added the
  route: session + `canEditFloor` gate, authoritative re-check of the shared
  type allowlist and 10 MB cap, matter/folder existence and cross-matter checks,
  soft-delete checks on the destination, base64 `fileData` storage on the
  `Document` row (no schema change), and an `UPLOADED_FILE` audit row per file.
  The existing `/api/drive/upload-summary` still writes the single batch bell.

**Access and soft-delete consistency**
- `bootstrap` used a local `role === 5` helper for `deletionRequests`, hiding
  pending approvals from Admin (6) even though the shared `canApproveDeletions`
  key and the dedicated inbox allow them. Now uses the shared key.
- Account-deletion requests now notify owners **and** the Admin via
  `notifyLeaders`; all four deletion-request routes use accurate role wording.
  Approving a request now transfers the target's confidential markers to the
  approver (the same orphan-key rule the direct delete path already applied)
  and refuses to delete the Admin account.
- Recycled content is now hidden on every read path: `PATCH /documents/[id]`,
  `/documents/[id]/file`, `/documents/[id]/people`, `/api/ai/gemini`,
  `/api/grants`, folder creation/ensure (including sibling-name collisions and
  stale parent IDs), and calendar-event targets.
- The `totp` credential field was advertised in comments but never verified;
  removed it and corrected the wording to "password only; 2FA planned".

**UI and quality**
- Fixed the two unused `role` props and the two synchronous `setState`-in-effect
  lint errors (billing dialog now resets via a remount key from the drive;
  recycle bin fetches asynchronously in an effect). `npx tsc --noEmit` and
  `npm run lint` both pass.
- `prisma/seed.ts` can now create the role-6 Admin from `ADMIN_SEED_EMAIL` /
  `ADMIN_SEED_PASSWORD` so a reseed does not strand the app on `/setup`.
- Docs reconciled with v6.22.0: `README.md` (six roles, marker-only
  confidential rule, setup wizard, secrets, production notes), `README-LAUNCH.md`
  (historical banner), and `.env.example` (all keys, rotation reminders).
- Added `.gitignore` covering `.env`, `.env.*` (except `.env.example`), build
  output and the SQLite database. **A filled `.env` that was ever tracked must
  still be rotated** — ignoring it does not remove it from existing history.

**Test suites.** `scripts/smoke-nextauth.mjs` still encoded the v6.2 rule that
managers see confidential documents and tried to toggle a document David cannot
see; it crashed on `willDoc.id`. Rewritten for the v6.17 marker-only rule: the
marker (owner) toggles, staff assert 404 and a reduced bootstrap slice. The
hard-coded document counts were replaced with slice comparisons so uploads do
not make the suite flaky.

**Verification after deploy.** `npm run lint` clean, `npx tsc --noEmit` clean,
`npm run build` clean (`/api/drive/upload` present in the route table).
`scripts/test-drive-upload.mjs` 20/20, `scripts/verify-http.mjs` all passed,
`scripts/smoke-nextauth.mjs` 19/19. Homepage and `/setup` return 200 and the
port-3000 standalone server was restarted onto the new build. Note that
`scripts/test-versions.mjs` uses the `x-mmg-user` header door, which is compiled
out in production (`NODE_ENV !== 'production'`), so that suite can only be run
against `npm run dev`.

**Deployment note.** The live standalone server keeps serving the old build
until `npm run build` finishes and the process is restarted; that restart is the
only outage in this pass (roughly a minute). Secrets were not changed, so no
sessions are signed out. Verification ran against the live database as agreed,
so the suites left their usual test rows (upload PDFs, "Smoke Test" guests and
audit lines) in it; they are harmless but can be removed if the demo needs a
pristine wall. Rollback snapshot: `%TEMP%\mgg-rollback-20261123` (source, `.env`
and a pre-change copy of `db/custom.db`).

---

## 12. Gemini assistant failing in the editor — investigation (23 Nov 2026)

No application code was changed for this investigation. It is recorded here so
the next reader does not re-diagnose it from scratch.

**Symptom.** Summarize, Draft, Research and Chat from the editor's Gemini menu
and side panel all fail; the result card / panel shows a short "try again"
message.

**What actually happens, step by step**
1. The panel's status probe calls `GET /api/ai/gemini`. Answer: `200
   {"configured":true,"model":"gemini-3.8-flash"}`. Both the root `.env` and
   the standalone runtime `.env` contain `GEMINI_API_KEY`.
2. The editor calls `POST /api/ai/gemini` with the action, document id and
   prompt (`editor-menubar.tsx` `runAi` / `gemini-panel.tsx` `send`). The route's
   gates all pass: session, editor floor, document exists and is not recycled,
   marker-only wall, non-empty brief, text-bearing document, size caps and the
   per-user 10/min limiter.
3. `lib/ai-gemini.ts:callGemini` sends the request to Google's
   `v1beta/models/gemini-3.8-flash:generateContent` with a 30-second
   `AbortController`.
4. Google either answers `503 UNAVAILABLE — "This model is currently
   experiencing high demand. Spikes in demand are usually temporary. Please try
   again later."`, or the connection stalls until the 30-second abort fires.
5. `callGemini` wraps these as `GeminiError('upstream')`; the route maps them to
   HTTP 502 with only `err.message` — "The Gemini service answered with an
   error (503). Try again." or "Gemini took too long to answer." The useful
   Google text survives in `err.detail` but is not returned to the browser.
6. The UI catches the non-2xx response and paints that generic text in the
   result card or panel. Failed calls still write an `AI_GEMINI … failed ·
   upstream` audit row.

**Evidence it is upstream, not local**
- `google.com` → 200 in ~1 s; no proxy variables set; DNS/TLS healthy.
- `GET /v1beta/models` with the same key → 200 in ~650 ms; `countTokens` → 200
  in ~210 ms. The key is accepted and the model name is real and listed.
- `generateContent` returned 503 for `gemini-3.8-flash`, `3.7-flash`,
  `3.5-flash`, `3.1-flash-lite` and `gemini-flash-latest` (some requests hung
  past 18 s before aborting).
- The newer `POST /v1beta/interactions` API also returned 503 "high demand" for
  both `gemini-3.8-flash` and `gemini-4-hydrogen`.
- Older `gemini-2.5-flash` returns 404 "no longer available to new users" and
  explicitly recommends `gemini-3.8-flash` — the app's default is current.

**Non-issues worth knowing**
- Opening the assistant on an uploaded file document (no `content`) correctly
  answers 400 "This uploaded file has no text yet — convert it to a document
  first." That is intended, not the outage.
- The in-app 10/minute limiter and the marker-only confidentiality wall were
  both verified to pass before the failing network call.

**Improvement applied (follow-up in the same session)**
- `upstreamDetail()` in `lib/ai-gemini.ts` parses Google's JSON error body for
  the human `error.message`, normalises whitespace and caps it at 240 chars.
  The 503 branch and the generic 4xx/5xx branch include that sentence in the
  user-facing message; the timeout message now mentions overload. The route
  also returns `detail` alongside `error`. The editor result card and Gemini
  panel already render `error`, so no UI change was needed.

**Still proposed (not applied)**
- Shorten or make the upstream timeout explicit, and add one bounded retry with
  backoff for 503s so brief capacity spikes recover without user action.
- When capacity returns, optionally set `GEMINI_MODEL` to the least-loaded
  listed model; consider migrating `callGemini` to the Interactions API later,
  though it was returning the same 503 during this investigation.
- Enabling billing on the Google AI project raises free-tier capacity/quota.

**Free-tier behaviour check (follow-up, no code change).** Six immediate
generation calls with the live key: 0 success, 3 local 12 s aborts, 1 × 503
"high demand", 2 × 429 "You exceeded your current quota, please check your plan
and billing details" — the probes themselves exhausted the free daily quota.
Google's [rate-limit docs](https://aistudio.google.com/docs/rate-limits) state
that RPD quotas reset at midnight Pacific, apply per project rather than per
key, and that "specified rate limits are not guaranteed and actual capacity may
vary"; its [status page](https://status.cloud.google.com/) showed no broad
severe incident at 04:08 PST on 23 Nov 2026. Public reports (e.g. r/LLMDevs,
r/GeminiAI) describe the same 503-on-free-tier behaviour even within RPM limits
and note that free quotas have been cut back. Conclusion: the free API does not
*always* time out — it works when capacity and quota are available — but it is
unsuitable as the only backend for something reviewers must be able to rely on.
Free testing alternatives: **Groq** (OpenAI-compatible; free limits such as 30
RPM / 1,000 RPD / 8K TPM on `openai/gpt-oss-120b`), **OpenRouter** free models
(`:free` suffix; 50 RPD with no credits, 1,000 RPD after 10 credits, or the
`openrouter/free` router), or simply wait for Google's midnight-Pacific reset
and use light traffic. GitHub Models was retired on 30 Jul 2026 and is no longer
an option. All alternatives still send document text to a third party; test with
dummy documents only.

---

## 13. Version 6.23.0 — OpenRouter fallback for the AI assistant (23 Nov 2026)

**Why.** The free Gemini tier returned 503/hangs and then exhausts its daily
quota (§12). The editor needs a second provider behind the same door.

**What changed.**
- `src/lib/ai-openrouter.ts` (new) — OpenAI-compatible `/chat/completions`
  adapter. Sends the **same** `buildRequest()` system instruction and prompt
  template as Gemini, maps Gemini's `model` turns to `assistant`, caps the
  response text, sanitises API error messages through the shared
  `upstreamDetail()`, and raises `OpenRouterError` with the same status codes
  the route already understands. Key and model come only from
  `OPENROUTER_API_KEY` / `OPENROUTER_MODEL`; `OPENROUTER_BASE_URL` is an
  optional test/self-host override.
- `src/lib/ai-provider.ts` (new) — pure provider queue. With both keys present
  the default is **OpenRouter first, Gemini automatic second** (Google is the
  unreliable one we measured). `AI_PROVIDER=gemini` reverses it. A provider
  without a key is never queued; with neither key the route still answers 503.
- `src/app/api/ai/gemini/route.ts` — unchanged guards, caps, 10/min limiter and
  document text prep; it now loops over the queue, audits a failure for each
  provider that fails, and records which provider actually answered on success.
  `GET` now also reports `provider` and per-provider availability. Responses
  may include a `provider` field; existing `text`/`model` consumers are intact.
- `src/lib/mmg-api.ts` — typed `AiStatus` / `AiAnswer` with the optional
  provider fields. No editor UI change was needed.
- `.env.example`, `README.md`, `version.ts`, `package.json`, `package-lock.json`
  — 6.23.0 and the new environment keys documented.

**Data flow / privacy.** Every provider sees the open document text. OpenRouter
does not log prompts by default and routes away from providers that train on
data, but a free model is still a third party: test with dummy documents, never
privileged client material.

**Verification.** `npm run lint` and `npx tsc --noEmit` clean. A local stub test
of the adapter (temporary script, removed after running) confirmed: response
text/model parsed, roles `system,user,assistant,user`, the firm's system
instruction preserved verbatim, no key in the request body, provider ordering
`openrouter` → `gemini` (reversible with `AI_PROVIDER=gemini`), and a 503 with a
sanitised detail message surfaced as `OpenRouterError('upstream')`.
`npm run build` is clean, both HTTP suites pass (`verify-http.mjs` all checks,
`smoke-nextauth.mjs` 19/19), and the live server was restarted: `GET
/api/ai/gemini` now answers `configured:true, provider:"gemini",
providers:{gemini:true,openrouter:false}` because no OpenRouter key exists yet.

**Activation.** There is **no OpenRouter key in the current `.env`**, so the
live server keeps its existing Gemini-only behaviour until one is added and the
server restarted. Add `OPENROUTER_API_KEY` to `.env`, restart, and the AI tab
will use the free model from `https://openrouter.ai/api/v1/models` (default
`google/gemma-4-31b-it:free`) automatically.

---

## 14. Version 6.24.0 — inline PDF reader (23 Nov 2026)

**Why.** Uploaded PDFs had an iframe preview pointing at
`/api/documents/[id]/file`, whose `Content-Disposition: attachment` header told
the browser to save the file instead of displaying it. The user asked for an
in-app reader rather than a forced download.

**TipTap answer.** TipTap is an HTML/JSON rich-text editor; a PDF is a
fixed-layout binary page format. Embedding an iframe in a TipTap node would not
give page navigation, zoom or selectable text. The two concerns stay separate:
PDF.js renders the PDF, TipTap continues to edit converted text documents.

**What changed.**
- `src/lib/document-file-access.ts` (new) — one server-only read door. Both
  `GET /api/documents/[id]/file` (download) and the new
  `GET /api/documents/[id]/view` (inline) call it, so the exact order of checks
  cannot drift: session → document exists → not recycled → has bytes →
  marker-only wall → below-manager folder-grant walk → bytes. It also sanitises
  the file name before it enters either header.
- `src/app/api/documents/[id]/view/route.ts` (new) — same ACL as download but
  `Content-Disposition: inline`, `X-Content-Type-Options: nosniff` and
  `Cache-Control: private, no-store, must-revalidate`. No base64 enters the
  React payload; the client fetches the URL with its session cookie.
- `src/components/mmg/pdf-viewer.tsx` + `pdf-viewer.module.css` (new) —
  lazy-loaded, browser-only PDF.js reader with previous/next page, zoom,
  fit-width, canvas rendering and a transparent text layer for selection. It
  remounts when the document URL changes (key={url}) and shows honest loading
  and failure states.
- `src/components/mmg/editor-file-preview.tsx` — the PDF branch now uses the
  reader from `/view`; Download still uses `/file`, and a new-tab "Open PDF"
  link opens the inline route directly.
- `scripts/copy-pdf-worker.mjs` (new) — `predev`/`prebuild` publish the pinned
  `pdfjs-dist` worker as `public/pdf.worker.min.mjs` (gitignored). It is
  same-origin with the session and is copied into `.next/standalone/public` by
  the existing `copy-standalone.mjs`. ESLint ignores the generated file.
- `scripts/test-pdf-viewer.mjs` (new) — HTTP suite for bytes, headers, ACLs and
  the worker asset. README, CHANGELOG and all version markers moved to 6.24.0.

**Security / data flow.** The new route never relaxes the 6.17 marker-only wall
or the folder-share rules. The file bytes still live as base64 in the SQLite
row; only the delivery header changes. A future move to object storage can be
made inside `readUploadedFile()` without touching the viewer.

**Verification.** `npm run lint`, `npx tsc --noEmit` and `npm run build` are
clean; the standalone server was stopped, rebuilt and restarted with a brief
outage. `GET /` and `/pdf.worker.min.mjs` return 200, and the AI status probe
still answers `configured:true, provider:"gemini",
providers:{gemini:true,openrouter:false}` (no OpenRouter key was added).
`scripts/test-pdf-viewer.mjs` passed 13/13: exact byte round-trip, inline vs
attachment headers, PDF MIME type, `nosniff`/`no-store`, 401 for anonymous,
403 for an unshared guest, 404 for a non-marker on a confidential PDF, 200 for
the marker after marking and for the editor after unmarking, and the static
worker asset. The older `test-drive-upload.mjs` was made rerunnable on a live
DB (unique folder name, per-run notification delta) and passed 20/20;
`verify-http.mjs` passed all checks and `smoke-nextauth.mjs` passed 19/19.

**Dependency note.** `npm audit --omit=dev` still reports three high findings
in Prisma's `effect` dependency (`@prisma/config` → `effect` ReDoS). They are
build-time/dev-tooling findings, not in the runtime PDF path; the suggested
`npm audit fix --force` would downgrade Prisma to 6.12.0 and was not applied.

---

## 15. Version 6.24.1 — OpenRouter key live, free router default (23 Nov 2026)

**Why.** The user supplied an OpenRouter key. The key itself is valid (the
`/api/v1/models` call returned 442 models), but the pinned default model
`google/gemma-4-31b-it:free` answered immediately with 429 from Google AI
Studio's shared free pool: "temporarily rate-limited upstream ... add your own
provider key". The initial error message only exposed OpenRouter's generic
"Provider returned error" because the real reason lives in
`error.metadata.raw`.

**What changed.**
- `OPENROUTER_MODEL` now defaults to `openrouter/free` in
  `src/lib/ai-openrouter.ts`, `.env`, `.env.example` and README. The Free Models
  Router selects a working free model and falls back only to other free models.
  Direct checks showed `liquid/lfm-3-1.7b:free`,
  `nvidia/nemotron-3.5-lightning:free` and `openrouter/free` all answering;
  both pinned Google/Ant free models were upstream-rate-limited.
- `upstreamDetail()` prefers `error.metadata.raw` over the generic message and
  still caps/sanitises to 240 characters. The 429 branch now says
  "rate-limiting this request" instead of assuming the daily allowance is gone.
- `/api/ai/gemini` returns `details: ["provider: reason", ...]` alongside
  `tried`, so a fallback failure no longer hides why the first provider failed.
- The supplied key was written to a private, user-only text file under
  `Documents\MGG Drive\API Keys\` and to the gitignored root `.env`. It is not
  in any documented file or source-controlled config. Because it was pasted
  into chat, rotate it at https://openrouter.ai/keys after testing.
- Version markers moved to 6.24.1.

**Live verification.** After rebuild/restart, `GET /api/ai/gemini` reported
`configured:true, provider:"openrouter",
providers:{gemini:true,openrouter:true}, model:"openrouter/free"`. A dummy
document summarization through the app's POST route answered 200 with
`provider:"openrouter"`; the earlier attempts with the pinned Gemma model were
429 from Google AI Studio's shared pool, confirming the router change was the
fix. `npm run lint`, `npx tsc --noEmit`, `npm run build`, `verify-http.mjs`,
`smoke-nextauth.mjs` (19/19) and `test-pdf-viewer.mjs` (13/13) all pass after
the restart. No key value appears in any log or client response.

---

## 16. Version 6.24.2 — why the PDFs looked blank (23 Nov 2026)

**Report.** “The PDFs are not displaying in the browser. I see a few pdfs on
the app. Did you generate these?”

**Finding 1 — yes, all eight were mine.** A database query for PDF uploads
found exactly eight documents, all exactly 209 bytes, all created on 23 Nov
2026 between 11:28 and 13:26 UTC by the upload checks in
`test-pdf-viewer.mjs` and `test-drive-upload.mjs`. They were named
`viewer-check.pdf`, `nda-acme.pdf` and `engagement-letter.pdf`. PDF.js parsed
each as one page with **zero text items** because the verification fixture is
a structurally valid but empty PDF (no content stream). The viewer was not
broken by those files — there was simply nothing to paint. They were deleted
by matching their exact bytes, so no real upload could be caught by the
cleanup. One genuine one-page PDF was then uploaded through
`/api/drive/upload`; `/api/documents/[id]/view` returned it inline and PDF.js
extracted its text, proving the round trip.

**Finding 2 — a genuine viewer defect.** `pdfjs-dist` does not bundle its data
files. `getDocument()` was called with only `data`, so PDFs that use the
standard Type 1 fonts (Helvetica, Times, Courier — extremely common) could
load without rendering their text. `scripts/copy-pdf-worker.mjs` now copies
`standard_fonts/`, `cmaps/`, `wasm/` and the worker from the pinned dependency
into `public/`, replacing old copies each run, and the viewer supplies
`standardFontDataUrl`, `cMapUrl`, `cMapPacked` and `wasmUrl`. The generated
folders are gitignored.

**Verification.** Lint, typecheck, build, live restart, all 16 PDF-viewer
checks (including the three new static-asset checks), `test-drive-upload.mjs`
(20/20), `verify-http.mjs` (all checks) and `smoke-nextauth.mjs` (19/19) pass.
All four generated asset URLs return 200 from the standalone server. A real
PDF uploaded through the app returned inline from `/view` and PDF.js extracted
its text. Zero 209-byte stubs remain in the live database; the remaining PDFs
are real, renderable one-page files. Version markers moved to 6.24.2.

---

## 17. Version 6.25.0 — AI output beside the document (23 Nov 2026)

**Report.** “I dont like how the AI ouput gets displayed in the application.
There is little the user can do apart from copy and paste. Can we have it
displayed on the side bar, where we have the Access People and Delete Tab? It
can go below that. Ideally, the Access People and Delete tabs shoould only
expand when clicked on. I want the user to have a side by side comparison of
AI and tiptap content. PDFs now display perfectly.”

**What changed.** The editor rail was rebuilt around that request:

1. **Collapsible rail.** `src/components/mmg/rail-section.tsx` is a small
   controlled `Collapsible` wrapper used by all four rail sections. Access,
   People and Delete now start closed and open independently — selecting one
   no longer forces the others shut. Delete keeps its red styling and its
   existing manager/owner guard; People keeps its document-only audience.
2. **Lifted AI state.** The one-shot answer used to be private to
   `EditorMenuBar`, whose result was a modal over the page. `EditorView` now
   owns it (`src/lib/ai-result.ts`), so the menu dispatch and the sidebar
   result share one source of truth. `runAi`, `insertAi`, `replaceAi`,
   `regenerateAi` and `discardAi` all live at view level; the server still
   enforces scope, size, role and rate limits.
3. **Answer beside the page.** `src/components/mmg/ai-rail-panel.tsx` paints
   the answer in the rail with Copy, Save as `.txt`, Regenerate, Insert at
   cursor, Replace selection (only for selection-based jobs), Discard, a
   provider/model line and a research warning. A widen/narrow button grows the
   rail from 350 px to 520 px on wide screens, so the writer can read the
   answer against the TipTap page rather than over it.
4. **Chat in the same place.** `GeminiPanel` was converted from a fixed overlay
   into an inline section and now renders inside the AI rail. The Gemini
   menu's "Chat with this document" checkbox switches the rail to its Chat
   view instead of opening a drawer. The Answer / Chat toggle keeps both AI
   surfaces available without hiding the document. `GeminiBriefDialog` is the
   only remaining AI modal; `GeminiResultDialog` was removed.
5. **Housekeeping.** ESLint now ignores the generated PDF.js data folders as
   well as the worker, README gained the side-by-side AI entry, and all
   version markers (`src/lib/version.ts`, `package.json`, `package-lock.json`,
   README) moved to 6.25.0. The PDF viewer itself was untouched: the 6.24.2
   asset fix remains in place.

Nothing about provider selection changed. OpenRouter is still primary when
its key is present, Gemini is the automatic fallback, and both receive the
same document-scoped prompt. No secret value was read, logged or repeated
during this round.

**Verification.** Clean `npm run build`, lint and typecheck all pass. After
restarting the standalone server: `verify-http.mjs` passed every check,
`smoke-nextauth.mjs` 19/19, `test-pdf-viewer.mjs` 16/16 and
`test-drive-upload.mjs` 20/20. A signed-in live probe of `/api/ai/gemini`
reported `configured:true`, `provider:"openrouter"` and
`model:"openrouter/free"`; a summarization POST against a seeded written
document answered HTTP 200 and returned text. The server stayed on port 3000
in detached mode so the preview keeps working after the verification shell
ends.

---

## 18. Version 6.26.0 — approval gate + AI assistant menu (23 Nov 2026)

**Report.** “I want the AI to be able to insert content into the TipTap Editor
with user approval. I also want to implement yjs for commenting and allowing
users to collaborate through comments. Could you walk me through this
implementation? The Gemini menu on the tiptap menu also needs some work. Make
it look better and make sure all its options actually do something.”

**Decisions confirmed with the user before coding.**

1. The first collaboration release will use **Yjs for comment presence only**:
   live cursors and “a thread changed” pings. Threads, replies, resolution and
   audit stay in SQLite, with TipTap marks anchoring them to text. Full live
   co-editing (TipTap Collaboration + Yjs as the document store) is deferred
   so the firm's ACL, marker rule and audit trail keep one source of truth.
2. The AI workstream goes first: no new infrastructure, finishing the rail
   shipped in 6.25.

**What changed.**

1. **A real approval gate.** `src/lib/ai-suggestion.ts` was turned into a
   factory (`createAiSuggestionExtension`) with `pending` in its plugin state.
   The old Keep/Discard chip is now **Approve / Reject**; the pending decoration
   is blue, and chip clicks publish to a tiny external-store bus
   (`subscribeAiChip`) instead of reaching into React refs. `EditorView`
   subscribes in an effect and runs view-level `approveAi` / `rejectAi`.
2. **Autosave suppression.** `onUpdate` clears any existing save timer and
   marks `dirty` while a pending suggestion exists, so a refresh cannot silently
   store unreviewed AI words. Approve adopts the current HTML as the new
   baseline, saves it and files `applied · approve`. Reject restores the
   snapshotted original (or deletes a plain insert), adopts that HTML as the
   baseline, and files `applied · reject`.
3. **One insert path.** Answer rail, document chat and menu “Insert last
   answer” all call `EditorView.insertAi` / `replaceAi`. Chat no longer files an
   audit receipt at insert time; only approval does. The audit route accepts
   the two new receipt-only modes without contacting a provider.
4. **AI rail feedback.** A blue **Review in the document** card shows the
   pending character count with Approve & save / Reject buttons, the section
   badge reads **Pending**, and the Insert button is labelled “Insert (needs
   approval)”.
5. **Menu redesign.** `editor-menubar.tsx` now shows **AI assistant** instead of
   Gemini, with a live check/spinner/warning line from one `aiStatus()` probe
   owned by `EditorView`. Items are grouped (Write / Understand / Review), carry
   icons and reasons when disabled, and all dispatch real work. New items:
   Insert last answer, Review pending suggestion, Clear chat and About the AI
   assistant. Refine gains a fourth `shorten` mode. Selection text is measured
   once per render. `Ctrl+Alt+W`, `Ctrl+Alt+R`, `Ctrl+Alt+S` and `Ctrl+Alt+C`
   are implemented and listed in the Help shortcut dialog. The brief dialog
   moved to `EditorView` so the menu and shortcuts share it.
6. **Housekeeping.** Version markers and all three docs moved to 6.26.0. The
   PDF viewer, ACLs and provider order were untouched. No secret value was
   read, logged or repeated.

**Next.** v6.27 shipped anchored AI edits and the hardened Kenyan-counsel
prompt instead (see §19). The SQLite comment models, ACL-guarded comment routes,
TipTap `data-comment-id` mark and Comments rail section now follow, with the Yjs
presence server after them; commenters stay out of the content room unless they
also have edit rights.

---

## 19. Version 6.27.0 — anchored AI edits + Kenyan counsel guardrails (23 Nov 2026)

**Report.** “It would be really useful if the AI edits would actually be placed
in the right place in the document. How can we go about this? Is there a way we
can highlight a section and have AI work on it and edits go to the highlighted
section? Also, the AI needs to be instructed to respond as an experienced Kenyan
Attorney. To avoid hallucinations, etc.”

**Root cause of the misplaced edits.** The old flow sent only the highlighted
*text* to the server. `EditorMenuBar` measured it while rendering, and
`EditorView.insertAi` / `replaceAi` later used whatever the caret happened to be
at when the writer clicked Insert. A two-second provider call was more than
enough for that caret to move to another paragraph.

**What changed.**

1. **An anchor, not just a string.** `src/lib/ai-anchor.ts` is a new TipTap
   extension whose ProseMirror plugin holds `{ from, to, text }`. The range is
   remapped through every transaction while the provider answers, so it follows
   the passage through edits. It paints a violet decoration that is never saved
   to the document. `runAi` sets it from the live selection at dispatch time and
   snapshots the exact text into `AiResultState.anchorText`.
2. **Placement actions.** New `insertAiAtPosition` and `replaceAiRange` helpers
   in `src/lib/ai-suggestion.ts` apply the answer to the anchor's current range.
   The rail shows a violet “Working on: …“ chip and offers **Replace highlighted
   section** and **Insert after highlight**; **Insert at cursor instead** is
   kept as an explicit override. If the passage changed while the assistant was
   working, the rail warns before approval. Regenerate reuses the same job and
   does not re-read the caret, so the target survives a retry.
3. **Every action sees the highlight.** Draft, Research and Chat previously
   ignored `selection`; now all five verbs receive the anchored passage. The
   server still caps it at 20,000 characters and refuses an empty
   selection-dependent job.
4. **Prompt hardening.** The shared system instruction in
   `src/lib/ai-gemini.ts` now defines an experienced Kenyan advocate, separates
   facts from commentary, forbids invented parties/dates/sections/case names/
   citations, requires `[VERIFY: …]` for missing facts and a verification note
   on research answers, and demands insertion-only text for draft/refine jobs.
   `buildRequest` adds a labelled HIGHLIGHTED PASSAGE block to all task prompts.
   OpenRouter consumes the same request shape, so neither provider can drift.
5. **Housekeeping.** The About dialog explains the anchor and the persona.
   Version markers and all docs moved to 6.27.0. No secret value was read,
   logged or repeated.

**Still to do.** The approval gate, ACLs, provider order and PDF reader were
unchanged. Comment threads and the Yjs presence layer remain the next
collaboration releases.

---

## 20. Version 6.28.0 — cited matter review + confidential AI opt-in (23 Nov 2026)

**Report.** “We will need to work around the Kenya Law restrictions. Lets start
with version 6.28 and after that we brainstorm on how to get data from Kenya
Law.” Earlier scope answers required the assistant to read all documents in the
current matter, filter by ACL before sending text to a provider, block
confidential documents unless the marker explicitly enables them, and never
write diary entries automatically.

**What changed.**

1. **Matter review is a new AI verb.** `AiAction` and `AiRequestBody` now include
   `review`. `AI assistant → Review current matter` dispatches it with only the
   current `documentId`; the server derives the matter from that document.
2. **Server-side corpus, not browser scraping.** New `src/lib/ai-review.ts`
   loads folders and documents for the matter, removes recycled rows, removes
   every confidential document in the query itself, and applies
   `computeGuestVisibility()` for guests as defence in depth. Documents are
   converted with the existing `htmlToText()`, split into citable passage blocks
   with document titles and folder paths, and capped at 60,000 characters total.
3. **Citations are whitelisted.** `buildReviewRequest()` issues stable passage
   ids (`D1-P1`, …) and demands JSON findings with `passageIds` and per-passage
   exact quotes. `parseReviewFindings()` discards any finding with no issued id,
   replaces a quote that is absent from the sent passage, limits the result to 24
   findings, and labels the whole response as verified only when parsing works.
4. **The rail renders findings, not raw prose.** New
   `src/components/mmg/ai-review-findings.tsx` shows severity, category, title,
   detail, source chips, suggested action and a verification note. Insert /
   Replace buttons are hidden for reviews; Copy, Save and Regenerate remain.
5. **Citations jump to the source.** `EditorView` maps the quoted words back to
   ProseMirror positions, sets the violet anchor, selects the passage and calls
   `scrollIntoView()`. Cross-document chips use a new page-level `EditorHandoff`
   so the review result survives opening another document in the same matter.
6. **Confidential AI consent is explicit and audited.** `Document` gains
   `aiOptInById` and `aiOptInAt`. New `POST /api/documents/[id]/ai-opt-in` accepts
   a change only from `confidentialById`; the AI menu exposes the switch only to
   that marker. `/api/ai/gemini` refuses marked documents until the opt-in is
   live, audits `AI_CONFIDENTIAL_BLOCKED`, `AI_CONFIDENTIAL_USE`,
   `AI_CONFIDENTIAL_OPT_IN` and `AI_CONFIDENTIAL_OPT_OUT`, and clears the consent
   when the mark is re-applied, cleared or transferred. Matter review never
   includes confidential documents, even with a live opt-in.
7. **Schema applied.** `npx prisma db push --accept-data-loss` and Prisma Client
   generation completed against `db/custom.db` without wiping data.
8. **Kenya Law unchanged.** No scraper, bulk download or unlicensed corpus was
   added. The interim assistant still labels general legal checks as “verify”
   and accepts only documents already in the matter.

**Still to do.** Deadline extraction with propose-to-diary is v6.30; diary
writes must remain explicit. Kenya Law sourcing needs a separate design pass
that respects the site’s `ai-input=no`, crawl-delay and commercial-licence
terms. DB-backed comments and the Yjs comment-only/presence layer remain after
the legal-assistant work.

---

## 21. Version 6.29.0 — AI menu regrouped by purpose (23 Nov 2026)

**Report.** “I also want a rework of the AI menu on the document editor. Group
the functions according to their purpose. For example, have all buttons related
to understand matter in one section etc.”

**What changed.**

1. **Four purpose sections.** The single AI menu in `editor-menubar.tsx` now
   reads: **Understand this matter** (Review current matter, Summarise whole /
   selection, Research legal question), **Draft and improve text** (Help me
   write, Refine selection), **Work with the answer** (Insert last answer, Review
   pending suggestion, Chat with this document, Clear chat), and **Safety and
   information** (confidential AI opt-in when the document is marked, About the
   AI assistant). The live provider status line remains pinned at the top.
2. **No functional drift.** Every `onSelect`, `onRunAi` job, shortcut, disabled
   state, permission check and audit path is unchanged. This release only moves
   items and gives the sections honest labels.
3. **Housekeeping.** The file header and the About wording describe the new
   grouping. Version markers and all documents moved to 6.29.0.

**Still to do.** Deadline extraction with propose-to-diary is now v6.31. Kenya
Law sourcing still needs its own design pass, and the Yjs comment-only/presence
layer remains after the legal-assistant releases.

---

## 22. Version 6.30.0 — Stop any running AI task (23 Nov 2026)

**Report.** “Lets have a button that can stop the AI mind thought/task.”

**What changed.**

1. **A real cancellation, not a UI trick.** `askGemini()` now accepts an
   `AbortSignal`; `EditorView` keeps a controller plus a request token for the
   one-shot answer, and `GeminiPanel` keeps one for the chat. Clicking Stop
   aborts the fetch, invalidates the token and marks the result `stopped` — a
   late provider answer can no longer repopulate the rail.
2. **The server stops too.** `/api/ai/gemini` forwards `request.signal` to both
   `callGemini()` and `callOpenRouter()`. Those functions listen for the abort
   while their own 30-second timeout still applies. A cancellation raises a new
   `cancelled` error code, so the route returns immediately instead of trying
   the fallback provider or writing an `AI_GEMINI` failure audit row.
3. **Three ways to stop.** A **Stop** button appears beside “The assistant is
   working…” in the answer rail, in the busy chat line and in place of Send in
   the chat composer; **AI assistant → Stop AI task** (Ctrl+Alt+X) works with
   the rail closed. The chat reports its busy state to `EditorView`, so the
   menu item is enabled for whichever task is running.
4. **No debris.** A stopped answer shows a “Stopped” badge and a try-again card
   rather than an error; Copy, Save, Insert and Replace stay hidden. Starting
   a new AI job, discarding the answer, clearing the chat or leaving the
   document also cancels the old request.

**Still to do.** Deadline extraction with propose-to-diary is now v6.31 and
must remain a propose-then-create flow with explicit user action. Kenya Law
sourcing needs its own licensed design pass, and the Yjs comment-only/presence
layer remains after the legal-assistant releases.

---

## 23. Version 6.31.0 — Cited deadline proposals (23 Nov 2026)

**Report.** “Okay, go ahead” after the discussion that settled on no Kenya Law
ingestion and a propose-then-diary deadline feature.

**What changed.**

1. **Same corpus, new question.** `action: 'deadlines'` joins `review` as a
   matter-wide AI job. `buildDeadlinesRequest()` asks for structured JSON using
   the exact passages produced by `buildMatterReviewCorpus()` — ACL-filtered,
   non-confidential, capped — with no today's date and no instruction to reason
   from general Kenyan procedure.
2. **Strict proposal parsing.** `parseDeadlineProposals()` keeps only rows with
   server-issued passage ids; verifies quotes against the supplied passage;
   whitelists category and confidence; validates `statedDate` as a real ISO
   date; and keeps a relative rule as `triggerRule` with `statedDate: null`.
   A prose-only answer is reported honestly as a parse warning.
3. **The table.** `AI assistant → Understand this matter → Find dates &
   deadlines` opens a collapsed list beside the page. Each row shows category,
   confidence, an editable diary date, source chips that jump to the exact
   passage using the v6.28 navigation, and the advocate's verification note.
   A relative rule asks for a trigger date; `computeRelativeDeadline()` offers
   a clearly labelled calendar-day candidate and refuses months, years or
   working-day rules rather than guessing.
4. **Diary stays human-controlled.** Selecting a row and clicking **Add
   selected to diary** opens a confirmation listing every date. Only then does
   the client call `POST /api/calendar-events` with `source: 'ai-deadline'`;
   the existing route writes `CALENDAR_DATE_ADDED` and the new marker says the
   advocate accepted an AI proposal. The extraction itself writes
   `AI_DEADLINES_PROPOSED` and never creates an event. Existing diary dates on
   the same document are checked and flagged before confirmation.
5. **Kenya Law position unchanged.** No scraper, no sitemap crawl, no bulk
   ingest and no RAG adapter were added. The firm still needs a written licence
   or API permission before official content is cached or sent to a provider.

**Still to do.** Kenya Law sourcing needs its licensed design pass. The Yjs
comment-only/presence layer remains after the legal-assistant releases.

---

## 24. Version 6.32.0 — Typed matter facts and clearer deadline dates (23 Nov 2026)

**Report.** “Generate this and walk me through the date extraction — I'm having
difficulty understanding the 2 dates that need to be entered.”

**What changed.**

1. **Typed extraction.** `action: 'facts'` joins `review` and `deadlines` as a
   matter-wide job. `buildFactsRequest()` asks for JSON only, with a narrow
   type whitelist: Monetary amount, Location, Party, Reference and Obligation.
   The prompt forbids contact details, currency conversion, totals, geocoding
   and inferred jurisdiction; `parseFactProposals()` enforces the same citation
   whitelist and quote verification as review, and marks ambiguous wording
   `needsReview` rather than guessing.
2. **Per-matter register.** A new `MatterFact` table stores only facts the
   advocate accepts, with `rawValue`, optional normalization, currency/period,
   citation passage, source quote and the acceptance name. `/api/matter-facts`
   enforces commenter read / editor write, verifies the source document belongs
   to the same matter and is not confidential, and writes `AI_FACT_ACCEPTED`.
   Removing a fact is a soft delete with `AI_FACT_REJECTED`. Nothing is shared
   between matters — this is not a clause or precedent bank.
3. **UI.** `AI assistant → Understand this matter → Extract matter facts` opens
   a filterable, collapsed table beside the page. Expanding a row reveals the
   exact wording, normalization, verified citation chips and the verification
   note; accepting selected rows uses the same confirmation discipline as the
   diary flow. Accepted facts appear below with the accepting advocate's name
   and a remove control.
4. **The two date fields, plainly.** The deadline row now calls the first field
   **Trigger date — when the clock starts**: the real date from your file, e.g.
   the date served or the date notice was given. It is used only to calculate
   the candidate and is **never written to the diary**. The second field is
   **Deadline to diarise**: the date that will actually go on the calendar.
   Inline help and a worked example (“if the trigger were 1 Dec 2026, the
   candidate would be …”) sit beside both fields.

**Still to do.** The Kenya Law authority register and research launcher remain
the next licence-safe design pass. The Yjs comment-only/presence layer remains
after the legal-assistant releases.

---

## 25. Version 6.33.0 — Cited agreement drafting from the whole matter (23 Nov 2026)

**Report.** “I want the AI to use information from different files in a folder
to write an agreement — use the entire Jambo freight and make an agreement
between Jambo freight and another party. Can the application achieve this?”
Confirmed decisions: Jambo Freight is a **matter**; read **all folders and
subfolders**; the other party is **typed in the brief**; output goes back into
the editor through the **approval gate**; the draft carries **clickable source
citations**.

**What changed.**

1. **New action `draft-agreement`.** It joins `review`, `deadlines` and `facts`
   as a matter-wide job and reuses `buildMatterReviewCorpus()` unchanged: every
   readable, non-confidential, convertible document in the matter, ACL-filtered,
   capped at 60,000 chars, with server-issued passage ids. No Kenya Law data, no
   clause bank, no scraping.
2. **Prompt discipline.** `buildAgreementRequest()` tells the provider that the
   advocate's brief is **USER-SUPPLIED**. The counterparty may be named there,
   but those details are never treated as extracted facts. The provider must
   return JSON with `title`, `parties`, `clauses`, `openItems` and
   `verificationNote`; each clause declares `source` as `document`,
   `user-instruction` or `advice`. Missing terms must be `[VERIFY: ...]`, never
   invented. No invented party, registration number, date, amount, land
   identifier or Kenyan authority.
3. **Strict parser.** `parseAgreementDraft()` discards any `document` clause
   whose citations do not survive the passage whitelist, keeps labelled advice
   and user-instruction clauses, and assembles the insertable plain-text draft.
   Prose output is reported as a parse warning rather than trusted as a draft.
4. **UI.** `AI assistant → Draft and improve text → Draft agreement from this
   matter…` (Ctrl+Alt+A) opens a brief dialog that explains the matter-wide read
   and the user-supplied counterparty. The answer rail shows the agreement text
   with the usual Insert / Replace / approval controls, plus a collapsed
   **source map** (`ai-agreement-sources.tsx`). Document clauses carry passage
   chips that jump to the exact file and quote; advice and instruction clauses
   say so explicitly; omitted documents and open items are listed.
5. **Audit.** `AI_AGREEMENT_DRAFTED` records clause count, document count, model
   and provider. No save happens until the advocate approves the inserted text.

**Still to do.** Converting uploaded PDFs to searchable text would widen the
corpus — today they are skipped and listed as “no convertible text”. The Kenya
Law authority register still needs a written licence decision, and the Yjs
comment-only/presence layer remains after the legal-assistant releases.

---

## 26. Version 6.34.0 — Supervised AI legal workbench (23 Nov 2026)

**Report.** “The AI will be tasked with similar tasks. It might not be an
agreement. It might be an affidavit, a plea bargain, etc. Will the functionality
be able to achieve this? … are we better off making an AI agent capable of
interacting with the application? Also, how do I access Accepted in this matter
and other AI stuff?”

**What changed.**

1. **Supervised agent, not an autonomous writer.** `src/lib/ai-agent.ts` builds a
   deterministic, visible plan from the advocate's goal. It never sees document
   text while choosing tools, so an uploaded file cannot smuggle instructions
   into tool selection. `ai-workbench-dialog.tsx` shows the plan, its approval
   door and its rationale, lets steps be deselected, and records each outcome.
   The runner in `editor-view.tsx` calls the existing `/api/ai/gemini` doors one
   at a time with the shared AbortController; **Stop agent** ends the run.
2. **No bypassed approvals.** Facts still pass through `POST /api/matter-facts`,
   dates through `POST /api/calendar-events` after the diary confirmation
   dialog, and text through the pending-suggestion decoration until
   **Approve & save**. The agent cannot write to the database itself.
3. **General legal drafting.** `draft-document` joins the matter-wide actions.
   `buildDocumentDraftRequest()` and `parseDocumentDraft()` keep the v6.33
   citation whitelist but vary the required structure for Agreement, Affidavit,
   Plea agreement, Letter, Notice, Motion and Other legal document. The planner
   detects the kind from the goal; the advocate can edit the goal and rerun.
   `AI_DOCUMENT_DRAFTED` records the kind, section count, document count, model
   and provider.
4. **Clear filing boundary.** The agent prepares filing-ready material and
   checklists. It does not file in court, commission affidavits or lodge a plea.
   That remains the advocate's act and responsibility.
5. **Access answer documented.** Accepted facts are not a separate page: run
   **Extract matter facts**, then scroll to **Accepted in this matter (N)** at
   the bottom of the fact panel in the editor's AI rail. The register is
   per-matter, staff-readable, editor-acceptable and audit-trailed.

**Verification (23 Nov 2026).** TypeScript, ESLint and the production build were
clean. `verify-http.mjs` passed, `smoke-nextauth.mjs` passed 19/19,
`test-pdf-viewer.mjs` passed 16/16 and `test-drive-upload.mjs` passed 20/20.
A planner/parser unit probe confirmed affidavit/motion plan detection, the
type-specific prompt, and that invented citations are dropped. An HTTP probe
confirmed the new `draft-document` action is whitelisted, validates its brief
before any provider call, and that an invalid document kind falls back safely.
Live output still depends on the external provider quota.

**Still to do.** A server-side tool registry with typed, one-time approval tokens
is the next hardening step if the firm later wants the agent to perform narrow
non-AI actions such as creating a matter folder. Kenya Law remains blocked by
the licence decision, PDF OCR is still needed for scanned sources, and the Yjs
comment-only layer remains after this work.

---

## 27. Version 6.34.1 — Persistent accepted facts and honest provider attempts (23 Nov 2026)

**Report.** “Gemini’s free quota is resting … Why doesn’t it change to
OpenRouter?” and “I want to view Accepted in this matter after closing the AI
window.”

**What changed.**

1. **The fallback was already happening.** The audit trail showed
   `openrouter · rate-limited` immediately followed by `gemini · rate-limited`
   for the same action. OpenRouter is the default first provider; Gemini is the
   automatic second. The UI only printed the last provider's message, which
   made it look as though OpenRouter was skipped.
2. **Visible attempts.** The `/api/ai/gemini` failure body still returns
   `tried`, `details` and `provider`, but the human-readable `error` now also
   names the chain, e.g. `Attempts: openrouter: rate-limited → gemini:
   rate-limited.` This reaches the existing rail error box without any new
   client state.
3. **Facts outlive the AI answer.** The accepted-register markup was extracted
   from `AiFactList` into `MatterFactRegister`. It is now mounted both in the
   facts answer and in a new collapsed-by-default **Accepted facts** rail
   section. **AI assistant → View accepted facts in this matter** opens that
   section and the rail. Acceptance and removal still pass through the audited
   `/api/matter-facts` doors; the two views share a refresh signal.

**Verification.** TypeScript and ESLint were clean after the refactor. The full
production rebuild and HTTP suites were rerun, plus a dedicated
`matter-facts` API probe and a client-bundle check for the new menu label.

---

## 28. Version 6.35.0 — One supervised door for every AI task (23 Nov 2026)

**Report.** “I want all the AI tasks to be done through the agent. The extract
dates, review current matter, and all other AI functions should be accessible
only from the AI Legal Workbench.”

**What changed.**

1. **The workbench became the launcher, not just an extra menu item.**
   `ai-workbench-dialog.tsx` now offers a tile for every former AI command.
   Single tasks build a one-step visible plan with `buildQuickAgentPlan()`; a
   free-form goal still builds a multi-step plan. Selection-only tiles are
   disabled until the editor has a real highlight, and the highlighted words
   are captured when the plan is built so they cannot be lost to a later caret
   click.
2. **Every direct provider path was removed.** `editor-view.tsx` no longer
   mounts the brief dialog or the chat panel, owns no chat state, has no
   `regenerateAi`, and exposes no direct `runAi` menu shortcut. The menu keeps
   only the workbench door, Stop, existing-proposal handling, accepted facts,
   confidential opt-in and information. The rail is now a read/decide surface
   with no Chat/Regenerate/Try again provider calls. The unused
   `gemini-panel.tsx` and `gemini-dialogs.tsx` source files were deleted.
3. **The rule is enforced server-side.** `POST /api/ai/gemini` rejects any
   provider action without `viaAgent === true` (403, “AI tasks must be run from
   the AI legal workbench.”). `runAgent()` is the only code that adds that
   marker. The `applied` receipt remains open because it is an audit note for a
   writer accepting words already proposed, not a provider call.
4. **Supervision is unchanged.** The agent still proposes only. Facts need
   Accept, diary dates need explicit confirmation, and inserted or replaced
   text stays unsaved until Approve & save. Matter-wide jobs still use the
   ACL-filtered, non-confidential corpus; confidential material still needs the
   marker's live audited opt-in. Filing means filing-ready drafts and
   checklists, never court lodgement.
5. **Audit wording matches reality.** Provider success and failure rows record
   “via AI legal workbench”, so the trail distinguishes supervised agent calls
   from the old direct paths.

**Verification.** TypeScript and ESLint were clean. The production build was
regenerated and the HTTP suites rerun: `verify-http.mjs`,
`smoke-nextauth.mjs` (19/19), `test-pdf-viewer.mjs` (16/16) and
`test-drive-upload.mjs` (20/20). The accepted-facts probe was rerun. A new
`test-agent-only.mjs` probe confirmed that a direct provider action is refused
with the workbench message, that a marked `viaAgent` action still reaches the
ordinary validation gates, that the `applied` receipt still works, and that the
compiled client no longer contains the retired direct-AI labels or shortcuts.
External provider quota remains a service dependency, not an application fault.

---

## 29. Version 6.36.0 — Production security hardening (24 Nov 2026)

**Report.** “Make the current code production ready; make sure we don't have any
vulnerabilities. Explain the Prisma advisories and why a downgrade is being
called for.”

### What changed

1. **Upload and inline-viewing XSS.** `src/lib/upload-safety.ts` is now the
   exact extension → MIME map. Both upload doors require the extension, the
   declared type and the real bytes to agree, and store the canonical MIME.
   `/api/documents/[id]/view` only serves a genuine PDF inline; every other
   byte stream is `application/octet-stream` + attachment. `/file` re-derives
   its type from name + bytes and always forces attachment. The preview
   component selects its UI from the filename as well.
2. **CSRF and throttling at the boundary.** `src/proxy.ts` rejects mutating
   `/api` calls whose `Sec-Fetch-Site` is `cross-site` or whose `Origin` is not
   an allowed app origin; non-browser API clients are unaffected. `/api/setup`
   is throttled (5/hour), and the limiter key uses the rightmost
   `X-Forwarded-For` hop so rotating the first value no longer defeats it.
   `GET /api/documents/[id]` no longer writes a VIEWED audit row.
3. **Data-leak fixes.** Bootstrap no longer sends the audit feed to guests;
   `redactConfidentialAudit()` masks currently-marked document titles in the
   management feed. `PATCH /api/users/[id]` selects safe fields instead of the
   whole row, so a no-op role change cannot return a scrypt hash. Grants,
   grant revocation and diary events honour the marker-only wall and use a
   neutral audit label for marked documents.
4. **Governance and bootstrap.** A manager cannot file a deletion request
   against an owner. `prisma/seed.ts` refuses to run when `NODE_ENV=production`.
   The setup wizard re-checks under a write transaction and no longer tells
   callers where the token lives. `src/auth.ts` fails fast if `AUTH_SECRET` is
   missing, too short or a demo/placeholder value.
5. **AI prompt boundary.** Matter passages, titles, briefs and questions are
   JSON-encoded before interpolation in `ai-gemini.ts` and `ai-review.ts`. A
   document containing `"""` can no longer close its data block and pose as an
   instruction. Accepting a fact now verifies that any supplied quote really
   occurs in the cited document.
6. **Defence in depth.** HSTS and Permissions-Policy headers were added; the
   Gemini key helper can read from stdin and no longer echoes a key prefix;
   `next-auth` is pinned exactly. Secret-shaped values found at
   `CHANGES-GOOGLE-AUTH-AND-SETUP.md` lines 21/122 were redacted and the local
   `AUTH_SECRET` / `SETUP_TOKEN` were rotated (values never printed).
7. **Regression suite.** `scripts/test-security-hardening.mjs` checks the
   cross-site boundary, guest audit payload, password-hash leak, forged upload
   and security headers over HTTP.

### The Prisma advisories, explained

`npm audit --omit=dev` reported **3 highs, but only one underlying bug**:

```
prisma 6.19.3
  └─ @prisma/config 6.19.3
       └─ effect 3.21.0   ← GHSA-7589-6fvf-x4pw (CVE-2026-121707)
```

GHSA-7589-6fvf-x4pw is a **ReDoS in Effect's `Schema.TemplateLiteral` compiled
regex** (High, CVSS 8.7, availability only). A long non-matching input against
a schema with two or more `Schema.String` spans can stall a Node event loop
for seconds. It does not expose or alter data.

`@prisma/config` 6.19.3 pins `effect` exactly to 3.21.0 and imports
`effect/Schema` at runtime. Prisma started pulling `@prisma/config` at
6.13.0-dev.1, so every 6.13–6.19 release inherits it. npm suggests
`prisma@6.12.0` simply because 6.12.0 is the **last version before
`@prisma/config` added `effect` at all** — the suggestion is a downgrade with
no patch, losing seven months of client/engine fixes. It is marked as a
breaking change by npm itself.

There is no clean stable forward Prisma release today: 7.10.1 still pins the
vulnerable `effect@3.20.0`; only a 7.11 prerelease moves to 3.22.1. The right
fix here is a targeted `overrides: { "effect": "3.22.1" }` in `package.json`
— the exact version upstream adopted. Prisma remains 6.19.3 and the client
was regenerated. `npm audit --omit=dev` now reports **0 vulnerabilities**.

Practical exposure was low: the standalone runtime ships `@prisma/client` and
the generated engine, not the `prisma` CLI, `@prisma/config` or `effect`, and
there is no `Schema.TemplateLiteral` call in the config package. The advisory
mattered for the build/CI host and for compliance scanning, which is why the
cheap forward override was preferred over a risky downgrade.

### Residual risks / owner decisions

- A strict CSP is still deliberately deferred because the app is embedded in
  a preview panel. The XSS door itself is closed; CSP would be defence in depth.
- Rate limiters and the sign-in lockout remain in process memory. Move them to
  a shared store (and move off SQLite/base64 blobs) before horizontal scaling.
- `copy-standalone.mjs` still writes the runtime `.env` into the standalone
  folder because that is how this deployment is started. Never publish that
  folder as a downloadable artifact; inject secrets at runtime instead.
- Admin 2FA is still absent. Public self-registration and the intake form are
  intentional doors; close them if the firm wants invite-only onboarding.
  The existing local evaluation database still contains the six seeded
  accounts with their shared demo password; v6.36 blocks new production seeds
  and hides demo credentials in production, but the owner must start from an
  empty database (or change those passwords) before a public deployment.
- Live provider quota, Kenya Law licensing, scanned-PDF OCR and git
  versioning remain the same external/owner decisions recorded in §28.

**Verification.** TypeScript, ESLint and the production build were clean. On
the rebuilt server: `verify-http.mjs`, `smoke-nextauth.mjs` (19/19),
`test-pdf-viewer.mjs` (16/16), `test-drive-upload.mjs` (20/20), the
accepted-facts probe, `test-agent-only.mjs`, the new
`test-security-hardening.mjs` (7/7), and `npm audit --omit=dev` (0
vulnerabilities).

---

## 30. Version 6.37.0 — Grounded, transparent agent proposals (24 Nov 2026)

**Report.** “Work on number 7 too” — implement the remaining seven agent
improvements while preserving every hard legal and security boundary.

### What changed

1. **Context/scope banner.** `AiWorkbenchDialog` receives the open document's
   client, matter, reference, title and current highlight from `EditorView`.
   It is display-only: the server still derives the matter from `documentId`.
2. **Editable plan.** `removeAgentStep()` / `moveAgentStep()` are pure helpers
   in `ai-agent.ts`; step ids are now stable through edits. The workbench adds
   up/down/remove controls and the parent prunes orphaned results.
3. **Unsupported-claim/citation check.** `verifiedCitations()` now counts
   unknown passage ids and quotes that fail verification. `ai-grounding.ts`
   produces per-row badges (`grounded`, `mixed`, `unsupported`, `instruction`)
   and an aggregate report shown above review, deadline, fact and draft
   results. Review parsing was consolidated onto the shared validator.
4. **Deadline anchor status.** `anchorStatus` and `anchorNote` come from the
   parser. Relative rules are never presented as ready diary dates; the
   advocate must supply the trigger date.
5. **Accepted-fact conflicts.** `POST /api/matter-facts` rejects a same-label,
   different-value row with `409 FACT_CONFLICT`. An explicit
   `overrideConflict: true` is audited as an override. `GET` marks both rows
   with `conflictWithValue`, so the register shows the disagreement after the
   AI panel is closed.
6. **Clause-level source map.** `AiAgreementSources` already rendered each
   clause with its passage chips; v6.37 adds the clause's grounding badge and
   keeps advice/user-instruction clauses clearly labelled as non-facts.
7. **Evaluation harness.** `scripts/test-ai-eval.mjs` and
   `npm run test:ai-eval` score the seeded golden corpus, scope visibility and
   hard workbench gates without provider quota. `--live` applies the answer
   rubric to structured results when credentials are present.

### Boundaries deliberately unchanged

The workbench remains the only provider-call front door and still sends
`viaAgent: true` from `runAgent`. There is no firm-wide search, no named-resource
resolution, no cross-matter reasoning and no provider call outside the
workbench. Facts, dates and inserted text still require the existing explicit
accept/confirm/approve gates. Confidential documents remain outside the matter
AI corpus; no Kenya Law ingestion or firm precedent/clause bank was added.

**Verification.** `tsc --noEmit`, `npm run lint`, `npm run build`,
`verify-http.mjs`, `smoke-nextauth.mjs` (19/19), `test-pdf-viewer.mjs` (16/16),
`test-drive-upload.mjs` (20/20), `test-agent-only.mjs`,
`test-security-hardening.mjs` (7/7), `test-ai-eval.mjs` (10 passed, 4 live
cases skipped without `--live`) and the new fact-conflict probe (4/4) all
passed on the rebuilt server. `npm audit` still reports 0 vulnerabilities.

### Residual decisions from §29 remain

Live provider quota, Kenya Law licensing, scanned-PDF OCR, strict CSP, shared
rate-limit storage, admin 2FA, demo-account rotation, standalone secret
injection and git versioning remain owner/service decisions. No changes were
committed or pushed because this workspace is not a git repository.

---

## 31. Version 6.38.0 — Resizable document / AI split (24 Nov 2026)

**Report.** “The user should be allowed to resize the AI/text editor cards —
sometimes they might want a larger AI card, or vice versa.”

### What changed

1. `src/lib/rail-layout.ts` holds the persisted presentation preference:
   320px minimum, 900px maximum, 350px normal preset and 620px wide preset.
   It loads after hydration like page setup, so server and first client render
   agree, and silently ignores unavailable/corrupt browser storage.
2. `editor-view.tsx` renders a labelled `role="separator"` between the writing
   surface and the xl sidebar. Dragging it changes the rail width without
   saving on every pointer move; the final width is saved on pointer-up.
3. The separator supports ArrowLeft/ArrowRight in 24px steps, Home/End for the
   two presets, and double-click to reset. A hand-dragged width is preserved
   when the existing wide/narrow toggle is used.
4. The aside now takes its width from the preference instead of the old
   two-class boolean. The editor column keeps `min-w-0 flex-1`, so shrinking
   the rail gives the room back to the document.

No AI, matter, ACL or persistence boundary changed. The resize state is local
browser presentation only; it never enters a job, proposal or audit row.

**Verification.** `tsc --noEmit`, `npm run lint`, `npm run build` and the HTTP
regression suites were rerun on the rebuilt server. Version markers and docs
moved to 6.38.0.

---

## 32. Version 6.39.0 — Sign-in through tunnels repaired (24 Nov 2026)

**Report.** “When I try to login, I get this error: Failed to construct 'URL':
Invalid URL.”

### Diagnosis

The v6.36 CSRF boundary in `src/proxy.ts` built its same-origin allowlist from
`request.nextUrl.origin` plus the configured `APP_ORIGIN` / `AUTH_URL` /
`NEXTAUTH_URL` / `NEXT_PUBLIC_APP_ORIGIN` values. In the standalone production
server `AUTH_URL=http://localhost:3000`, and behind an ngrok or preview tunnel
Next.js also derives `nextUrl` from the local bind address. The browser,
however, sends `Origin: https://<tunnel-host>`, which was not in the list. Every
credentials POST was therefore answered with
`403 {"error":"Cross-site requests are not allowed."}`.

`next-auth/react`'s `signIn()` unconditionally does `new URL(data.url)` after
that POST. An error JSON has no `url`, so the browser threw the reported
`Failed to construct 'URL': Invalid URL` and the login page never saw the real
reason. Reproduced with a tunnel Host/Origin pair: HTTP 403 with the CSRF error
body.

### What changed

1. `src/proxy.ts` adds `publicOrigin(request)`: it uses the public
   `X-Forwarded-Host` (or `Host`) and `X-Forwarded-Proto`, falling back to `http`
   for localhost and `https` otherwise, and adds that origin to the allowlist.
   A browser cannot set those forbidden headers cross-site, so the CSRF
   protection still rejects genuinely foreign Origins and `Sec-Fetch-Site:
   cross-site`.
2. `src/lib/auth.ts` no longer routes credentials through `next-auth/react`'s
   `signIn()`. It fetches the CSRF token, posts to
   `/api/auth/callback/credentials` with `X-Auth-Return-Redirect: 1`, checks
   `res.ok`, validates `data.url` with a guarded `new URL(..., location.origin)`
   and reports `data.error` when the server refused the attempt. Rate-limit and
   CSRF messages now appear verbatim instead of a browser URL exception.
   `getSession()` refreshes the client cache after success; `fetchMe()` remains
   the authoritative identity check. Google sign-in still uses NextAuth's
   normal redirect flow, which now passes the corrected boundary.
3. `scripts/verify-http.mjs` gained a tunnel-origin sign-in step that asserts
   a clean JSON answer. Version markers and docs moved to 6.39.0.

No AI, matter, ACL or persistence boundary changed. The CSRF and throttle
guards remain in place; their refusal text is simply now visible to the user.

**Verification.** `tsc --noEmit` and `npm run lint` clean; production build and
the full HTTP suite, including the new tunnel sign-in check, passed on the
rebuilt server at `http://localhost:3000`.

---

## 33. Firm-wide training deck from live screenshots (24 Nov 2026)

**Request.** Build a slide show that explains every feature with real
screenshots from the live app for a mixed firm-wide audience.

### What changed

1. `scripts/training-cdp.mjs` — a dependency-free Chrome/Edge DevTools
   Protocol driver. It launches a headless browser, attaches to the page
   target, and exposes navigation, real mouse/keyboard input, waiting and PNG
   capture. No Playwright or Puppeteer was added.
2. `scripts/capture-training-screens.mjs` and
   `scripts/capture-training-extras.mjs` — sign in through the same CSRF
   credentials flow used by the app, then capture 51 real screens: login,
   card wall, search, folder map, editor and all menus, find/replace, page
   setup, upload destination, PDF reader, share, Access/People/Accepted
   facts/Delete/AI rails, every AI workbench task form, resizable split,
   calendar, billing, audit, intake, approvals, notifications, recycle bin,
   account menu, setup and the guest view.
3. `scripts/build-training-deck.mjs` — embeds the screenshots as optimised
   JPEG data URIs and writes `training/MGG-Drive-Training.html`. The deck is
   self-contained: 49 slides, keyboard and on-screen navigation, progress,
   slide index, captions, "Try it" steps, role notes and presenter notes.
4. `scripts/verify-training-deck.mjs` — opens the generated file in headless
   Chrome and asserts slide count, one active slide, all 77 image placements
   decoded, embedded data URIs, next/End navigation and the slide index.
5. `training/README.md` records how to open, navigate and refresh the deck.
   `README.md` and `CHANGELOG.md` point to it. Temporary DOM reconnaissance
   scripts were removed after capture.

No application, ACL, AI or persistence code changed. The deck states the
existing boundaries in plain language: the workbench is the only provider
front door, `viaAgent === true` is required, AI proposes only, accepted facts
stay viewable after the AI panel closes, and there is no Kenya Law ingestion
or firm precedent/clause bank.

**Verification.** Deck verification passed in-browser: 49 slides, 77/77
images decoded, navigation and index working. The standalone application
server was restarted and the HTTP regression suite rerun after the
documentation pass.

## 34. Training deck: explicit AI-date acceptance walkthrough (24 Nov 2026)

A trainer asked whether the slides actually teach staff how to add dates
suggested by the AI. The original dates slide explained the rule and the
confirmation label, but its “Try it” steps only asked the reader to inspect
the form. The deck now contains a dedicated step-by-step slide immediately
after “Find dates and deadlines”:

1. Open a document → **AI assistant** → **Open AI legal workbench** →
   **Find dates & deadlines** → Run task.
2. Click a proposal row to expand it. Read the source passage and the
   verification note.
3. For an absolute date, check **Deadline to diarise** and correct the date if
   the source requires it.
4. For a relative rule, enter **Trigger date — when the clock starts**, click
   **Use candidate**, then re-check the calculated deadline.
5. Tick the checkbox on every proposal you have verified, or untick any
   absolute date that was preselected but is wrong.
6. Click **Add n selected to diary**, review the **Add these dates to the
   diary?** dialog, then click **Add n dates**.
7. Open **Diary** to see the accepted date and confirm it links to the cited
   document.

The slide also records that absolute dates are preselected but still require
review, relative rules start unselected, the action button is disabled without
editing rights or a valid date, duplicate warnings must be checked, and the
audit note identifies the confirmed AI proposal while the trigger date is never
saved.

`scripts/verify-training-deck.mjs` now expects 50 slides and additionally
asserts that the new slide contains the five key UI markers, so the walkthrough
cannot be dropped silently by a future rebuild. An unused
`openExampleDocument` helper was removed from
`scripts/capture-training-screens.mjs` so `npm run lint` is clean. `README.md`
and `training/README.md` point to the walkthrough. No application, ACL or AI
boundary code changed; the app version remains `6.39.0`.

**Verification.** `npm run build` and `npm run lint` passed; the deck rebuilt to
4.96 MB with 50 slides and 51 unique screenshots. In-browser verification
passed with 50 slides, 79/79 image placements decoded, next/End/index
navigation working, and all AI-date markers present. The standalone server was
restarted and returned HTTP 200; `verify-http` passed 6/6 and
`smoke-nextauth` passed 19/19.

## 35. Version 6.41.0 — controlled fee figures, cited defaults and retention controls (30 Nov 2026)

This release finishes the approved design items. The six roles stay the same:
Guest, Commenter, Editor, Manager, Owner and Admin. Work material is not a
seventh role, and no change hides a record from a lawful audit or forensic
investigation. Confidentiality still means access control, encryption and
restricted retention.

### Matter fee estimate

- The ARO-guided calculator is a matter feature with a provisional estimate
  from the details entered at matter start. The rule is plain: **no matter
  access, no calculator data**. Below Manager, matter access comes from the
  responsible advocate field or an explicit internal matter grant. Managers are
  partners with a drive-wide view and may edit calculations; Owners and Admin
  can too. Outside brief invitees never edit fees, and `EDIT_FEES` is
  internal-only.
- Every input and calculated figure is human-editable. A human edit is marked
  **Human adjusted** and keeps the original amount, the new amount, who changed
  it, when and why. Regenerating an estimate does not overwrite a human edit.
- The external ARO site is an external estimating/checking aid, not MGG Drive's
  billing source of truth. We did not copy its code, page text or curated
  tables. Common figures for High Court and Subordinate Court suits, land,
  security, leases, company work, debt collection and election work were checked
  on the Kenya Law consolidated Advocates (Remuneration) Order, Legal Notice 64
  of 1962, version dated 31 December 2022. Page references come from the Law
  Society of Kenya copy of L.N. 35/2014, pp. 279–299. This includes Schedule 6,
  Part A, item 1(a): KES 45,000 where the value does not exceed KES 500,000, and
  both Subordinate Court scales. Many ARO figures are minimums or formulas, and
  current court fees are separate. The rule set stays unverified until changes
  after that version and current court fees are checked. All billing defaults
  remain at **zero** until someone enters a verified figure from a primary
  source. The calculator warns that its figures are a working estimate, not a
  current-law quotation.
- Human fee edits on a matter stay separate from controlled rule-set edits.
  The calculator only creates drafts. A Manager, Owner or Admin still approves
  through the billing gate before one real `ClientExpense` is posted.

### Diary, court links and work material

- A calendar date stores a real `eventType` alongside Actual/Prep. Actual is a
  deep red solid chip with a calendar icon; Prep is a deep teal solid chip with
  a clock icon. Words say which is which. Timed court dates show Nairobi time;
  all-day dates stay plain dates.
- Prep dates keep their automatic or manual state and lead time in their own
  fields. Automatic prep moves back from weekends and Kenyan public holidays;
  a manual non-working date warns, and the user may keep it. Chip titles show
  the first three words, with an ellipsis only when shortened; the full title
  stays in the detail view.
- “Usual material for this date” is an amber advisory hint in Matter file
  check. It never blocks a date. UI wording stays “Add to matter file”,
  “Work material” and “Matter file check”, never “upload proof”.
- Court search finds a curated link by judge or magistrate name and by court or
  location such as Milimani; manual paste remains available. Bulk paste uses
  `court | magistrate or judge | platform | link | date checked`, validates
  every row first, creates missing courts and audits each saved link. A
  one-event URL edit never rewrites the curated directory.
- The stale-link prompt offers **Check link**, **Link checked today** and
  **Keep this link**. Check link refreshes only that event from the directory;
  Link checked today records checker and time; Keep this link is audit-only.
- Idd/Eid dates need a yearly check. Managers, Owners and Admin record a
  confirmed date by hand from a Gazette notice or moon-sighting report, with
  year, source, checker, time and note. Until the year is confirmed, prep dates
  warn **Needs yearly check**. No date is scraped or guessed.
- Owner daily summary order is Overdue, No material after the date elapsed,
  Today, Work material added, New dates added yesterday, Marked not needed.
  Overdue work material with `ADDED` highlights the Added badge; both states can
  be true.

### Billing defaults and approval

- `BillingRuleSet` and the extended `BillingRule` hold versioned, cited
  department + event-type figures. One set is active at a time. Only Managers,
  Owners and Admin maintain defaults; every create, update and activation is
  audited. Old seed labels such as `COURT_HEARING`/`LAND_REGISTRY` were replaced
  by real diary event types.
- Completing a calendar date can create one pending draft priced from the
  active cited set. A receipt amount overrides the default. Approval posts one
  real `ClientExpense`, carries the citation into the ledger and audits the
  decision; rejection records the decision without posting a charge. Approval
  cannot post the same draft twice.

### Retention, legal hold and invites

- Legal hold is Owner/Admin-only with a mandatory reason. It blocks purge and
  final delete, but normal deletion into the Recycle Bin still works. Every
  hold, lift and blocked purge is audited. The badge reads **Legal hold —
  deletion blocked**.
- The Secure Bin keeps its name and stays Owner/Admin-only inside the Recycle
  Bin. It waits 60 days, has no Restore, shows a countdown, keeps the audit
  trail, and disables “Delete permanently” while the wait is live. A deleting
  user gets the event in their own Recycle Bin with Restore; Owner/Admin review
  ends with Restore or Permanent delete, and the deleting user's bin item
  disappears after review with notice.
- Invite links keep a raw high-entropy token in the link and store only its
  SHA-256 hash server-side. Links are one-use and expiry-bound, and they are
  invalidated with the grant. The inviter copies and sends the link manually.
  Outside brief invitees get no personal calendar and no fee-editing right.

### Database, docs and training deck

- Schema adds `BillingRuleSet`, extended `BillingRule`, `CalendarEvent.eventType`,
  `CourtHearingLink.lastCheckedBy`, `LegalHold`, `HolidayConfirmation`, the
  legal-hold flags and `LegalHold.batchId`. `AroRuleSet` also carries
  `lastCheckedAt`, so an ARO version records its source, effective date,
  approver and last-checked date in one place. `npm run db:generate` and
  `npm run db:push` succeeded. A pre-change backup was kept at
  `db/custom.db.v6-41-0-backup-20261130-145857`.
- `prisma/seed.ts` now deletes rule sets before rules and seeds one active,
  cited, zero-amount billing defaults set. The ARO starter set carries the
  common cited land, security, lease, company, debt, High Court and Subordinate
  Court figures, including both Subordinate Court scales, plus a last-checked
  date. It stays unverified because changes after the checked consolidation and
  current court fees still need checking. The old demo universe was replaced
  by five synthetic matters: land dispute, personal-injury civil claim,
  criminal fraud, election petition and breach of supply contract. They include
  client statements, affidavits, a plaint, a charge sheet, judgments, a decree
  and one real one-page PDF for the inline reader. Two documents carry
  confidential markers and Nova keeps exactly two shares.
- The training deck was refreshed to v6.41.0: 55 slides, 57 live screenshots,
  five new slides for court links/prep/work-material hints, the matter fee
  estimate, billing defaults and approval, the Idd/Eid yearly check, and legal
  hold with the Secure Bin. `scripts/verify-training-deck.mjs` checks the
  version, slide count, unique screenshot count and the new slide markers. The
  deck of record is now the Google Slides copy; the local HTML and PPTX files
  are build sources only. Presenter notes are in the real Speaker notes area
  of each Google Slide, not printed on the slide. `README.md`,
  `training/README.md` and this change note carry the fee-source and
  no-ingestion caveats.

**Verification.** `npm run lint`, `npx tsc --noEmit --pretty false` and
`npm run build` passed. The standalone server listens on IPv4, so the final
HTTP check used `http://127.0.0.1:3000`. All smoke suites passed: `smoke-nextauth` 19/19,
`smoke-invite-claim-flow` 11/11, `smoke-calendar-fixes` 17/17,
`smoke-calendar-deletion` 21/21, `smoke-prep-field` 13/13,
`smoke-court-search` 12/12, `smoke-aro-calculator` 31/31, `smoke-aro-ui` 14/14,
`smoke-v641-billing-defaults` 22/22, `smoke-v641-court-links` 14/14 and
`smoke-v641-compliance` 31/31. The rebuilt training deck passed in-browser
verification: 55 slides, 57 unique screenshots, 89/89 image placements decoded,
navigation and index working. After reseeding and restarting the standalone
server, `verify-http` passed 6/6.

## 36. ARO figure check and Google Slides speaker notes (30 Nov 2026)

- The ARO source line now records the Kenya Law consolidated Advocates
  (Remuneration) Order, Legal Notice 64 of 1962, version dated 31 December 2022,
  and keeps the L.N. 35/2014 page references from the Law Society of Kenya copy.
  The active seed version is `2026-11-30-kenya-law-checked-bands`. Only the
  already-captured Kenya Law text was read; no further browsing session,
  scraping or ingestion was added.
- Schedule 7 higher-scale Subordinate Court instruction bands were added:
  KES 15,000, 30,000, 40,000, 65,000, 90,000 and 120,000 by value band, then
  KES 120,000 plus 2.5% of the excess above KES 2,000,000. The defended tick on
  the matter chooses the higher scale; undefended matters keep the lower scale.
  The rule set stays unverified because later changes and current court fees
  still need checking.
- The training deck was rebuilt so Google Slides is the only deck of record:
  https://docs.google.com/presentation/d/11mPeUOxgc_EzbpTBDZn2vpIrbn0jHmBmSVcgGwWBycQ/edit
  The visible **Presenter Notes** section was removed from every local HTML
  slide. Presenter text is exported from the slide data into real PowerPoint
  notes pages, and Google Slides imports those pages into **Speaker notes**.
  The local HTML and PPTX files are build sources only.
- Temporary Kenya Law and Slides reconnaissance scripts were removed after the
  hand-off. `README.md`, `training/README.md` and this change note point only to
  the final Slides copy.

**Verification.** `npm run lint`, `npx tsc --noEmit --pretty false` and
`npm run build` passed. `smoke-aro-first-rule` passed 21 checks, including the
Kenya Law source, both Subordinate Court scales and the higher-scale excess
rule. All other smoke suites passed again against the rebuilt dev server. The
deck verifier passed 55 slides, 57 unique screenshots and 89/89 decoded image
placements; the PPTX contains 55 notes pages linked to 55 slides; and the
signed-in Google Slides file was opened at **View → Go to speaker notes** with
the expected notes text visible on the slide notes panel. After reseeding and
starting the standalone server, `verify-http` passed 6/6.

