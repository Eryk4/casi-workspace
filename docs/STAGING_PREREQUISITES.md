# Staging prerequisites — provider-neutral contract

## Purpose

This contract prepares CASI Workspace for a staging environment on any PaaS with PostgreSQL and S3-compatible durable storage. It does not deploy resources and contains no provider credentials.

The application must never silently replace PostgreSQL with SQLite or S3 with local storage in staging.

## Runtime versions

- Python: `3.11.9` in `.python-version`.
- Node.js: `24.18.0` in `.nvmrc`.
- Node engine: `>=24.18.0 <25`.
- npm engine: `>=11.16.0 <12`.

Local development, CI, staging, and later production should use the same runtime lines. Upgrade these files and `frontend/package.json` together, then rerun the complete regression suite before deployment.

## Database lifecycle

Schema migration, schema validation, administrator creation, demo seed, filesystem preparation, and HTTP startup are separate operations.

### Explicit schema command

```bash
python -m app.cli.database_migrate --check
python -m app.cli.database_migrate --apply
```

Both commands disable local env-file loading before importing application configuration. They require an explicit PostgreSQL engine and DSN. They never create a default administrator, seed data, reset data, start HTTP, or initialize storage.

`--check` opens the database read-only and returns:

- exit `0` when the current schema marker is ready;
- exit `3` when an explicit migration is required;
- exit `1` for unsafe configuration or a system-level failure;
- exit `2` for invalid CLI usage.

`--apply` runs only the existing additive/idempotent schema bootstrap and records the current schema marker.

### Backend bootstrap modes

`INVOICE_DATABASE_BOOTSTRAP_MODE` supports:

- `auto` — compatible local development: prepare local directories, migrate schema, create the local default administrator, and optionally seed;
- `validate` — staging contract: read-only schema readiness check, no migration, no administrator, no seed, no storage directory creation;
- `off` — no migration and no validation; reserved for controlled diagnostics, not recommended for staging.

Staging must use `validate`. A missing schema stops the backend before services or HTTP start.

The provider-neutral backend command is:

```bash
python run.py --mode web --host 0.0.0.0 --port <platform port>
```

`web` does not start the legacy email, task-reminder, or knowledge polling loops. The optional local `auto` startup hint no longer prints credentials. Do not use `auto` in staging or production; it can still create an account with development defaults.

### First system owner on a fresh installation

After schema migration, but before exposing the app, verify that the process points to the intended empty database. In a trusted interactive terminal, use explicit process configuration (`INVOICE_DB_ENGINE=postgresql` and the target DSN from the secret store; for SQLite, `INVOICE_DB_ENGINE=sqlite` and an absolute `INVOICE_SQLITE_PATH` to an existing migrated file). Then run:

```bash
python -m app.cli.provision_system_owner --apply --login <chosen-login>
```

Enter a unique password of at least 16 characters twice via the hidden prompt. Do not pass passwords on the command line or store this credential in backend startup configuration. The command does not load local environment files, and it refuses to read a password when hidden input is unavailable.

The command requires the current schema and zero existing users. It creates a global `system_owner` (not an organization owner) and its audit event in one locked transaction. A repeated attempt cannot change the existing account or password. It does not migrate, seed, start HTTP, create a session or initialize storage. A data-migration target that will receive existing users must not be bootstrapped this way before import. Recovering a populated installation with no active system owner is a separate procedure.

SQLite tests cover the command, repeated and concurrent attempts, audit rollback, and unsafe input/configuration. Before production use, exercise the command against disposable PostgreSQL and verify interactive secret entry in the actual operator terminal.

## Frontend

```bash
cd frontend
npm run build
npm run start:paas
```

`start:paas` runs the production Next.js server on `0.0.0.0` and reads `PORT`. Missing `PORT` uses local smoke-test port `3000`. Invalid ports fail before Next.js starts. The wrapper is Node-based and works on Windows and Unix-like PaaS environments.

## Durable S3-compatible storage

The storage provider is selected with:

```text
INVOICE_STORAGE_BACKEND=s3
INVOICE_REQUIRE_DURABLE_STORAGE=true
INVOICE_S3_REQUIRE_TLS=true
```

Required S3-compatible configuration:

- `INVOICE_S3_ENDPOINT_URL` using HTTPS;
- `INVOICE_S3_REGION`;
- `INVOICE_S3_BUCKET`;
- `INVOICE_S3_ACCESS_KEY_ID`;
- `INVOICE_S3_SECRET_ACCESS_KEY`;
- optional `INVOICE_S3_PREFIX`.

No provider name appears in the domain or storage implementation. AWS S3, DigitalOcean Spaces, Cloudflare R2, and other compatible services differ only in endpoint, region, credentials, and addressing provided by their standard S3 endpoint.

