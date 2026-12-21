# Publishing, Steamworks and distribution

## Native package first

Produce engine-native source, Windows build, version manifest, checksums, dependencies, settings, readme, attribution/license report, AI-content disclosure draft, QA evidence, store description draft, screenshots, trailer and localization. Keep source editable; never upload user source or credentials by default. Sign build where appropriate; antivirus/malware scan and clean-room smoke test. Target platform requirements and SDK licenses separate from AI generation.

## Steam workflow

1. User creates/uses Steamworks partner account, completes identity, banking, tax and agreement steps, pays per-app Steam Direct fee where applicable. Do not automate identity or attest on user's behalf.
2. Obtain app ID/depot IDs, authorized upload account and scoped access. Keep credentials local; use SteamCMD/SteamPipe official tooling, no password scraping. Confirm test branch and depot mappings.
3. Prepare store capsule/art dimensions from current official docs, screenshots and trailer, description, supported languages, system requirements, controller/accessibility info, content rating and price proposals.
4. Build and test packaged game, scan, collect licenses and AI provenance. Draft content survey including pre-generated/live-generated AI distinctions according to current Valve rules; user reviews accurate disclosure. Live generation needs separate risk/guardrail review.
5. User approves upload to designated staging/test branch. SteamPipe content builder scripts map build paths/depots, capture output and build ID, verify staging install. Never silently set live.
6. User handles review submissions and Valve review, required waiting/coming-soon requirements and final release authorization. Do not promise acceptance or instant publishing.
7. Post-release patches versioned, tested, staging first, changelog and rollback plan; public changes require explicit authorization.

Steam Direct fee commonly USD $100 per app, recoupment/eligibility/timing subject to official policy and taxes. Check current fee and timing before launch. Platform revenue share and tax are separate. Sources: https://partner.steamgames.com/doc/gettingstarted/appfee ; https://partner.steamgames.com/doc/sdk/uploading ; https://partner.steamgames.com/doc/gettingstarted/contentsurvey ; https://partner.steamgames.com/doc/store/releasing .

## Other distribution candidates

itch.io butler CLI: authorized user uploads and channels; https://itch.io/docs/butler/ . GitHub Releases: only user-owned open projects, asset licenses and size limits. Epic Games Store/GOG/Microsoft Store: platform-specific onboarding, agreements, SDK, content review and user approval. Android/iOS and consoles later, separate certification, signing, platform policies and developer access. No generic guarantee of automated publishing.

## Rights and release gate

All shipped assets traceable with compatible commercial rights, required notices, consent for likeness/voice, no unresolved high-risk security issue, tested build, accurate disclosures, user-approved store package and target account. Publishing service charges transparent and separate from platform fees; no guarantees of review or sales. Default to generate release pack locally without account access.
