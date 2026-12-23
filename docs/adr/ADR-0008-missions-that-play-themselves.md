# ADR-0008: Missions that play themselves

- **Status**: Accepted
- **Date**: 2026-12-23
- **Owner**: Lead Engineer (`zoawu`)

## Context

One prompt has to become a whole Unreal game that can be won. A model that writes game code or coordinates gives a different fault each time, and nobody sees it until a person plays.

## Decision

- **The mind writes only a plan** (`SitePlanSchema`): land, houses, people, stories. `buildSite` measures it out into a place and a mission, and `checkMission` says what does not hang together.
- **One plugin plays every mission.** `ZoawuPlay` reads `Content/Zoawu/Play/<id>.json`. It knows guards, disguises, traps, bodies and ways out, and nothing about any one game.
- **What is used is data.** The books in `templates/unreal-play` (`goods`, `looks`, `moves`, `people`, `sounds`) name ready assets, the best first. What is not on the computer has something else stand in for it, or is left out and reported.
- **People are put together from one wardrobe.** `dressPeople` gives each a face, hair and clothes by role and outfit: staff alike, guests all different, the hero with one face in every outfit.
- **Everybody has a voice of their own.** It is made once from how they look (`core/src/cast/voices.ts`), and they say their lines and the calls of `barks.json` with it. A second program writes down what it hears; what cannot be understood is spoken again, and a line that never comes out right is only shown. The recordings are `.wav` files next to the mission, which the plugin reads while the game runs, so a changed line needs no build. Recording has a step to itself, because the game and the voices want the same graphics card.
- **The daemon goes the way step by step** (`plan`, `place`, `voices`, `packs`, `plugin`, `world`, `test`), keeps what each step took, and goes on from any of them. A place that did not change is not built again.
- **One work has the computer at a time.** Recording, building and playing want the graphics card for themselves, so missions stand in line for these steps. The open room is put away first, and a room that somebody opens meanwhile says why it cannot (`Stage.reserve`).
- **A mission counts as made when it was won.** A self-player sends the same input as a person and plays the mission once with the pistol and once by each of its stories. It behaves as a careful person would: it leaves the sight of whoever grows suspicious, and changes clothes that everybody looks for.
- **Whoever only looks out of place is spoken to first.** Shots follow when the hero stays, draws, or does something forbidden.
- **Faces move with the voice.** `UZwFace` reads the shape of the mouth out of the recording itself, so any voice will do. `-ZwFaces` takes a picture of everybody while they speak.

## Consequences

- A fault shows up as a sentence, such as `full-steam: could not dead:idris`, with pictures of the way there.
- Third-party packs stay in the store on the user's computer and are linked into the game. None is in this repository.
- The self-player proves that a mission can be won. It does not judge how it looks or whether it is fun.

## Bodies

One solver, `ZwBody`, works on top of every clip, for the hero and everybody else, in every game: standing feet stay on the ground, both hands stay on a weapon that needs two, the weapon points where the body aims, knees and back bend to reach something low, and the head follows what is looked at. People steer around each other with the crowd following of the engine.

`-ZwBody` shows each of these by itself and writes a line for each scene: how far a standing foot slides, how far the hands are from the grip, how far the aim is off, and how often something jumps. In real time on 2026-12-23 a carrying foot of the hero slid 4.9 cm in a second over all scenes, and 43 in the scene that sets off running; that of other people 0.1. A trial fails when these numbers are past their limits (`BODY_LIMITS`).

Steps of different clips are laid over each other by the strongest wave in the way of the left foot, so that both feet of a mixture come down together, and the clock of the steps runs as fast as the ground goes by. No way leads on to a seat between a table and its chair. A spot knows that it is one: whoever comes there walks to the nearest floor that is joined to the rest of the land, goes the last bit by themselves, sits down, and does with the arms what they came for. Whoever falls is simulated from the hips on: a body at the root holds on to nothing and would pull the head off the shoulders.

## Alternatives weighed

| Alternative | Why not |
|---|---|
| Blueprints or C++ written for each game | Every game would bring its own faults, and none of the work would carry over |
| Coordinates from the model | Things end up inside each other; measuring is what code is good at |
| Calling the functions of the game in tests | It would pass where a person gets stuck at a door |
