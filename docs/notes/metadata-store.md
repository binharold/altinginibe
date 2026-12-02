# Persistent off-chain metadata store (Redis REST)

Closes the storage part of open item F2R-12: on the hosting platform (Netlify) the JSON file store is not persistent.

## What is stored

Exactly the existing `CircleMetadataRecord` (name, home time zone, local time, SHA-256 of
the invite code, extra code hashes, organizer, timestamps, replay guards, optional
`fromBlock`, display-name claims). No new fields, never money, balances or keys.

## Layout

- One Redis hash per circle, key `altinginibe:v1:circle:<normalizeFelt(vault), lowercase>`
  (e.g. `altinginibe:v1:circle:0xabc`). `v1` lets a future format live beside the old one.
- Fields: `version` (decimal counter, missing = `0`) and `data` (the record as JSON).
- Lookups are by exact key only. No `SCAN`/`KEYS`/listing (red line 4: invite-only).

## Atomic updates

`update(vault, mutate)` keeps the `JsonFileMetadataStore.update` contract (mutate sees the
current record or null; a null result record means "no write"; the result is returned), but
it must hold across serverless instances, so an in-process queue is not enough:

1. `HMGET key version data`.
2. Run `mutate` on a freshly parsed copy.
3. If it returns a record, `EVAL` a Lua compare-and-set: write `data` and `version + 1`
   only if the stored version still equals the one read. Lua scripts run atomically in Redis.
4. If the CAS lost, back off briefly and go to 1 (max 16 attempts, then a store error → 503).

Why optimistic CAS and not a lock: the REST API is stateless, so `WATCH/MULTI` is not
available, and a lock key would need expiry handling and could leave a circle blocked if a
function dies. CAS cannot deadlock and never loses a write. A lost race re-runs `mutate`; all
handler callbacks are pure functions of the record they receive, so a retry is safe (noted
in the code). Updates in one instance are still serialised in-process to avoid needless
conflicts. `put` (used for demo seeding) also bumps `version`, so it can never be silently
overwritten by an in-flight update.

## Transport

- Plain `fetch` POST of the command array to the REST URL with `Authorization: Bearer`;
  no npm dependency. `cache: "no-store"` and a 5 s timeout.
- Any non-2xx, `{ error }` reply, malformed JSON or network error throws
  `MetadataStoreError`. Its message holds only the command name and HTTP status: never the
  token, URL or response body, and no `cause` chain. API routes turn it into HTTP 503
  `metadata store unavailable` (`respond()` in `server.ts`).

## Selection (`storeConfig.ts`)

1. Complete `UPSTASH_REDIS_REST_URL` + `UPSTASH_REDIS_REST_TOKEN` → Redis.
2. Half a pair or an unsafe URL (not `https`, except `http://localhost`/`127.0.0.1`, or with
   credentials) → "unconfigured", everywhere. Safest: a typo must not silently fall back to a file.
3. Netlify (build-time marker) without a complete pair → "unconfigured": reads return null (the view
   endpoint answers 404 as for an unknown circle), writes return 503 `metadata store not configured`.
   This also overrides `METADATA_STORE=memory`, which would be just as ephemeral there.
4. Else `METADATA_STORE=memory` → memory; otherwise the JSON file store (local dev, devnet, tests).

Vercel support (with its `KV_REST_API_*` names) was removed on 2026-12-02; those names are not read.

Only the reason (variable names) is logged, never values. All variables are server-only.

## Tests

`app/src/lib/__tests__/redisMetadataStore.test.ts` uses a fake `fetch` that emulates the
used subset of the Upstash REST API (HMGET and the two scripts). No network calls.
