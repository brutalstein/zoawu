# 08 — Characters at the bar, directed live

Owner requirement, 2026-12-22. It extends S05 and S06 of [07](07-cinematic-studio.md) and adds the live Studio. Nothing here is built yet unless a line says so.

- Characters are far more realistic and obsessively detailed. They are compared directly with Grand Theft Auto VI, and at least that level is the target. **The characters made so far are replaced, not improved.**
- All of it is made in our own Studio. While a character is being made the user sees it, picks the spot to change, and changes it.
- Everything stays changeable, live: script, scenes, camera, light, characters, level of detail. The user never waits for the game to be built again to see a change.
- Nothing goes through anything else. A camera angle is never random: physics and meaning come first.
- The Studio looks as good as the Tripo and Higgsfield sites, with a design of its own.

The rule of 07 holds: nobody says a game reached the bar before the blind review passes. GTA VI is a reference for craft only; nothing is copied from it.

## What the reference does

Researched on 2026-12-22. "Reported" means press or analysis, not Rockstar.

| Area | What is known | Source |
|---|---|---|
| Hair | Strands for the main characters and, as reported, the wider population. It moves on its own and hangs differently when wet | [80 Level](https://80.lv/articles/behind-the-incredible-new-tech-and-systems-rockstar-built-to-make-gta-6-feel-alive/) |
| Skin | Light that scatters below the surface; sweat that depends on effort and reacts to light | same, and [reports of the Digital Foundry analysis](https://libertycity.net/news/gta-6/8997-digital-foundry-analyzes-gta-6s-second.html) |
| Condition | Food changes weight, exercise changes muscles, too little sleep shows in the face, rain wets the hair | 80 Level |
| Light | Ray-traced global illumination and reflections on every console; ray-traced shadows on PS5 Pro only | reports of the Digital Foundry console tests |
| Bodies and motion | Many body types share animations through retargeting; over 600,000 animations | [PC Gamer](https://www.pcgamer.com/uk/games/grand-theft-auto/gta-6-needed-a-dedicated-team-to-make-sure-all-its-different-body-types-could-share-animations-it-was-a-huge-team-effort/), [GamesRadar](https://www.gamesradar.com/uk/games/grand-theft-auto/gta-6s-hand-crafted-npcs-have-over-600-000-animations-compared-to-only-55-000-animations-in-gta-5/) |
| Cost | 30 frames a second on every console, 1440p before upscaling on PS5 | [Sixth Star, after Digital Foundry](https://sixthstar.net/guides/gta-6-graphics/) |

Rockstar has not published how it builds faces. Muscle simulation and similar claims are guesses and are not a requirement here.

What follows for us: one or two people in one place, in close-up, is where the level can be reached first. The number of animations and the crowd cannot be matched by a small team, and no plan pretends so.

## Why the current people fall short

Seen in the Emberwatch test scene (Unity HDRP, MakeHuman people, Blender hair): the faces hold up at medium distance by firelight. Close up they do not.

- One smooth base mesh with a painted texture: no pores that catch light, no wrinkles that come with an expression, no asymmetry.
- Hair and beard are opaque ribbons with a visible hairline; the hood and the knit are thick, uniform shells.
- Expressions are a few blend shapes. Skin does not slide, fold or change color.
- Motion comes from a general library, not from an actor who plays this scene.

More sliders on this base do not close the gap. The base has to come from scans of real people.

## Which base

| Candidate | What it gives | License, read on 2026-12-22 | Limits |
|---|---|---|---|
| **MetaHuman** (Unreal 5.8) | Scan-based heads and bodies, strand hair, animated wrinkle maps, a full face rig. Editable by [Python script](https://dev.epicgames.com/documentation/metahuman/metahuman-creator-python-scripting-in-unreal-engine), also without the editor window, so our Studio can drive it | [Epic](https://www.metahuman.com/en-US/license): usable in every engine, no royalty outside Unreal, free below 1 million USD of yearly revenue | Textures and the face rig are made by Epic's cloud and need an Epic account. Not open source, so it stays an adapter the user installs. The AI terms changed in 2026: read them again before a generator touches these files |
| **Open base**: [ICT-FaceKit](https://github.com/ICT-VGL/ICT-FaceKit) head, [MHR](https://github.com/facebookresearch/MHR) body | Head shapes from light stage scans; a body with 45 shape, 72 expression parameters, pose correctives and 7 levels of detail | MIT and Apache-2.0 | No finished skin, hair or clothes. Those have to be made or licensed |
| [FLAME 2023 Open](https://flame.is.tue.mpg.de/modellicense.html) | Head shape and expression | CC BY 4.0 for this version only; other versions and the texture data are non-commercial | Coarse; useful for fitting a photo |
| MakeHuman (today) | Quick people of every kind | CC0 output | Stays for drafts and for people far away |
| [TRELLIS.2](https://github.com/microsoft/TRELLIS.2) and other generators | Clothes and props from a picture | MIT. Hunyuan3D 2 is excluded: its license does not cover the EU, the UK and South Korea | Not for faces: no clean topology, no rig |

For the Unity path, Unity's [strand hair](https://github.com/Unity-Technologies/com.unity.demoteam.hair) and [digital human](https://github.com/Unity-Technologies/com.unity.demoteam.digital-human) packages (skin, eyes, tension that drives wrinkles and blood flow) are under the Unity Companion License: usable in Unity projects only, last changed in early 2025, to be tested on Unity 6. The character of the Enemies demo itself is not reused. For the face from a voice, NVIDIA's [Audio2Face-3D SDK](https://github.com/NVIDIA/Audio2Face-3D-SDK) is MIT and [LAM Audio2Expression](https://github.com/aigc3d/LAM_Audio2Expression) Apache-2.0; the licenses of the model weights are checked separately.

**Recommendation:** MetaHuman as the first base, measured in S05 against the open base in the same close-up. S05 also decides whether it is shown by Unity or Unreal. Our recipe format, the Studio and the scene data do not depend on that answer.

## How a person is made

Every layer is data with a revision in the production bible, can be changed on its own, and rebuilds only what depends on it.

1. **Who.** Age, life, work, illness, what the weather did to them. Every scar and stain has a reason in the script.
2. **Shape.** Scan-based head and body, asymmetry on purpose, teeth, tongue, inner eyelids, tear line.
3. **Skin.** 4K maps for head, body and hands; pores and fine lines as a tiled detail that stretches with the skin; oil and sweat; blood that follows expression and cold; scattering checked against photos at three kinds of light.
4. **Expression.** Corrective shapes, wrinkle maps driven by how much the skin is pressed or stretched, eyelids that follow the eye, wet eyes with refraction and a contact shadow.
5. **Hair.** Strands for head, brows, lashes, beard and the fine down of the skin; cards from the same hair farther away. It moves, gets wet and never enters the skin.
6. **Clothes.** Cut and sewn as patterns, simulated, with seams, thread, wear and dirt where the life of this person puts them. Layers push each other out.
7. **Condition.** Sweat, wet, cold, dirt, tired and hurt as values the story and the play change while the game runs.
8. **Performance.** An actor recorded by the user, or a licensed recording, for every spoken scene; the library only for walking and standing. Face from the recording or from the voice, then corrected.

## Levels of detail

One setting, for a person, a scene or the whole game: **Draft** (seconds, for staging), **High** (play), **Film** (close-ups). The Studio shows the cost of each in milliseconds and gigabytes, measured on this computer. The development card has 8 GB: Film may mean one person with strands at a time and an upscaled picture. That is measured, not assumed.

## Nothing goes through anything

- The hull of every placed thing is tested against every other. Nothing grows through what stands there.
- Every limb of every person is measured as a capsule against the ground, things, fire and other people in every scene and during play. More than 3 cm is an error with its name and time.
- Hands and feet get their place from what they hold and stand on. Cloth, hair and beard are pushed out of the body in the extreme poses, and each pose is looked at.
- A result is shown in the Studio at the place and second where it happens.

## The world behaves like the real one

Owner requirement: what happens in the game follows the physics of the real world. One wind, one gravity, one weather for everything in a scene.

- **Wind** is one field with direction, strength and gusts. Clothes, hair, beard, flames, smoke, sparks, leaves, grass and sound all read it, so that a gust reaches them in the order it travels.
- **Clothes** are simulated as cloth with the weight, stiffness and friction of wool, linen, leather or mail. They swing with a step, fold where a body bends, lie on what one sits on, get heavy when wet and dry slowly by the fire. Seams, weave and wear are visible close up.
- **Bodies** have weight: they start, stop and turn with inertia, feet stay where they stand, hands close around what they hold, a load changes the walk.
- **Things** fall, roll, break and make a sound by their mass and material.
- **Light and heat** follow the source: fire has the color and falloff of fire, breath shows in the cold, wet surfaces darken and shine.
- Where the full simulation is too slow for play, a cheaper one keeps the same behavior. A picture that is only right from one side does not count.

## A camera with a reason

A shot does not store a position. It states what it means, and the position follows:

- **Meaning:** a sentence why, whom it is about, whom they face, how large they are, how far off their eyeline, seen from above or below. Looking down on somebody or up at them has to be true for the story at that moment.
- **Optics:** distance follows from lens and size. A face is not filmed from nearer than 1.15 m. The opening keeps a whole face sharp. Eyes lie on the upper third, with room where they look.
- **Staging:** the camera stays on one side of the line between two people. If something stands in the way or hides the face, the nearest free place is taken and the change is named.
- **Movement:** a camera has weight: at most 1.9 m and 62 degrees a second, around things and never through them. Half of every shot is left still enough to be read. It does not swing between two speakers for every line; a listener's face often says more.

A first version of this and of the measurements above exists in the local Emberwatch sample. Its last changes compile, but it has not passed a full playthrough and is not published yet.

## Live Studio

- **The picture is the game.** The running game shows what the files say now and sends its picture to the Studio. Files are the only link. Script, camera and look are read again while it runs; a person or thing that was rebuilt is swapped in. First version for a person in Cast; a whole running game is still missing.
- **Point and change.** A click on the person marks the region (brow, nose bridge, left hand, collar) and shows only its controls. Shape answers in the same frame in the browser, skin and light within a second in the game picture, a new Film build runs in the background while work goes on.
- **While it is being made** every stage appears as soon as it exists: shape, skin, eyes, hair, clothes, movement. The user can stop at any stage and change it.
- **Words work too.** "Older, broken nose, has not slept" becomes visible changes to the same controls, never a hidden new person.
- **Direct the scene.** A timeline with lines, shots and light under the picture. Dragging a shot changes its meaning values, and the reason stays with it. Warnings for crossings, a hidden face or a hurried camera are on the timeline.
- **Compare.** Before and after, any revision, and a reference picture next to the live one with the same crop.
- **Look.** The picture fills the window; controls float at its edge and appear for what is selected. Tripo and Higgsfield are studied for clarity and speed, not for their look. Our own design language is below.

### Design language

First version, 2026-12-22, built after the owner asked for a new start with the `apple-design` skill.

- **The stage is the room.** The picture, the floor plan or the graph of steps fills the window. Everything else is dark glass over it that can be moved, made wider or thrown aside.
- **The hand leads.** What is held follows the pointer 1:1 from where it was taken. Let go, it keeps the speed of the hand and comes to rest. Every movement starts from where the thing is now, so it can be caught halfway. One small spring engine does this (`motion.ts`), tested without a browser.
- **Nothing cuts.** The camera travels to a framing, a shot grows out of its card and goes back into it, a dialog comes out of its button.
- **Change it where it is.** Lamps, sun and camera are dragged around the person seen from above, walls are pulled in the floor plan, skin tone and iris are points on the real colour chart, a step of the pipeline is picked in the graph.
- **One colour.** Orange means what is running, chosen or next. The rest is grey, so the picture has the colour.
- **For everyone.** Keyboard for every control, reduced motion, reduced transparency and more contrast as set in the system, and a phone layout with one sheet from below.

Not done: a check with a screen reader, a light theme, the scene timeline (L04).

## Checkpoint, 2026-12-22

The first person is a field agent, made in Unreal 5.9 with MetaHuman from `samples/cast-unreal/cast/agent.json` by `workers/unreal/cast.py`.

- Done: face, skin in 4K, hair, beard, brows, eyes, face rig. The owner looked at the close-ups in side light, firelight and daylight, and accepted the face.
- Measured on the owner's computer (RTX 5070 Laptop, 8 GB): a changed skin, brow or eye is on screen and photographed in 1 to 2 s, another base face in about 3 s, hair in 7 to 16 s. The editor uses 5.4 GB of video memory. A new rig takes about 150 s and the 4K maps about 80 s, both on Epic's service.
- Done: the face in motion. A motion of the recipe names the clip under everything; a recorded line is solved into a face on this computer and blended into it. The head turns with the words through both neck bones, and eyes and blinks stay those of a real person. A shot with `film` becomes a video with sound.
- Measured: neck of face and body in the same place to 0.001 cm at 32 moments; a film picture of 1920 x 1080 takes about 0.3 s, so 8 s of film take 80 s. Another light or lens is on screen in 2 s.
- Voices speak English only and must sound like a person (owner, 2026-12-22). `workers/voice/say.py` records a line of the recipe with Breeze TTS 2 on this computer: the voice is invented from a description, nobody is copied. Its license allows no commercial use, so recordings stay out of the repo, and a game that is released needs another model or an actor.
- Learned: a recording is never shifted in pitch. That took a voice from 3.94 to 2.88 on a predictor of how natural people find it (UTMOS, 1 to 5), and the owner heard a robot. "Exhausted, quiet" as direction gave a flat voice; a man talking to a colleague did not. The predictor is trained on read speech and does not judge acting, so the owner's ear decides.
- Done: Cast in the Studio (first version of L01 and L03). The person is shaped by pulling the picture, and skin, eyes, hair, body, light, lens, voice and shots change on the live picture from Unreal. A new body drops the old face rig first: the rig keeps the head where it was made and left a gap at the neck.
- Not measured: frame time in play.
- Known faults: gaze does not hold a point while the head turns, skin and hair are dry although it rains, hair does not swing, hair at the back of the head has a soft double edge, the far shoulder strap has grain in shadow, daylight has no ground.
- Not decided: S05a compares three bases. Only MetaHuman in Unreal has been tried, so there is no ADR yet.

Next, in this order: body, shirt, holster and wool coat with cloth in the wind; pistol grip and aim; shooting range; film that turns into play.

Since then, 2026-12-23: ready clothes from Fab in Cast, and scenes filmed in a place with several people ([ADR-0006](../docs/adr/ADR-0006-film-department.md), [inventory](cinematic-research/06-inventory.md)).

## Work order

These steps refine S05 to S07 and come in this order.

| ID | Deliverable | Depends on | Done when |
|---|---|---|---|
| S05a | Same close-up, same light, same computer: MetaHuman in Unreal, MetaHuman in Unity, open base in Unity. ADR with licenses, look, frame time, memory and how well a script can drive each | S04 | The owner has seen the three next to each other and one is chosen in the ADR |
| S05b | Camera with a reason and crossing checks as part of the product, for every game | S05a | An unbroken scene has no error in either check and passes the handover row; every shot has its reason |
| L01 | Live link: the running game in the Studio, script, camera and look changed live | S05a | A change of a line, lens or light is visible within one second without a build |
| L02 | New Studio shell, with its own design language | L01 | Keyboard and screen reader checks pass; the owner approves it |
| S06a | One person, layers 1 to 5, at Film | S05a | A still face at 60 cm frame height next to a GTA VI close-up: the owner lists what is worse, and the list is worked off |
| L03 | Cast view: stages, click a region, change it, levels of detail | L01, S06a | Shape under 50 ms, look under 1 s, the changed person is in the running game without a restart |
| S06b | Clothes, condition and expression, moved by the one wind of the scene | S06a | 20 seconds of close-up pass the character rows of 07, no crossing over 3 cm. In a gust, cloth, hair and fire move the same way; three materials are told apart by how they move, next to filmed cloth |
| S06c | Performance: recording to body and face, both people of a scene | S06b, S07 | A dialogue of one minute passes the blind review for characters |
| L04 | Scene view: timeline of script, shots, light and warnings | L01, S05b | A user who has never seen it restages a scene in ten minutes |

## Open questions for the owner

- May the user be asked to sign in to an Epic account for MetaHuman? Without it the open base is the only way, with much more work on skin, hair and clothes.
- Who plays the parts? A phone recording of a person is worth more than any generated motion.
- Is a paid scan or a licensed head allowed, and up to which amount? Nothing is bought without approval.
