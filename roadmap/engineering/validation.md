# Validation strategy and measurable acceptance

## External benchmark and existing tests

[GameDevBench](https://github.com/waynchi/gamedevbench), [ICML 2026 paper](https://proceedings.mlr.press/v306/chi26a.html): 333 game-development tasks requiring visual/asset manipulation; useful benchmark inspiration. Inspect license, dataset, environment and task compatibility before running/reusing. Results are not ZAOWU scores. Compare to native engine Automation/Gauntlet, Unity Test Framework, Godot headless testing and Playwright for web. Build original fixture suite rather than copy commercial game assets. Upstream projects' own tests help validate dependency build but don't prove ZAOWU integration.

## Test tiers

| Tier | Where | Minimum evidence |
|---|---|---|
| T0 | Every commit, no secrets/GPU | format/lint/typecheck, schemas, pure logic, mocked adapters, license/SBOM scan, docs links |
| T1 | Local CI/Windows fixture | daemon/IPC, SQLite migrations/restart, permissions, Blender headless fixture (optional installed), mocked engine contract |
| T2 | Dedicated authorized engine machine | actual Unreal editor import/scene/compile/Sequencer, save/reopen, package, executable launch and deterministic replay |
| T3 | Authorized GPU/provider sandbox | one canary per supported model/version/access mode, actual VRAM/latency/cost, failure/cancel; strict spend caps and separate secrets |
| T4 | Web staging | Playwright E2E with mocked billing and paired local test node, tenant isolation, accessibility, outage/recovery |
| T5 | Release candidate | human playtest, rights report, clean packaged install, performance, rollback, explicit publish approval |

Skip with explicit reason when hardware/provider absent; not a passing result. No real external API calls in ordinary PR CI. No screenshots from competitor private accounts in repo.

## Acceptance cases

- A01 fresh clone no credentials: unit/mocks pass; app/daemon starts local; project path and offline mode work.
- A02 adopt existing test project: preserve user IDs, source and assets; backup; typed edit; save/reopen; rollback; no writes outside root.
- A03 fixture asset: intentionally wrong axes/scale, missing normal, corrupted glTF, excessive triangles, invalid license; correct accepted case and reject incompatible cases.
- A04 provider: mock local and remote, unsupported capability, expired auth, trial exhausted, 429, timeout after submission, duplicate webhook, corrupt download, canceled job. Confirm no duplicate charges and no unauthorized fallback.
- A05 worker: kill mid-job, lease recovery, restart, GPU OOM, disk full, user cancellation, offline disconnect, concurrent editor writes; verify safe state and rollback.
- A06 gameplay: complete Signal Below path, restart/checkpoint, camera skip, invalid input, collision, interaction order, audio/subtitles, packaged smoke.
- A07 cinematic: same character/rig/material IDs, correct camera cuts and dialogue timing, transition back to play, no missing assets, deterministic native render evidence.
- A08 security: traversal, symlink/junction, zip bomb, malicious asset metadata prompt injection, unsafe subprocess, untrusted plugin, leaked secret, SSRF, stale signed job; reject safely.
- A09 rights: free web plan not API, noncommercial weights, region restriction, PolyForm Shield component, unknown asset license; release/routing blocked.
- A10 hosted staging: duplicate checkout webhook, concurrent reserve, partial charge, canceled/failed job, revoke node, expired approval, cross-tenant access, offline local project remains editable.
- A11 export/uninstall: native project opens without app; license/notices/report included; uninstall only ZAOWU files; restore backup.
- A12 publication: generate release pack without credentials; simulated staging upload; require explicit account/app/depot confirmation and final user release; verify rollback.

## Quality metrics and thresholds

Measure first-pass acceptance, accepted asset cost, retry counts, human correction time, runtime p50/p95 frame time, GPU peak, memory, install/build duration and test pass ratio. Initial P0 goal one complete playable demo on real Windows machine with no blocker; proposed P1 target repeatable 10–15 minute slice on two hardware profiles, 100% critical scripted path and all shipped assets with rights evidence. Use target 16.7ms p95 for chosen 60fps profile only if hardware/scenario supports; otherwise declare lower goal and record results. Do not average away stalls. Art review rubric: geometry, silhouette, materials, deformation, identity continuity, lighting, narrative, pacing. Use blind review where possible; automated similarity only advisory. Define approved asset threshold per project; don't promise AAA.

## Reuse spike common benchmark

Same input fixture and brief for OhMyGame, Genex, lightweight Open Game Studio/control; actual source build, native supported engine, one mock/approved agent, one import, one scene edit, logs/preview, package if supported, restart/cancel, egress and license audit. Report unsupported Unreal as a limitation even if Godot works. Score only measured items using reuse/decision-matrix. Record time and dependencies needed. Select base or extraction; no blanket fork.

## Test report fields

run_id, date, commit, OS/GPU/driver/engine versions, exact commands, input hashes, provider/model IDs and access mode, budget, actual spend, pass/fail/skip with reason, log/report hashes, screenshots as authorized, manual reviewer and unresolved blockers. CI artifact retention and redaction. Do not claim paper completeness means testing passed.
