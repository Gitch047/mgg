// ensure-admin.mjs — the watchdog's answer to the 08:30 incident.
//
// THE INCIDENT: a sandbox recycle reseeded the demo firm (the seed has no
// role-6 ADMIN), so /api/setup answered { needed: true } and the v6.18
// first-run gate parked EVERY visitor on the setup wizard — the login page
// with its Google and password doors was unreachable. The boss read it as
// "the new version broke Google sign-in".
//
// THE FIX: idempotent admin provisioning through the REAL first-run door
// (POST /api/setup with the server's SETUP_TOKEN). Safe to run on every
// watchdog pass: when an admin already exists the GET says so and the
// script exits without touching anything. Credentials come from .env
// (ADMIN_SEED_EMAIL / ADMIN_SEED_PASSWORD) — never printed, never logged.
const GW = process.env.ADMIN_SEED_GATEWAY ?? 'http://127.0.0.1:3000';

const setup = await (async () => {
  const res = await fetch(`${GW}/api/setup`);
  return res.json();
})();

if (!setup.needed) {
  console.log('admin: present — nothing to do');
  process.exit(0);
}

const token = process.env.SETUP_TOKEN ?? '';
const email = process.env.ADMIN_SEED_EMAIL ?? '';
const password = process.env.ADMIN_SEED_PASSWORD ?? '';

const problems = [];
if (!token) problems.push('SETUP_TOKEN missing from .env');
if (!email) problems.push('ADMIN_SEED_EMAIL missing from .env');
if (!password || password.length < 12) problems.push('ADMIN_SEED_PASSWORD missing or shorter than 12 chars');
if (problems.length) {
  console.error('cannot provision admin:', problems.join('; '));
  process.exit(1);
}

const res = await fetch(`${GW}/api/setup`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    setupToken: token,
    name: 'MGG Supreme Admin',
    email,
    password,
  }),
});

if (res.status === 201) {
  const body = await res.json();
  console.log(`admin: provisioned (${body.user.email}, role ${body.user.role}) — the login page is reachable again`);
  process.exit(0);
} else {
  const body = await res.json().catch(() => ({}));
  console.error(`admin: provisioning failed (HTTP ${res.status}) ${body.error ?? ''}`);
  process.exit(1);
}
