# 04 — Provider framework, entitlements and dynamic routing

## Distinguish access modes

| Mode | Who pays / where | Integration policy |
|---|---|---|
| LOCAL | User hardware and electricity | Download only approved model versions and dependencies; cache and offline mode |
| FREE_LIBRARY | Open/CC0 asset sources | API service terms can differ from asset license |
| FREE_TIER / TRIAL | Provider limited quota | A free website plan is not a free API key; region, expiration, exports and commercial rights vary |
| BYOK | User owns API account, direct billing | Secret in local OS vault; provider-specific scopes; never send to ZAOWU cloud by default |
| BYOA | User runs authorized official agent locally | Connect via supported MCP/CLI/plugin; user logs into original app; do not intercept subscription tokens or sell plan capacity |
| SUBSCRIPTION_CONNECTOR | Only an officially supported user-authorized integration | Verify specific account tier and delegated scopes; not a generic subscription-to-API bridge |
| MANAGED_CREDITS | ZAOWU commercial API contract | Central gateway, metering, settlement; verify onward service and resale rights |
| MANUAL_IMPORT | User uses service independently | Import licensed output with source/receipt; no automation claims |
| ENTERPRISE / SELF_HOSTED | Custom deployment | Explicit contract, data location, SLA, commercial and model terms |

A provider can support several modes but each must have separate entitlement, auth, billing source and commercial permissions. Default deny for uncertain rights. No browser-cookie capture, reverse-engineered private endpoints, shared accounts, quota circumvention, scraping gated services or unauthorized reseller claims.

## Registry contract

```yaml
id: example.image_to_3d
provider: example
manifest_version: 1
adapter_version: 0.1.0
status: candidate # candidate | documented | sandbox_pass | production_pass | deprecated | blocked
capabilities: [image_to_mesh, pbr_texture]
access_modes: [BYOK]
auth:
  type: api_key
  secret_ref: local_vault_only
model:
  id: pinned_provider_model
  version: unknown_until_verified
  sunset_at: null
formats:
  inputs: [png, jpeg]
  outputs: [glb]
limits:
  concurrency: null
  regions: []
  max_input_bytes: null
hardware: {device: remote, vram_gb: null}
price:
  currency: USD
  unit: generation
  amount: null
  source_url: https://example.invalid
  checked_at: null
free_entitlement: {status: unknown, expiry: null}
rights:
  code_license: null
  weight_license: null
  output_license: null
  commercial_use: unknown
  attribution: unknown
  allowed_regions: []
  managed_resale: unknown
data_policy: {retention: unknown, training_opt_out: unknown}
health: {last_test: null, result: untested}
```

The example is synthetic, not a real integration. Build JSON Schema and validate on load. Model pricing may depend on tokens, pixels, seconds, meshes, credit conversion, steps, region, resolution, batch, add-ons and reserved capacity. Store pricing version with each quote. Use integer minor units or fixed-point decimals. Record actual provider job IDs and metered quantities.

## Adapter lifecycle and API

probe -> list capabilities/models -> validate inputs -> quote -> reserve -> submit(idempotency) -> status/webhook -> download with checksum -> normalize -> validate -> reconcile usage -> release unused reserve. cancel and health methods optional but capability declared. Webhooks verify signature, replay timestamp, event uniqueness. Poll with capped exponential backoff and jitter; reconcile unknown responses before new submission. Handle expired signed download URLs by refreshing through official API. Redact provider error payloads of keys and private URLs. Classify errors: auth/permission, quota, rate limit, unsupported input, transient, timeout/unknown result, unsafe/rights, invalid output, permanent.

## Routing algorithm

Hard filters: capability and output format, access entitlement, explicit cloud consent, commercial output rights, region, provider contract, target engine, GPU compatibility, max price and data residency. Then rank eligible candidates by benchmark acceptance, p95 latency, expected total cost per accepted output, user preference, and availability. Use small canary jobs for uncertain providers; do not claim quality ranking without benchmarks. Local-first if user chose that, premium-first if user explicitly chose that. Fallback only within approved budget/rights/quality constraints. Pause for approval if no eligible option. Never silently switch from BYOK to paid managed credits.

## Official-agent and subscription notes (checked 2026-12-21)

- Codex local clients support ChatGPT login and API key modes; programmatic/CI workflows should use API-key authentication. User-operated official tooling is not permission to resell ChatGPT capacity. https://learn.chatgpt.com/docs/auth ; https://chatgpt.com/codex/pricing/
- Claude Code native account login is distinct from third-party API access. Anthropic prohibits third-party apps from offering Claude.ai sign-in or proxying user subscription credentials; unmodified official binary may be used in permitted configurations, subject to its terms. Use customer API key or approved cloud provider for product SDK integrations. https://code.claude.com/docs/en/legal-and-compliance ; https://code.claude.com/docs/en/setup
- Higgsfield web credits and API prepaid USD are separate. Do not assume a web subscription can fund API tasks. Verify any official user-operated MCP entitlement separately. https://higgsfield.ai/creator-hub/help-center/integrations/what-is-the-higgsfield-api
- Meshy free plan provides limited web/playground access; API key creation needs Pro or higher. Paid monthly credits can fund API requests according to current docs. https://docs.meshy.ai/en/api/developer-platform ; https://docs.meshy.ai/en/api/pricing
- Unity documents a free CLI/MCP mode and officially supported third-party agent plugins. The engine license and optional AI credits are separate. https://unity.com/features/ai
- Gemini CLI, OpenCode, GitHub Copilot, Cursor, Grok and others: use official interfaces, inspect exact terms before shipping. Do not treat account credentials as a universal API.

## Maintenance

Registry PR must include primary source, date, access mode, license classification, data policy, minimal contract test and fixture or sandbox evidence. Automated daily/weekly metadata refresh where permitted; diff changed terms and prices, block unsupported/deprecated versions, never auto-accept legal changes. Release adapters independently; signed allowlisted packages with permission manifests. Add adapters by demonstrated demand: 5–10 robust first, then expand systematically; 100–350 catalog entries are aspirational, not a target that overrides quality.
