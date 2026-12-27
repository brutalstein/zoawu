# Security

Zoawu is in early development. Only the newest state of `main` gets fixes.

## Report a weakness

Do not open a public issue for it. Use **Report a vulnerability** under the *Security* tab of the repository. If the button is not there, open an issue that says only that you found a weakness, without details, and wait to be given a private way.

Say what an attacker could do, the steps that show it, and the version (`git rev-parse HEAD`). Leave out keys, tokens and private paths.

## What Zoawu promises

- The daemon listens on `127.0.0.1` only and asks for a token.
- Files are written only inside the folder of the project.
- Keys are kept in the encrypted store of Windows, never in the project or a log.
- A light game that a model wrote runs in a closed frame without network.
- Nothing changes by itself from a local tool to a paid one.
- Assets whose license is unknown or unsuitable are kept out of a release.

A way around one of these is a weakness. What the promises rest on is in [the architecture](docs/architecture.md) and [ADR-0001](docs/adr/ADR-0001-foundation-and-architecture.md).
