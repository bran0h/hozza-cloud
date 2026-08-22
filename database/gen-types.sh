#!/usr/bin/env sh
# Regenerates types/database.types.ts from the live schema.
#
# Uses --db-url rather than --project-id so it needs no Supabase login, just the
# DATABASE_URL already in .env. Requires Docker (the CLI runs postgres-meta in a
# container). Re-run after every migration that changes the schema.
set -e
[ -n "$DATABASE_URL" ] || { echo "DATABASE_URL is not set"; exit 1; }
npx --yes supabase@latest gen types typescript --db-url "$DATABASE_URL" > types/database.types.ts
echo "wrote types/database.types.ts"
