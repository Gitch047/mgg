#!/usr/bin/env bash
# scripts/reseed.sh — the RESEED-BETWEEN-SUITES primitive (house cleaning, Nov 2026).
#
# Why this script exists: deleting db/custom.db while the dev server is
# running leaves the server's Prisma connection pool holding file descriptors
# to the DELETED inode. Queries then read a phantom database — the smoke
# suite "saw" 10 documents that only existed in the old file. The version
# suite passed only because its server had just booted with an empty pool.
#
# THE RULE: a reseed is only honest if the dev server is (re)started AFTER
# the new database file exists. This script does the whole dance in the
# proven order: stop server -> rebuild + seed -> start server -> verify.
#
# Usage: bash scripts/reseed.sh
set -e
cd /home/z/my-project

# 1. Stop any server (the wrapper, the CLI, the spawned child — and since
#    Task 76 the port's usual resident is the PRODUCTION standalone, which
#    none of the "next" patterns match; a reseed with a live server holding
#    the old inode is the phantom-database bug).
pkill -f "next dev" 2>/dev/null || true
pkill -f "next-server" 2>/dev/null || true
pkill -f "standalone/server.js" 2>/dev/null || true
sleep 2

# 2. Rebuild the database from the schema and fill the demo firm.
rm -f db/custom.db
npm run db:push --silent
npm run db:seed 2>&1 | tail -4

# 3. Start the dev server on the FRESH file and wait until it answers.
setsid nohup npm run dev > /tmp/mgg-dev.log 2>&1 &
for i in $(seq 1 20); do
  # `|| echo 000` matters: with set -e, curl's exit 7 (connection refused
  # while the server is still booting) would otherwise kill this script.
  code=$(curl -s -o /dev/null -w "%{http_code}" --max-time 5 http://localhost:3000/ 2>/dev/null || echo 000)
  [ "$code" = "200" ] && break
  sleep 3
done
if [ "$code" != "200" ]; then
  echo "RESEED FAILED: server did not come up (last status $code)"
  exit 1
fi
echo "reseed complete — server up on the fresh database (status $code)"
