import type { NextConfig } from "next";

// MMG Drive — Next.js configuration.
//
// allowedDevOrigins is the ngrok cure (Task 37). In dev mode Next.js serves
// /_next/ assets ONLY to origins it trusts, and localhost is the only default.
// When the tunnel URL (anything *.ngrok-free.app) asks for those assets, the
// dev server used to answer 403 — which freezes the page on "Loading…" with
// a console full of blocked requests. Listing the tunnel families here tells
// the dev server: these origins are ours, serve them.
//
// Production (next build + standalone server) does not check this list —
// it is a dev-only wall. That is why the fix lives in the config and not in
// some middleware: the wall only ever existed in dev.
//
// House cleaning (Nov 2026):
//   - typescript.ignoreBuildErrors is GONE. It was a Version 3 comfort
//     blanket from before the tree was type-clean; a production build must
//     FAIL on a type error, not shrug and ship it.
//   - poweredByHeader: false stops the server advertising "X-Powered-By:
//     Next.js" on every response — free information for an attacker is
//     still information.
//   - headers() adds the two zero-risk hardening headers to every route:
//     nosniff (never let the browser guess a content type) and a strict
//     Referrer-Policy (document URLs must not leak to other hosts).
//     A CSP / frame-ancestors policy is deliberately NOT added yet: the
//     preview panel may embed the app, and that needs its own tested round.

const nextConfig: NextConfig = {
  output: "standalone",
  // Version 6.15 — the drag-and-drop upload lesson. Next.js buffers a request
  // body up to proxyClientMaxBodySize (default exactly 10 MiB) before a route
  // handler ever sees it; a 10 MB file plus multipart overhead crossed that
  // line and the route answered a vague 400 "could not be read" instead of
  // its own friendly 413. 15 MB gives the 10 MB per-file cap comfortable
  // headroom while keeping the real cap in OUR route, where the message is
  // human and the audit story stays honest.
  experimental: {
    proxyClientMaxBodySize: "15mb",
  },
  allowedDevOrigins: [
    // Headless smoke runs and local debugging open the app on 127.0.0.1;
    // Next.js trusts plain localhost by default but not this loopback alias.
    // Without it the dev HMR socket is refused and the page can freeze on
    // "Loading MGG Drive…" before React takes over.
    "127.0.0.1",
    "localhost",
    "*.ngrok-free.app",
    "*.ngrok.app",
    "*.ngrok.dev",
    "*.ngrok.io",
    // Version 6.15.1 repair — the preview gateway is one more tunnel family.
    // After a sandbox recycle the live link serves the dev server, and
    // without this entry the dev-only wall froze THAT page on "Loading…"
    // too (the boss's stuck-link report, Nov 2026). Production ignores
    // this list; the entry costs nothing there.
    "*.space-z.ai",
  ],
  poweredByHeader: false,
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          // v6.36 — HTTPS deployments only honour HSTS; on localhost it is
          // ignored by browsers, so the header is harmless in development.
          { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()" },
        ],
      },
    ];
  },
};

export default nextConfig;
