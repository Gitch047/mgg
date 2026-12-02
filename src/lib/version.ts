// SINGLE SOURCE OF TRUTH for the application version.
// The Task 67 lesson: the sidebar chip was bumped to v6.12.0 while the mobile
// header chip and the footer still read v6.8.0 — three hand-typed literals
// drifting apart release by release. Every version marker in the UI imports
// APP_VERSION from this file; bump it together with package.json (and the
// lockfile) on every release.
export const APP_VERSION = '6.42.0';
