# Security, privacy, licensing and governance

## Threat model

Assets: user source projects, private references, API keys, pairing credentials, paid balance, provider outputs, build artifacts, release credentials. Adversaries: malicious provider/adapter, compromised website or update, prompt-injected asset metadata, malicious archive/script, cross-tenant actor, replayed job, user error. Trust boundaries: browser <-> control plane <-> paired daemon <-> worker/plugin <-> provider and engine. No cloud shell access to user machine.

## Controls

- Local project root allowlist; canonical path resolution, symlink/junction and archive traversal checks, deny external writes and secrets directory. Typed actions instead of arbitrary shell; subprocess allowlist, timeouts and restricted environment.
- OS keychain/DPAPI/credential vault; never log API keys, OAuth tokens, presigned URLs or Steam credentials. User performs sign-in on official provider. Rotate/revoke via documented mechanisms.
- Outbound TLS pairing, short-lived scoped tokens, device binding, nonce/idempotency, expiring approvals, replay defense; device revoke and emergency stop.
- Workers isolated with least privilege, CPU/RAM/disk/VRAM quotas; quarantine untrusted assets, detect archive bombs, invalid parsers, unsafe scripts/macros, disallow auto-execution of downloaded code.
- Provider and webhook egress allowlist/SSRF defense, rate limits, DNS/private IP checks, signature validation, retry caps. Treat fetched text and metadata as data, not executable instructions.
- Signed updates and adapter manifests, pinned dependencies, SBOM, CI secret/dependency/license scanning, vulnerability disclosure, rollback and incident response.
- User confirmation for delete/overwrite outside explicit task, paid spend beyond limits, new cloud upload, plugin install, remote execution and external publishing. Log policy decision and user approval; never fake success.
- Tenant isolation in every query and object prefix; row-level policies where suitable; independent tests. Encrypt transport and managed data, minimal retention, delete/export and backup recovery.

## Rights inventory

Record for every asset/model: source URL, exact ID and version/hash, acquisition date, license text/link/version, commercial use, attribution, derivatives, share-alike, redistribution, territory, account entitlement, rights proof/consent, model output terms and review status. Distinguish code, checkpoint, training-data claims, service terms, output and marketplace license. Unknown or incompatible rights block release. Free does not mean public domain. Do not embed non-transferable asset libraries in installer or distribute raw marketplace content to other users. Respect model-specific regional limits.

Apache-2.0 proposed for original core, not external dependencies. Blender and ComfyUI licenses require careful distribution review; standalone process integration is a design preference, not a guarantee that all copyleft obligations disappear. Unreal source is not open-source in OSI sense; license controls redistribution and royalties. Godot MIT still requires copyright notices. Unity seat/eligibility, marketplace rights and engine terms distinct. Provide LICENSE/NOTICE and dependency SBOM when implementation starts; obtain qualified legal review before managed resale.

## Privacy and safety

Default local-only; per-task notice before sending private assets to external API, provider retention/training policies, region, redaction and minimal inputs. No undisclosed telemetry. User can inspect usage/diagnostics before share. Hosted service needs privacy policy, deletion/export, data processing agreements and local GDPR/KVKK compliance analysis as applicable. No claim of compliance without review. Voice/likeness require consent; avoid unlicensed IP and deceptive identity, respect provider content policies. Support content rating and safety review for published games. Live generative content separate risk class with runtime guardrails, report/moderation and player disclosure.

## Legal acceptance gates

For every integration: primary official terms reviewed, account mode approved, model/asset commercial rights checked, data and regions known, resale/onward service contract confirmed for managed credits. For every release: full rights inventory, notices, disclosure, user approval, security scan and QA. Changes in terms trigger re-review, not automatic acceptance. No legal or financial guarantees from this roadmap.
