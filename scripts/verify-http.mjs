// scripts/verify-http.mjs — end-to-end health check for MGG Drive.
// Usage: node scripts/verify-http.mjs http://localhost:3000
//
// Performs the same journey a real browser performs, in order:
//   1. GET  /api/auth/csrf                — the NextAuth handshake answers.
//   2. POST /api/auth/callback/credentials — sign in as the seeded owner
//      (email + the demo password), carrying the cookies step 1 set.
//   3. GET  /api/auth/me                  — the session cookie proves who we
//      became (Version 6.13: the old step POSTed to /api/auth/sync, a route
//      that retired when NextAuth took over sign-in — the check had been
//      reporting FAIL on an app that was perfectly healthy).
//   4. GET  /                             — the home page HTML renders.
//   5. GET  <a compiled /_next asset> with an ngrok Origin header — the exact
//      request shape that allowedDevOrigins exists for (a dev-mode wall).
//
// Requires the seeded demo firm (npm run db:seed): gicharu.k@mgg.co.ke.
// Prints PASS/FAIL per step and exits 0 only when every step passed.

const base = (process.argv[2] ?? "http://localhost:3000").replace(/\/$/, "");

let failures = 0;
function report(step, ok, detail) {
  console.log(`${ok ? "PASS" : "FAIL"}  ${step}${detail ? "  — " + detail : ""}`);
  if (!ok) failures += 1;
}

const OWNER = { email: "gicharu.k@mgg.co.ke", password: "mgg1234" };
const jar = new Set(); // "name=value" pairs, exactly as Set-Cookie delivered them

function absorb(res) {
  for (const c of res.headers.getSetCookie?.() ?? []) jar.add(c.split(";")[0]);
}
const cookieHeader = () => [...jar].join("; ");

// Step 1 — CSRF handshake.
let csrfToken = null;
try {
  const res = await fetch(`${base}/api/auth/csrf`);
  absorb(res);
  const body = await res.json().catch(() => ({}));
  csrfToken = body?.csrfToken ?? null;
  report("csrf handshake (GET /api/auth/csrf)", res.ok && !!csrfToken, res.ok ? "token issued" : `HTTP ${res.status}`);
} catch (e) {
  report("csrf handshake (GET /api/auth/csrf)", false, e.message);
}

// Step 2 — sign in through the credentials door (the real production door).
try {
  const res = await fetch(`${base}/api/auth/callback/credentials`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", cookie: cookieHeader() },
    body: new URLSearchParams({ csrfToken: csrfToken ?? "", email: OWNER.email, password: OWNER.password }),
    redirect: "manual",
  });
  absorb(res);
  const location = res.headers.get("location") ?? "";
  const hasSession = [...jar].some((c) => c.includes("session-token"));
  const ok = !location.includes("error") && hasSession;
  report(
    "sign-in (POST /api/auth/callback/credentials)",
    ok,
    ok ? "session cookie minted" : `HTTP ${res.status}${location ? " -> " + location : " (no session cookie)"}`
  );
} catch (e) {
  report("sign-in (POST /api/auth/callback/credentials)", false, e.message);
}

// Step 3 — the server says who we are.
try {
  const res = await fetch(`${base}/api/auth/me`, { headers: { cookie: cookieHeader() } });
  const body = await res.json().catch(() => ({}));
  report(
    "session check (GET /api/auth/me)",
    res.ok && body?.user?.email === OWNER.email,
    res.ok ? `signed in as ${body.user.email} (role ${body.user.role})` : `HTTP ${res.status}`
  );
} catch (e) {
  report("session check (GET /api/auth/me)", false, e.message);
}

// Step 4 — home page HTML.
let assetPath = null;
try {
  const res = await fetch(`${base}/`);
  const html = await res.text();
  const m = html.match(/\/_next\/static\/[a-zA-Z0-9/._-]+\.(?:js|css)/);
  assetPath = m ? m[0] : null;
  report("home page (GET /)", res.ok && html.length > 500, `HTTP ${res.status}, ${html.length} bytes`);
} catch (e) {
  report("home page (GET /)", false, e.message);
}

// Step 5 — a compiled asset, requested AS IF the browser came through ngrok.
if (assetPath) {
  try {
    const res = await fetch(`${base}${assetPath}`, {
      headers: { Origin: "https://mmg-demo.ngrok-free.app" },
    });
    report(
      "asset via ngrok origin (allowedDevOrigins)",
      res.ok,
      `GET ${assetPath} with Origin: https://mmg-demo.ngrok-free.app -> HTTP ${res.status}`
    );
  } catch (e) {
    report("asset via ngrok origin (allowedDevOrigins)", false, e.message);
  }
} else {
  report("asset via ngrok origin (allowedDevOrigins)", false, "no /_next asset found in home page HTML");
}

// Step 6 — v6.39: sign in exactly as a browser behind a tunnel does. The
// public Host/Origin differ from the server's local bind address; the CSRF
// boundary must accept them and the JSON answer must carry a usable url. The
// old refusal produced "Failed to construct 'URL': Invalid URL" in the login
// page because next-auth/react fed the error JSON straight into new URL().
try {
  const tunnel = "https://mmg-demo.ngrok-free.app";
  const tunnelHeaders = {
    host: "mmg-demo.ngrok-free.app",
    "x-forwarded-host": "mmg-demo.ngrok-free.app",
    "x-forwarded-proto": "https",
    origin: tunnel,
  };
  const csrfRes = await fetch(`${base}/api/auth/csrf`, { headers: tunnelHeaders });
  const tunnelJar = new Set();
  for (const c of csrfRes.headers.getSetCookie?.() ?? []) tunnelJar.add(c.split(";")[0]);
  const csrf = (await csrfRes.json().catch(() => ({})))?.csrfToken ?? "";
  const res = await fetch(`${base}/api/auth/callback/credentials`, {
    method: "POST",
    headers: {
      ...tunnelHeaders,
      "content-type": "application/x-www-form-urlencoded",
      "x-auth-return-redirect": "1",
      cookie: [...tunnelJar].join("; "),
    },
    body: new URLSearchParams({
      csrfToken: csrf,
      email: OWNER.email,
      password: OWNER.password,
      callbackUrl: `${tunnel}/`,
      json: "true",
    }),
    redirect: "manual",
  });
  const body = await res.json().catch(() => ({}));
  let clean = false;
  try {
    clean = !new URL(body.url).searchParams.get("error");
  } catch {
    clean = false;
  }
  const ok = res.ok && clean;
  report(
    "tunnel-origin credentials sign-in",
    ok,
    ok ? "session minted through the ngrok Origin" : `HTTP ${res.status} ${JSON.stringify(body).slice(0, 120)}`
  );
} catch (e) {
  report("tunnel-origin credentials sign-in", false, e.message);
}

console.log(failures === 0 ? "RESULT: ALL CHECKS PASSED" : `RESULT: ${failures} CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
