# Research competitors with Craft Anything and Playwright

The request named Craft Anything and Playwright Extension. Canonical identified project: https://github.com/storytold/craft-anything (MIT OR Apache-2.0); Playwright official extension guide https://playwright.dev/mcp/configuration/browser-extension . This revision does not run them on the user's Windows machine. They are development/research tools, not dependencies required by end users.

## Rules

Research public open-source repos and official product docs directly first. Clone only repositories whose license/authorization permits the intended use. For commercial apps study observable public behavior, help pages, authorized trial UI and our own test projects. Do not bypass paywalls, DRM, anti-cheat, logins, rate limits or terms; no private endpoint scraping, credential/session export, proprietary source extraction or copying brand/logo/text/assets. Use clean-room method for independently implementing general functional requirements, not pixel-perfect cloning or copying copyrighted expression. Clean-room mode is a tool policy, not OS isolation; use isolated test machine/profile, least privilege and no secrets.

## Craft Anything

Download from canonical releases, verify checksum/signature and pin version. Read its README and permissions; never execute downloaded arbitrary dependencies blindly. Use default clean-room mode for external commercial interfaces. Deep code inspection is allowed for code we own or specifically licensed/authorized to inspect; no proprietary binary analysis for ZAOWU. Capture observable workflow, screenshots (authorized), navigation, states, responsiveness, error cases and feature inventory. Generate a neutral spec and acceptance checklist. For open-source candidates, use Git source review, file-level license and tests as primary proof rather than visual clone. Evaluate Craft Anything evidence/approval modules only if reusable and necessary.

## Playwright roles

- For coding and automated tests use official Playwright test runner/CLI (https://playwright.dev/docs/intro ; https://github.com/microsoft/playwright-cli). Pin versions and use isolated browser fixtures.
- For exploratory agent research use Playwright MCP (https://playwright.dev/docs/getting-started-mcp). Default isolated profile; connect only to allowed public pages.
- Extension mode (Chrome/Edge) when user explicitly approves existing-session research and target access permits it. Install official extension via linked store from Playwright docs, configure MCP with --extension, select only research tabs. Prefer separate browser profile and test accounts. No bank/payment/admin/mail tabs, credentials or saved cookies exposed. No unsafe arbitrary browser code unless separately trusted and needed. Do not auto-click checkout/publish or mutate competitor accounts.
- Use Playwright for ZAOWU web E2E, mock gateway, local dev pages, accessibility and screenshots. It cannot validate native Unreal gameplay or GPU rendering: native engine tests and packaged smoke remain mandatory.

## Research protocol per target

1. Record source URL, date, version, license, scope and permission. Categorize open-source source reuse vs public product behavioral study.
2. Feature grid: onboarding, provider auth/modes, model catalog, projects, agent roles, engine install, asset import, preview, QA, approval/budget, credits, export/publish, offline behavior, errors. Mark observed, documented claim, unknown or unsupported; no guessing.
3. Capture public screenshots/notes only as allowed. Do not commit private session logs, screenshots containing user data, API keys, copyrighted marketing media or competitor assets into public ZAOWU repo.
4. For open-source candidates inspect package boundaries, dependency graph, licenses, scripts, tests and maintenance. Identify exact reusable paths and pin SHA. Run local smoke in disposable workspace after review. Report actual outputs/commands/exit codes.
5. Derive independent functional spec, accessibility and test assertions. Implement original UI and branding. Compare behavior and quality against requirements, not competitor pixels. Use current sources to update decision matrix and ADR.
6. Produce evidence record with claim, source, artifact/checksum, permissions, owner, test result, limitations, candidate disposition. Never mark a feature production-ready based on a screenshot.

## Target order

P0: OhMyGame, Genex, OpenGame, Open Game Studio, Everything Game Dev Code, Epic docs and allowed bridges. P1: WASD/Genie as standalone references, Ryuo, AI Game Developer (respect restrictions), Meshy, Higgsfield, Rosebud, provider docs. P2: marketplace, payment, Steam and related tooling only with authorized accounts/test environment. Research does not imply spending money or using real credentials.

Outputs: competitor-feature matrix, component-source register, build evidence, license exclusions, measured comparison and ADR. See decision-matrix.md. Do not claim a tool ran until it actually ran.
