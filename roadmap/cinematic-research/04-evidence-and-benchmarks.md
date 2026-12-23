# 04 — Evidence, benchmarks and acceptance

External results are dated, task-specific and mostly author-reported. They are not measurements of Zoawu or interchangeable AAA ratings. Keep immutable benchmark metadata: model/tool version, dataset split, seed, hardware, latency, cost, input/output hashes, prompts and evaluation code. Never use the test split to tune the system.

## Published evidence to reproduce or adapt

| Source / date | Reported result | Relevance / limit |
|---|---|---|
| [FilmFlow, CinemaBench, Table 4–5](https://arxiv.org/html/2610.30753v1), 2026-10-22 preprint | 150 Blender scenes, 750 text tasks, 60 reference videos; 42 blinded participants. Text-directed camera pass rate 84.3% vs CinemaTraj 63.8%; first-choice rate 61.0% vs 21.2%. Reference-directed pass 82.1%; first-choice 63.2%. | Strong lead for executable 3D camera and critic loops. Not packaged gameplay or whole studio quality. Authors describe intended public release; confirm availability and asset licenses before reuse. |
| [Mind-of-Director, Table I–II](https://arxiv.org/html/2603.14790v1), 2026-03-16 preprint | About 25 minutes per idea for previs. Expert overall screenplay preference 80.8% agent vs 19.2% solo; scene collisions 0.83% vs 2.27% StageDesigner*, walkability 94.32% vs 72.65%. | Supports structured collaboration and spatial grounding, not evidence that more agents always help. Compare same model, token budget and human edits. |
| [NVIDIA Kimodo benchmark, updated 2026-10-15](https://research.nvidia.com/labs/sil/projects/kimodo/docs/benchmark/results.html) | Corrected SOMA-RP-v1.2, content overview: R@3 79.83, FID 0.037, skate 3.331, contact 0.982; ground truth skate 1.849, contact 1.000. Text-conditioned content end-effector position error 3.216 cm. | Generated motion still needs contact correction. RP-v1.1 had test leakage; do not use it for fair comparison. Follow the exact split, representation and precision; root metrics across representations are not comparable. |
| [CamPilot / CamEval](https://arxiv.org/abs/2609.10943), 2026-09 | Paper reports improved camera planning against evaluated text-to-movie baselines; trained using 14K films. No numerical claim here without inspecting the full protocol. | Research lead for camera language, not proof of asset-editable native 3D performance. Dataset rights separate. |
| [EditIQ](https://arxiv.org/html/2502.02172v1), 2025 | Comparative evaluation with 20 participants, BBC Old School and 11 theatre videos. | Useful editorial baseline. Static wide-angle footage, not interactive game state. |
| [VBench-2.0](https://github.com/Vchitect/VBench/blob/master/VBench-2.0/README.md), 2025 onward | Five equally weighted dimensions: creativity, common sense, control, human fidelity, physics. | Use for optional generated video comparisons; report exact version and leaderboard snapshot. Not a native game benchmark or proof of human-quality cinematics. |
| [Ubisoft GDC: Motion Matching](https://www.gdcvault.com/play/1023280/Motion-Matching-and-The-Road), [Naughty Dog GDC 2021](https://www.naughtydog.com/blog/naughty_dog_at_gdc_2021) | Production accounts of pose/trajectory database search and animator-led iteration, not public universal numerical scores. | Compare responsive gameplay and grounded movement rather than a single isolated clip. |
| [Zoawu 07](../07-cinematic-studio.md), 2026-12-22 | Repository reports eight-prop production 32 s vs ~92 s serial; changed-line partial rebuild 142 s vs 184 s full. | Existing author-reported local evidence, not rerun here. Use [T2 evidence](../../docs/evidence/phase-1-t2-evidence.json) as baseline and remeasure. |

## Proposed Zoawu evaluation suite (not executed)

Build small original/licensed scenes rather than copying reference games. Use fixed cameras/actors/seed/assets, same engine and target hardware for fair comparisons. Baselines: current camera solver; native Cinemachine/Sequencer rules; adaptive deterministic solver; solver + director; solver + independent render critic. Compare cost/time and failures as well as beauty.

| Fixture | Required proof |
|---|---|
| Two-character dialogue (30–60 s, two languages) | Framing/reactions, eyelines, face and body continuity, lip timing, subtitle readability, mix; script changes trigger only relevant steps |
| Narrow corridor / occluders / moving actor | Collision-free camera, purposeful tracking, no accidental occlusion, stable focus, safe fallback when path infeasible |
| Action to player control | Same world before/after watch/skip/reload, movement and camera blend, no unexpected control loss, no duplicate events |
| Open scene / weather / time variation | Matched environment, hair/cloth/VFX/sound forces, correct lighting and exposure; target frame-time budget |
| Asset/cast swap and unseen brief | Different valid blocking/shot plan, retargeted movement, no invented assets, bounded fallback, no stale references |
| Cross-genre scenes (drama, horror, action, racing, puzzle) | Genre-appropriate clarity, timing and comfort; blind comparison with baseline; no one-template-for-all output |
| Resource failure / low VRAM / offline | Honest degraded mode, bounded retries, no leaked data, no unapproved spend, crash recovery and native project remains editable |

## Scorecard

Retain all applicable [07 scorecard](../07-cinematic-studio.md) gates: p95 frame time, transition continuity, skin/hair/feet, lip sync, subtitles, sound, story-state equivalence and independent human review. Add camera collision count (zero), unintended occlusion duration, visibility of required subjects, screen-space framing error, jerk, focus/exposure temporal variance, contact and penetration errors, branch coverage, asset identity and version validity, P50/P95 latency, peak VRAM, cost per accepted minute and repair count. Calibrate numeric soft limits from the approved scene/genre and hardware; do not reward intentionally dark or obstructed shots as failures merely because of a generic metric. Set hard constraints and explicit exceptions before running.

Record blind human preference vs native baseline and an approved human-directed reference: use at least the ten reviewers already required by 07, randomized anonymized A/Bs, individual sub-scores and disagreement/uncertainty, repeat with experienced reviewers for stronger claims. Evaluate narrative comprehension, emotional intent, framing, continuity, acting, audio, visual craft, gameplay control and accessibility. AI judges are diagnostic aids. Require a representative suite plus packaged-build proof before any company-level/AAA claim, not one successful cherry-picked shot.
