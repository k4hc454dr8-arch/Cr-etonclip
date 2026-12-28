#!/usr/bin/env bash
# Lance les essais du serveur sur une vraie base d'essai (PostgreSQL, PostgREST, Deno). Rien ne sort de la machine.
# Une autre version : SOURCE=/chemin tests/lancer.sh
set -uo pipefail
ICI="$(cd "$(dirname "$0")" && pwd)"; export SOURCE="${SOURCE:-$(dirname "$ICI")}"
T="$(mktemp -d)"; BIN="$(ls -d /usr/lib/postgresql/*/bin | sort -V | tail -1)"; PORT=54331
C=(); [ "$(id -u)" = 0 ] && { chown postgres "$T"; C=(runuser -u postgres --); }
fin() { kill "${PR:-}" 2>/dev/null; "${C[@]}" "$BIN/pg_ctl" -D "$T/pg" -m immediate stop >/dev/null 2>&1; rm -rf "$T"; }; trap fin EXIT
cd "$T"
"${C[@]}" "$BIN/initdb" -D "$T/pg" -U postgres -A trust -E UTF8 --locale=C >/dev/null && "${C[@]}" "$BIN/pg_ctl" -D "$T/pg" -o "-p $PORT -k $T -c listen_addresses=127.0.0.1" -w -l "$T/log" start >/dev/null || { echo "La base d'essai ne démarre pas"; exit 1; }
export TEST_DB="postgres://postgres@127.0.0.1:$PORT/postgres" TEST_SECRET="secret-des-tests-de-plus-de-32-lettres" TEST_REST="http://127.0.0.1:54332"
psql -q -v ON_ERROR_STOP=1 "$TEST_DB" -f "$ICI/base/structure.sql" >/dev/null || exit 1
M="$SOURCE/serveur/sql/1_limites.sql"; [ -e "$M" ] && for _ in 1 2; do psql -q -v ON_ERROR_STOP=1 "$TEST_DB" -1 -f "$M" >/dev/null 2>"$T/err" || { cat "$T/err"; echo "✗ 1_limites.sql ne passe pas"; exit 1; }; done
PG="${POSTGREST:-$HOME/.cache/imagine-tests/18.0/postgrest}"
[ -x "$PG" ] || { mkdir -p "$(dirname "$PG")"; curl -sSL https://github.com/PostgREST/postgrest/releases/download/v18.0/postgrest-v18.0-linux-static-x86-64.tar.xz | tar -xJ -C "$(dirname "$PG")"; }
PGRST_DB_URI="${TEST_DB/postgres@/authenticator@}" PGRST_DB_SCHEMAS=public PGRST_DB_ANON_ROLE=anon PGRST_JWT_SECRET="$TEST_SECRET" PGRST_SERVER_PORT=54332 "$PG" >"$T/rest.log" 2>&1 & PR=$!
for _ in $(seq 50); do curl -s -o /dev/null http://127.0.0.1:54332/ && break; sleep .2; done
"${DENO:-deno}" test -A --no-check --no-lock --node-modules-dir=none "$ICI/serveur.test.ts"
