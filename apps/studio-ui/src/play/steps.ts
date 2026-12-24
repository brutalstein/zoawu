import type { PlayStep } from "../shared/api";

export const STEPS: ReadonlyArray<[PlayStep, string, string]> = [
  ["plan", "Mission", "Who, where, and every way to do it"],
  ["place", "Layout", "Land, houses and rooms are measured out"],
  ["voices", "Voices", "Everybody gets a voice, and every line is checked by ear"],
  ["music", "Music", "A score that follows the mission, and sounds for its things"],
  ["packs", "Cast and props", "People get dressed, furniture and sounds come in"],
  ["plugin", "Rules of play", "Guards, disguises, traps and weapons"],
  ["world", "World", "Unreal builds the place"],
  ["test", "Play test", "The game plays itself, by every way"],
  ["pack", "Windows build", "A game that runs without Unreal, when you ask for it"],
];
export const time = (seconds: number) => (seconds < 60 ? `${seconds} s` : `${Math.floor(seconds / 60)} min ${seconds % 60} s`);
