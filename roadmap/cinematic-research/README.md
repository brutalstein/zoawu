# Adaptive cinematic studio — research notes

Research snapshot: 2026-12-23. Notes 01–05 are **proposal / research**, not a claim of implemented features or AAA parity. What is built is listed in [06](06-inventory.md). Companion to [07 — Cinematic studio](../07-cinematic-studio.md), [08 — Characters and live direction](../08-characters-and-live-direction.md), [03 — Orchestration](../03-studio-orchestration.md) and [Production cinematics](../production/cinematics.md).

Goal: a studio that understands what a game is trying to make the player feel, and directs the actual editable game world accordingly. A different genre, cast, location, asset inventory, platform, budget or player choice must lead to a different valid production plan. Avoid the same camera choreography, lighting preset or acting performance in every project. The product remains a native, playable game, not a montage of generated clips.

| Note | Scope |
|---|---|
| [01 Studio operating model](01-studio-operating-model.md) | Human studio hierarchy, responsibilities, creative authority, dynamic staffing, shared production state |
| [02 Adaptive direction](02-adaptive-direction.md) | Genre and asset-aware cinematographic grammar, planning/optimization, gameplay continuity, live iteration |
| [03 Production stack](03-production-stack.md) | Engine, characters, motion, lighting, physics, sound, VFX, open and paid candidates |
| [04 Evidence and benchmarks](04-evidence-and-benchmarks.md) | Published studio techniques, research results and reproducible Zoawu evaluation |
| [05 Integration gates](05-integration-gates.md) | Reuse-first spikes, milestones, dependencies, proof, acceptance and next steps |
| [06 Inventory](06-inventory.md) | CR01: state of every capability the gates ask for, with file and proof |

## Non-negotiables

- Extend existing architecture: [ADR-0001](../../docs/adr/ADR-0001-foundation-and-architecture.md), [ADR-0002](../../docs/adr/ADR-0002-primary-live-engine-unity6-and-blender5.md), [ADR-0003](../../docs/adr/ADR-0003-production-bible.md), [engineering backlog](../engineering/backlog.md). Unity 6 + Blender remains the verified baseline; Unreal 5.9 is an updated candidate to measure, not an automatic replacement.
- Reuse native engine tools and existing licensed components before building a custom solver. Keep Zoawu-owned contracts, durable DAG, revision invalidation, security and cost policy.
- Local/no-key baseline must remain functional. Premium features are opt-in and gated by rights, entitlement, hardware and integer-micros budget. No automatic cloud uploads or purchases.
- Separate documented capability, published research result, candidate, proposed target and locally measured proof. No paid API was invoked and no external model was benchmarked in preparing these notes. Source versions and terms must be pinned and rechecked before integration.
- The shared Gemini conversation was not retrievable during this research; these notes use the owner's stated objective and the existing repository, not purported quotations from that conversation.