When durable storage is required, `local` is rejected and incomplete S3 configuration stops startup. S3 errors never create a local fallback copy. Documents, invoice artifacts, OCR output, knowledge uploads, whiteboard files, and entity attachments use the shared storage abstraction.

The watched local knowledge-folder integration is deliberately unavailable with S3. Normal knowledge listing no longer creates a local organization folder. OCR may use an operating-system temporary directory for transient processing only; it is not durable storage or a cache.

The current storage protocol has no delete operation. Object lifecycle/deletion policy remains a separate future decision.

## Staging preflight

```bash
python -m app.cli.staging_preflight
```

Preflight is read-only. It does not load `.env.local`, migrate, seed, create users, start HTTP, write to S3, or create storage directories.

It checks:

- exact Python runtime and required modules;
- explicit PostgreSQL and DSN;
- read-only database connectivity and schema marker;
- bootstrap mode `validate`;
- durable S3 storage and required configuration;
- HTTPS storage endpoint;
- `Europe/Warsaw` from `tzdata`;
- disabled seed and reset;
- scheduler runtime state;
- absence of SQLite and local-storage fallbacks.

The JSON report contains statuses only, never DSNs, access keys, secret keys, or endpoint credentials.

## Safe staging sequence

1. Provision a new, empty PostgreSQL target and keep its DSN only in the platform secret store.
2. Run `python -m app.cli.database_migrate --apply` to create the current schema. This is schema migration only.
3. Run `python -m app.cli.staging_preflight` with bootstrap `validate`, seed/reset disabled, durable storage configured, and scheduler runtime disabled.
4. Run `python migrate_sqlite_to_configured_db.py plan --source-sqlite <explicit-binary-copy.sqlite3> --output <plan.json>`.
5. Review the complete table classification, counts, canonical source hashes, relation checks, and storage-path findings. Any blocking issue stops the migration.
6. Run `python migrate_sqlite_to_configured_db.py apply --source-sqlite <explicit-binary-copy.sqlite3> --output <apply.json>` against the still-empty target.
7. Run `python migrate_sqlite_to_configured_db.py verify --source-sqlite <explicit-binary-copy.sqlite3> --output <verify.json>` and require every persistent table to pass.
8. Confirm that every declared PostgreSQL sequence was set above the migrated maximum ID; perform controlled post-migration inserts on the disposable staging target.
9. Start the backend with `INVOICE_DATABASE_BOOTSTRAP_MODE=validate`; it must not migrate, seed, reset, or create an administrator.
10. Run backend health, organization-isolation, frontend, storage, and scheduler-disabled smoke tests.
11. Do not connect production traffic, enable scheduled jobs, or promote staging without a separate reviewed decision.

The data migrator requires an empty persistent target and uses one logical target transaction. It never truncates or merges with an active database. If apply fails, discard and recreate only the explicitly disposable staging target, rerun schema migration, and start again. Full table decisions and the future-table checklist are in `docs/SQLITE_POSTGRESQL_MIGRATION_COVERAGE.md`.

## Environment contract

Required staging values:

```text
INVOICE_LOAD_LOCAL_ENV=0
INVOICE_DB_ENGINE=postgresql
INVOICE_DATABASE_URL=<platform secret>
INVOICE_DATABASE_BOOTSTRAP_MODE=validate
INVOICE_ENABLE_DEMO_SEED=0
CASI_ALLOW_LOCAL_SANDBOX_RESET=0
INVOICE_STORAGE_BACKEND=s3
INVOICE_REQUIRE_DURABLE_STORAGE=true
INVOICE_S3_REQUIRE_TLS=true
INVOICE_S3_ENDPOINT_URL=<HTTPS endpoint>
INVOICE_S3_REGION=<region>
INVOICE_S3_BUCKET=<staging bucket>
INVOICE_S3_ACCESS_KEY_ID=<platform secret>
INVOICE_S3_SECRET_ACCESS_KEY=<platform secret>
INVOICE_S3_PREFIX=casi/staging
INVOICE_SECURE_COOKIES=1
INTERNAL_NOTIFICATION_SCHEDULER_RUNTIME_ENABLED=false
```

Use `INVOICE_APP_RELEASE_ID` for an immutable release identifier. Keep Telegram, email autocheck, Slack, and other external delivery credentials unset until separately validated.

## Moving between platforms

Moving between DigitalOcean, Railway, or another PaaS changes mainly:

- environment-variable mapping;
- component build/run commands;
- scheduled-job configuration;
- PostgreSQL DSN binding;
- S3-compatible endpoint and credentials.

CASI domain logic, schema migrator, backend, frontend, storage interface, scheduler, and preflight remain shared.

## Remaining staging-only verification

Before real staging activation, run the migrator and preflight against an empty disposable PostgreSQL and validate the selected S3 provider with a private test bucket. These checks require real staging credentials and are intentionally not performed locally.
