# Operations, observability and maintenance

## Developer experience

Windows setup guide with pinned prerequisites and versions, installer integrity, one-command tests using mock providers, optional real engine/GPU integration suite. Provide no-key CI smoke and explicit opt-in paid tests with budget caps. Local logs structured JSON with task IDs and redaction; export diagnostic bundle after user inspection. Support runbook for engine path, plugin mismatch, CUDA/driver, OOM, expired auth, failed import, corrupt cache and stuck job.

## Production reliability

Track job success by capability/provider/version, latency, cost per accepted output, retry count, failure code, import quality, build/packaging pass, queue depth, disk/VRAM pressure and payment reconciliation. Avoid collecting private prompts/assets in analytics. Set SLOs only after real baseline; example target API availability 99.5% for beta excluding third-party outages (not SLA). Alerts for provider outages, unusual spend, ledger mismatch, compromised adapter and security events. Feature flag/disable adapters, graceful degradation to local/approved alternatives.

Backups: PostgreSQL PITR if hosted, encrypted backup and restore drills, user-controlled local snapshots and optional offsite export. Define RPO/RTO and test. Update desktop signed with staged rollout and rollback. Version schemas, backward-compatible migrations, engine compatibility matrix. No forced upgrades that break native projects. Separate dev/staging/prod with isolated keys and billing accounts.

## Registry governance

Weekly review of provider docs/pricing/terms and deprecation, automated checks where permitted. A model sunset triggers warning and replacement benchmark; never silently change quality/rights. Community adapters require code review, capability manifest, least privileges, license/terms review, tests, fixtures and signed release. Maintain changelog, security advisory channel and responsible disclosure. Track unsupported modes explicitly.

## Incident procedure

Contain compromised adapter/node, revoke tokens, stop spend, preserve redacted evidence, notify impacted users where required, reconcile charges and restore from known-good state. Postmortem with root cause and corrective tests. Maintain user ability to operate local projects without hosted control plane. Build artifact or data deletion follows documented retention and user requests; no claim of physical erasure beyond verified controls.
