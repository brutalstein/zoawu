# Characters, rigging, animation and motion capture

The chosen way to realistic people and its work order are in [08 Characters at the bar, directed live](../08-characters-and-live-direction.md).

| Tool/service | Candidate access | Integration/constraints |
|---|---|---|
| MetaHuman | Unreal ecosystem, engine terms | Realistic humans, facial rig/animation; https://www.metahuman.com/ |
| Blender Rigify | Local open | Rig creation and custom bones; https://docs.blender.org/manual/en/latest/addons/rigging/rigify/ |
| MakeHuman / MB-Lab | Local | Human base meshes; verify export and asset rights; https://www.makehumancommunity.org/ |
| Mixamo | Free account/manual candidate | Auto-rig and motion library, no assumed public API; https://www.mixamo.com/ |
| NVIDIA Kimodo | Downloadable research/model candidate | Text/pose-to-motion, code vs checkpoint terms; https://github.com/nv-tlabs/kimodo |
| DeepMotion Animate 3D | F/P candidate | Video motion capture; https://www.deepmotion.com/ |
| Move AI | P candidate | Markerless mocap; https://www.move.ai/ |
| Rokoko | F/P desktop/services | Mocap and retargeting; https://www.rokoko.com/ |
| RADiCAL / Plask / Kinetix | F/P candidates | Video/AI motion; verify API and export terms |
| Cascadeur | F/P desktop | Physics-assisted keyframes; check commercial tier; https://cascadeur.com/ |
| ActorCore / AccuRIG / Character Creator / iClone | F/P/M | Character/rig/motion; https://actorcore.reallusion.com/ |
| MediaPipe / OpenPose | Local | Pose tracking; OpenPose commercial rights separately; https://developers.google.com/mediapipe |
| Audio2Face | Local/hosted NVIDIA candidates | Facial animation, verify deployment terms; https://developer.nvidia.com/ |
| Rhubarb Lip Sync | Local | Basic lip cue generation; https://github.com/DanielSWolf/rhubarb-lip-sync |

## Character bible and identity continuity

Stable character ID, approved face/front/profile/back, hair/eye/skin/material references, outfit revisions, body scale, rig mapping, voice consent and license. Reuse exact mesh, rig and textures across gameplay, cinematics and promotional renders. Avoid re-generating identity from text for each shot. Keep alternate outfits bound to same skeleton; reference images hash-pinned. For real people, require likeness and voice permission.

## Rig pipeline

Normalize rest pose, root orientation, bone names, joint rotations, hierarchy and units. Map canonical skeleton to target skeleton; preserve source and retarget profiles. Auto weights followed by deformation tests at shoulders, elbows, hips, knees, hands and face. Enforce target engine influence limits and skinning quality. Separate physics bodies/cloth/hair. Check root motion vs in-place locomotion, scale, blend trees, IK for feet and hands, foot sliding and ground contact. Facial blendshape mapping/viseme cues must match target rig.

## Motion workflow

Create motion list from gameplay and cinematic needs: idle, walk/run, turn, start/stop, interact, crouch, hit and scripted poses. Prefer licensed library animations; generate missing motion; retarget and trim; validate contact, loops, transition and collision. Build state machines/blend spaces, animation events and IK. In cinematics use timeline tracks and precise dialogue timestamps. Test transitions and skip/interrupt handling in runtime.

## Recipes

Local: Blender + Rigify + licensed motion set or approved local motion model + native animation tools. Realistic: MetaHuman + official retargeting + authorized motion capture or keyframe cleanup. Paid: character model API + licensed rig/retopo + Move/Rokoko/DeepMotion + face workflow. Trial/manual: test output rights and watermarks, no credential automation. Always use a known compatible skeleton fixture before provider rollout.
