# Production modules

Engine-native output is the product; generated images/videos are inputs or optional deliverables. All integrations start as candidates until terms and actual conformance are demonstrated.

- [Engines](engines.md)
- [3D generation and asset processing](3d-assets.md)
- [Image, materials and asset libraries](materials-and-images.md)
- [Characters, rigs and motion](characters-animation.md)
- [Worlds and levels](worlds-levels.md)
- [Cinematics](cinematics.md)
- [Audio and localization](audio.md)
- [Gameplay, QA and packaging](gameplay-qa.md)

Common interchange: GLB/glTF 2.0, FBX where supported, USD for appropriate pipelines, PNG/TIFF/EXR, WAV PCM and native assets. Validate actual exporter/importer compatibility and license before enabling any recipe. Preserve source assets and intermediate steps.


### Ready-made components

See [native engine bridges and gameplay templates](../reuse/engine-bridges.md), [product acceptance scenario](../engineering/product-spec.md) and [test tiers](../engineering/validation.md). Prefer approved native templates, official editor tools and existing DCC/geometry libraries; do not reimplement them unnecessarily.
