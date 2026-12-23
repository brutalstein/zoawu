# ZAOWU (造物) — Master roadmap

**Imagine. Create. Play.**  
Research baseline: 2026-12-21. Status, 2026-12-23: the text below began as design and research. Parts now run; what is proved is in the [backlog](engineering/backlog.md) status lines, [07](07-cinematic-studio.md) and the [cinematic inventory](cinematic-research/06-inventory.md).

ZAOWU is a local-first, open-source, provider-independent AI game-production operating system, with an optional managed commercial web studio. It coordinates a virtual game company to turn a brief into editable, playable, tested, cinematic 3D games. Users own their native engine project and can work without ZAOWU.

## Read in order

| Module | Purpose |
|---|---|
| [01 Product and competition](01-product.md) | Vision, users, positioning, competitive landscape, realistic scope |
| [02 Architecture](02-architecture.md) | Local agent, web control plane, monorepo, data contracts, protocols |
| [03 Virtual studio](03-studio-orchestration.md) | Departments, task DAG, memory, quality gates, human approval |
| [04 Provider framework](04-provider-framework.md) | Adapters, auth, subscriptions, model selection, fallback, cost |
| [05 Implementation](05-implementation.md) | Milestones, backlog, dependencies, tests, release gates |
| [07 A studio that works like a studio](07-cinematic-studio.md) | Parallel departments, film-like cinematics that become play, quality scorecard, work order S01 to S10 |
| [08 Characters at the bar, directed live](08-characters-and-live-direction.md) | New characters measured against GTA VI, crossing checks, a camera with a reason, live Studio, work order S05a to S06c and L01 to L04 |
| [Adaptive cinematic studio research](cinematic-research/README.md) | Dynamic human-studio organization, camera/acting algorithms, current tools, benchmarks and integration gates |
| [Production](production/README.md) | Engines, 3D/PBR, image, characters, animation, worlds, cinematics, audio |
| [Platform](platform/README.md) | Local compute, security, UX, web, credits, legal and release |
| [Reference](reference/README.md) | Cross-provider recipes, cost models, registry inventory and research sources |

## Product principles

- Native source projects, not locked-in binary scenes or generated videos pretending to be games.
- Local-first execution; remote GPU and SaaS are optional, never silently required.
- Free/open, free-tier/trial, paid API, BYOK, user-operated official agents and managed credits are distinct access modes.
- Production quality and verification over the number of models integrated.
- Deterministic tooling around probabilistic generation. Every build and asset can be traced, inspected, edited, and reverted.
- Provider discovery is not an entitlement to use the provider. No credential scraping, unofficial subscription gateways, prohibited reselling, or automated circumvention of limits.
- Do not claim AAA-quality autonomy until representative benchmarks demonstrate it.

## How to read the research

**Verified** means a primary documentation page was inspected in the research baseline. It does not mean a live integration test passed. **Candidate** means a product/model is a lead to investigate, not a promise of access, pricing or commercial rights. Prices and free/trial entitlements change by date, region and account. The registry must preserve source URL, checked date, access restrictions and explicit unknowns. Never hardcode promotional quotas in production. No service keys, purchases or actual game generation were used to validate this planning repository.

## Türkçe özet

ZAOWU; Unreal Engine, Blender, Unity, Godot, yerel AI modelleri ve ticari servisleri tek üretim akışında birleştiren, gerçek oyun projesi teslim eden sanal oyun stüdyosudur. Açık kaynak çekirdek kullanıcının bilgisayarında çalışır; ücretli web sürümü isteğe bağlı kredi, ekip çalışması ve yönetilen servisler sunar. İlk hedef Unreal + Blender ile çalışan 10–15 dakikalık sinematik bir vertical slice; yüzlerce sağlayıcı ve tüm motorlar daha sonraki aşamalardır. Bu klasördeki belgeler uygulama kodu değil, geliştirilebilir bir araştırma ve teknik tasarım planıdır.


## Expanded engineering baseline (2026-12-21)

Start with [06 — gap audit](06-gap-audit.md), then [Reuse-first research](reuse/README.md), [Development tooling](tooling/README.md), and [Engineering specification](engineering/README.md). These additions incorporate the full original roadmap review and explicitly prioritize existing code and official APIs over greenfield development. Follow the binding Phase -1 decision gate in [reuse/decision-matrix.md](reuse/decision-matrix.md) before selecting the product foundation. The [agent handoff](tooling/agent-handoff.md) is ready to use in a local Claude Code session. The [issue-level backlog](engineering/backlog.md) is the implementation order. Unverified tests, licenses, commercial access and external approvals remain open.
