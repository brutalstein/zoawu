# Contracts, state and transaction design

Reference technology choices are provisional until Phase -1. Implement shared JSON Schema contracts first; choose implementation language from accepted base. Examples are synthetic, not live endpoints. Use stable IDs, UTC timestamps, explicit units, revision numbers and schema_version.

## Project and asset contracts

```json
{
  "schema_version": 1,
  "project_id": "proj_demo",
  "revision": 1,
  "engine": {"id": "unreal", "version": "probe-required"},
  "target": {"platform": "windows-x64", "resolution": [1920,1080], "fps_goal": 60},
  "root_handle": "local-root-token",
  "privacy": "local-only",
  "budget": {"currency": "USD", "max_micros": 0},
  "gdd_revision": 1,
  "style_revision": 1
}
```

Root handle resolves locally; never expose real path to web without permission. Asset revision fields: asset_id, rev, semantic_role, source_hash, processed_hash, source_uri_or_provider_job, exact source/model/adapter versions, source format, units, handedness, axes, local relative path, native reference, dependencies, provenance, license state, permission scope, quality metrics, validation report. Example fixture door: glb, meters, Y-up from glTF; convert via documented engine importer to native centimeters/Z-up; verify dimensions, pivot, material slots, collision, reference. Do not double-convert coordinates. Store source and processed asset hashes separately; revisions immutable; user-approved current revision pointer.

## Task schema

```json
{
  "schema_version": 1,
  "task_id": "task_import_door",
  "project_id": "proj_demo",
  "expected_project_revision": 1,
  "capability": "engine.import_asset",
  "depends_on": ["task_prepare_door"],
  "inputs": [{"asset_id":"door_a","revision":1}],
  "output_contract": "engine-import-report.v1",
  "policy": {"cloud_allowed":false,"max_cost_micros":0,"max_attempts":2},
  "idempotency_key": "demo-import-door-r1",
  "state": "READY"
}
```

Action: validated capability + typed arguments, project and expected revision, caller, permission scope, expiry, idempotency, optional quote/approval ID. Result: success/failure code, changed assets, outputs with hashes, diagnostics/log references, cost/usage, elapsed time, evidence and resulting revision. No raw prompt-to-shell. Use schema validation for every external response; untrusted fields never instructions. All actions idempotent where possible, otherwise reconcile before retry.

## Task states and locking

CREATED -> PLANNED -> APPROVAL_REQUIRED or READY -> RUNNING -> VALIDATING -> SUCCEEDED or FAILED. READY/RUNNING can PAUSE/CANCEL; canceled/failed task cleanup and reconciliation explicit. RUNNING has leased worker, heartbeat, attempt, deadline; lease expiry goes RECOVERING, not blindly READY. Remote submission state UNKNOWN requires lookup using provider job or idempotency before retry. Mutations compare-and-swap project revision; single editor write lock per project, separate read-only queries. GPU locks per device and memory budget. Immutable job events append-only; current state materialized transactionally. DAG cycles rejected; stale dependent outputs invalidated by changed input revisions, not all assets. Rollback restores checkpoint and reports external non-reversible cost.

## Local API sketch

Use loopback only or OS IPC, authenticated local client. Endpoint naming illustrative:
- POST /v1/projects/create or /adopt; GET /v1/projects/{id}; GET /v1/doctor
- POST /v1/projects/{id}/plans; POST /v1/plans/{id}/approve
- POST /v1/tasks; GET /v1/tasks/{id}; POST /v1/tasks/{id}/cancel|resume|retry
- GET /v1/events?after=cursor; stream typed events; resume cursor after disconnect
- GET /v1/providers/capabilities; POST /v1/quotes; POST /v1/approvals
- GET /v1/assets/{id}/revisions; POST /v1/projects/{id}/export
- GET /v1/builds/{id}/report

No public engine control endpoint. Web control plane separate: pair challenge/device public key, approve scope locally, signed typed jobs, acknowledge status, revoke. Each request checks project/tenant/node scope, expiry, nonce, expected revision and budget. Event content minimal, no secrets or project raw data without opt-in. Server stores secret handles for BYOK only if separately agreed; default local OS vault.

## Billing and entitlements

Use fixed point integer micros (1 USD = 1,000,000 micros) with checked arithmetic and currency identifier. Local/no-charge tasks reserve 0. BYOK usage estimate separate, not platform balance. Managed quote includes SKU/version, provider rate, quantity/max retries, currency, expiry and maximum total. Atomic reserve: available -> reserved; on settlement debit actual, release excess; compensating ledger for refund. Idempotent external IDs and verified signed webhook. Unknown charge state retains reserve pending reconcile rather than free retry. Separate account entitlement (mode, scopes, expiry, region, rights status) from API key; never proxy consumer login tokens. Production rights gate deny by default.

## Storage and migrations

SQLite WAL local store; migrations versioned and backup before destructive change. Content addressed cache and safe relative project paths with canonical validation. Large binary assets Git LFS or approved alternate, not DB blobs. Project export contains manifests and native content, no keys. Import verifies checksum, format, archive traversal and source/engine compatibility. Hosted PostgreSQL and object storage only when selected; tenant constraints and backup/restore tests. Use standard libraries, no custom crypto. ADRs track contracts, backward compatibility, errors and version negotiation.

## Evidence contract

Each accepted operation yields fixture/input hashes, engine/provider/model version, action revision, output hashes, policy decision, cost, test IDs and pass/fail, redacted logs/screenshots and timestamp. Missing evidence means unverified. AI judge optional quality signal, deterministic validator and human review for release.
