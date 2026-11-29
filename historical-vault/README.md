# LPPE Historical Vault

This is an additive feature for the existing LPPE Pages site and Worker. It does not replace the current optimizer, existing KV bindings, or public API routes.

## Current branch scope

- `historical-vault.html` is the responsive vault page, linked from the existing dashboard.
- `worker/historical-vault.js` implements authenticated inventory, dataset listing, import history, research summaries, projection accuracy, and CSV import routes.
- `historical-vault/migrations/0001_historical_vault.sql` defines the D1 tables and indexes.
- `historical-vault/build_vault.py` validates and imports FanDuel/DraftKings leaderboard, salary, and projection CSVs into a local SQLite vault. It uses the same schema and FanDuel-only owner rule. The original CSV remains at its caller-owned path.
- `worker/historical-vault.test.mjs` and `historical-vault/tests/test_build_vault.py` cover parser, identity, duplicate, and SQLite integrity rules.

## Required Cloudflare setup

The current repository has a Worker KV namespace only. It has no Historical Vault D1 database, R2 bucket, or vault token configured. Do not point preview bindings at production resources.

1. Create a **development** D1 database and private R2 bucket in the LPPE Cloudflare account.
2. Add Worker bindings named `HISTORICAL_DB` and `HISTORICAL_FILES` to the development Worker. Add the corresponding production bindings only after review and explicit approval.
3. Apply `migrations/0001_historical_vault.sql` to the development D1 database.
4. Add `HISTORICAL_VAULT_TOKEN` as a Cloudflare Worker secret. Never put its value in this repository or the browser page. Configure a separate token for preview.
5. Set `HISTORICAL_VAULT_ORIGIN` to the exact development Pages preview origin so browser requests pass CORS. Keep `https://lppe.pages.dev` as the production origin.
6. Deploy the development Worker and Pages preview, then verify auth, file privacy, duplicate handling, migration integrity, and imports. Production deployment requires a separate approval.

All `/api/historical/*` routes require the bearer token and return no-store responses. Raw CSV objects use content hashes as private R2 keys. A browser keeps the token in tab-scoped session storage and sends it only to the LPPE API. Retire or rotate the token if access changes.

## Import contract

CSV imports explicitly select platform, sport (`NBA`, `NFL`, `CFB`, `MLB`) and type (`leaderboard`, `salary`, `projection`). The importer validates required columns and reports failures in import history. SHA-256 duplicates return the existing dataset without a second R2 object. Source leaderboard files are not copied into Git.

For projection accuracy, provide the same stable `slate_key` for a projection file and its matching settled leaderboard. Player IDs must match. Projection rows need zone-qualified `captured_at` and `lock_at` values, and capture must precede lock. The research query uses only the earliest pre-lock projection per player and one settled player result per slate key. Its MAE is retrospective accuracy, not proof of future contest performance. Missing or post-lock projection timestamps are excluded.

`stayonthesidelinez` is recognized only on FanDuel. DraftKings entries never receive an owner association, even when their entry name happens to match.

## Local SQLite importer

```sh
python3 historical-vault/build_vault.py contest.csv \
  --database LPPE_Historical_Vault.sqlite \
  --platform fanduel --sport NBA --kind leaderboard \
  --owner-username stayonthesidelinez --slate-key NBA-2026-11-29-main
```

Local SQLite is useful for validation and portable analysis; it is not the permanent production vault. Permanent storage requires the private D1 and R2 bindings above.

## Recovered file inventory

The accessible account files contain two FanDuel leaderboard exports: one NBA and one CFB. Neither includes pregame projections. No DraftKings, standalone salary, or standalone projection CSV was available in the accessible files during this implementation. No `LPPE_Historical_Vault.sqlite` or prior `build_vault.py` was present in the repository tree/history or the accessible file inventory. Importer behavior for salary, projections, and DraftKings is covered with synthetic fixtures; those formats still need real example files for source-specific validation.
