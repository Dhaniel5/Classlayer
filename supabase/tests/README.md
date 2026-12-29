# Tests

These run on a throw-away local Postgres (with a stub of Supabase's `auth` schema) and on a fake Supabase
server. They check the access rules and the server functions, not Supabase itself.

## 1. Database access rules (many schools, teachers, parents, delegation)

    createdb cltest
    psql -d cltest -f supabase_auth_stub.sql -f ../migrations/001_init.sql \
         -f ../migrations/002_assignments_and_features.sql -f ../migrations/003_multi_school_and_logins.sql
    psql -d cltest -f rls_test_multischool.sql

Read the `expect` notes next to each result. Two schools with identical class names and student codes are
created; the tests then try to read and write across them as every kind of user (including a disabled login, a
suspended school and the platform owner).

## 2. Upgrading a database that already has data

`legacy/` holds the original single-school tests. To check an upgrade: run 001 and 002, run
`legacy/rls_test.sql` and `legacy/rls_test_assignments.sql` (this fills the database with sample data), apply
003, and confirm each user can still see the same records.

## 3. Server functions (`manage-logins`, `platform-admin`)

Needs Deno and Node.

    DENO_BIN=deno node functions_test.mjs

Checks who may create / reset / disable logins, school isolation, password quality, and that a half-created
account is cleaned up when something fails.
