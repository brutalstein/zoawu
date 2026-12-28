import type { PlanIdea, Project } from "@zoawu/contracts";
import type { ZoawuEngine } from "@zoawu/core";
import type { Arcade } from "../arcade/arcade.js";
import type { Cast } from "../cast/cast.js";
import type { Films } from "../film/film.js";
import { personAsk, placeAsk, readStory } from "../film/story.js";
import { nameIn, type Maker } from "../library/maker.js";
import type { Models } from "../library/models.js";
import { PLAY_STEPS, type Plays, type Wish } from "../play/play.js";
import type { Said } from "../play/talk.js";
import type { Departments } from "../runtime/departments.js";
import type { Easel } from "../runtime/easel.js";
import type { LocalRuntimeServices } from "../runtime/executor.js";
import { askJson, type MindChoice } from "../runtime/minds.js";
import type { World } from "../world/world.js";
import { drawingKey } from "../routes/rooms.js";
import { draftWithMind } from "./draft.js";
import { LookSchema, type MadeStep, type MakingHands } from "./making.js";
import { craftsOf, sizeIn, type Toolbox } from "./toolbox.js";

/** The rooms of the Studio, as the tools of a plan. */
export interface Rooms {
  engine: ZoawuEngine;
  services: LocalRuntimeServices;
  easel: Easel;
  world: World;
  cast: Cast;
  films: Films;
  models: Models;
  maker: Maker;
  plays: Plays;
  arcade: Arcade;
  departments: Departments;
  sketch(kind: "world" | "cast" | "film", projectId: string, id: string, ask: string, mind: MindChoice): void;
  tell(projectId: string, mind: MindChoice, options: { ask: string }): void;
}

type Work = (project: Project, step: MadeStep, on: Parameters<MakingHands["work"]>[2]) => Promise<{ said: string; made?: string }>;

/** What a tool makes its part of the game from: all that was agreed to, and its own order. */
const orderOf = (wish: Wish, ask: string) => `${wish.ask}\n\nThis is your part of it, and the rest is made by others:\n${ask}`;

export function handsOf(rooms: Rooms): MakingHands {
  const { engine, services, easel, world, cast, films, models, maker, plays, arcade, departments, sketch, tell } = rooms;

  const box = ({ project_id: id, engine: { id: on }, privacy }: Project): Toolbox => {
    const web = on === "web", unreal = on === "unreal";
    const story = unreal ? readStory(engine.getProjectPathBroker(id)).story : null, game = web ? arcade.state(id).design : undefined;
    const missions = unreal ? plays.list(id).map((m) => m.id) : [], own = models.list(id);
    const { words } = maker.can();
    return {
      engine: on,
      missing: {
        ...(!words && { model: "Pictures and Shapes are not installed. They are under Tools" }),
        ...(!cast.voice() && { voices: "no voice program is installed. It is under Tools" }),
      },
      crafts: web ? craftsOf(services.tools.skills(), privacy !== "local-only" && services.tools.allowed().has("polyhaven")) : [],
      holds: {
        story: story !== null,
        places: unreal ? world.list(id).places.map((p) => p.id).filter((place) => !missions.includes(place)) : [],
        people: unreal ? cast.list(id).people.map((p) => p.id) : [],
        scenes: unreal ? films.list(id).scenes.map((s) => s.id) : [],
        missions,
        models: own.map((m) => m.id),
        room: services.planner.getLatestGdd(id) !== undefined,
        game: game ? `${game.title}, ${game.kind}, ${game.depth}` : null,
      },
    };
  };

  /** Waits for somebody who draws. When nobody wants it any more, the pen is laid down as well. */
  const drawn = async (key: string, signal: AbortSignal, begin: () => void) => {
    const drop = () => easel.drop(key);
    signal.addEventListener("abort", drop, { once: true });
    try {
      begin();
      const sketch = await easel.done(key);
      signal.throwIfAborted();
      if (!sketch) throw new Error("It was stopped in its room.");
      if (sketch.problem !== undefined) throw new Error(sketch.problem);
      return { said: sketch.said ?? "" };
    } finally {
      signal.removeEventListener("abort", drop);
    }
  };
  const has = (list: readonly { id: string }[], id: string) => list.some((x) => x.id === id);

  const tools: Record<MadeStep["tool"], Work> = {
    story: ({ project_id: id }, { ask }, { wish: { mind }, signal }) => drawn(`${id}/story`, signal, () => tell(id, mind, { ask })),

    place: ({ project_id: id }, { of, name, ask, takes }, { wish: { mind }, signal, made }) => drawn(drawingKey(id, "world", of), signal, () => {
      if (!has(world.list(id).places, of)) world.create(id, of, { name });
      const { story } = readStory(engine.getProjectPathBroker(id));
      sketch("world", id, of, [story && has(story.places, of) && placeAsk(story, of), ask, takes.length && `These models of the owner stand in it: ${takes.map(made).join(", ")}.`].filter(Boolean).join("\n"), mind);
    }),

    person: ({ project_id: id }, { of, ask }, { wish: { mind }, signal }) => drawn(drawingKey(id, "cast", of), signal, () => {
      if (!has(cast.list(id).people, of)) cast.create(id, of);
      const { story } = readStory(engine.getProjectPathBroker(id));
      sketch("cast", id, of, [story && has(story.people, of) && personAsk(story, of), ask].filter(Boolean).join("\n"), mind);
    }),

    scene: ({ project_id: id }, { of, name, ask, takes }, { wish: { mind }, signal }) => drawn(drawingKey(id, "film", of), signal, () => {
      const place = takes.find((t) => has(world.list(id).places, t)), people = takes.filter((t) => has(cast.list(id).people, t));
      if (!has(films.list(id).scenes, of)) films.create(id, of, { name, place: place! });
      sketch("film", id, of, `${ask}${people.length ? `\nIn it play: ${people.join(", ")}, and nobody else.` : ""}`, mind);
    }),

    voices: async ({ project_id: id }, { of }, { signal }) => {
      if (!films.read(id, of).recipe.beats.some((b) => b.says)) return { said: "Nobody speaks in it" };
      const stop = () => films.stopRecording(id, of);
      signal.addEventListener("abort", stop, { once: true });
      try {
        await films.record(id, of);
      } finally {
        signal.removeEventListener("abort", stop);
      }
      const { problem } = films.recording(id, of);
      if (problem) throw new Error(problem);
      return { said: "The lines are spoken" };
    },

    mission: async ({ project_id: id }, { of, ask, name }, { wish, signal, again }) => {
      const stop = () => plays.stop(id, of);
      signal.addEventListener("abort", stop, { once: true });
      try {
        const before = plays.state(id, of);
        // What holds already, because the person went on in its room, is not made once more.
        if (again && before.went.length && !before.problem && before.now === null) return { said: before.went.at(-1)!.said };
        const from = again && before.wish ? PLAY_STEPS.find((s) => !before.went.some((w) => w.step === s)) ?? "test" : "plan";
        if (!again) plays.hear(id, of, ask);
        const { problem, went } = await plays.make(id, of, from, from === "plan" ? { mind: wish.mind, ask: orderOf(wish, ask) } : undefined);
        signal.throwIfAborted();
        if (problem) throw new Error(problem);
        return { said: went.at(-1)?.said ?? name };
      } finally {
        signal.removeEventListener("abort", stop);
      }
    },

    room: async (project, { ask }, { wish, signal, again }) => {
      const { project_id: id } = project, { planner } = services;
      const mine = () => { const revision = planner.getLatestGdd(id)?.gdd_revision; return engine.listTasks(id).filter((t) => revision !== undefined && t.payload.gdd_revision === revision); };
      const stop = () => void departments.stopAll(id);
      if (again && mine().length) for (const { task_id, state } of mine()) if (state === "FAILED" || state === "CANCELED") engine.rerunTask(task_id);
      if (!again || !mine().length) {
        const brief = orderOf(wish, ask), { idea } = await draftWithMind(services, project, brief, wish.mind, signal);
        signal.throwIfAborted();
        planner.planGame(id, { brief, idea: idea as PlanIdea });
      }
      signal.addEventListener("abort", stop, { once: true });
      try {
        await departments.run(id);
      } finally {
        signal.removeEventListener("abort", stop);
      }
      signal.throwIfAborted();
      const failed = mine().find((t) => t.state === "FAILED"), open = mine().filter((t) => t.state !== "SUCCEEDED").length;
      if (failed) throw new Error(failed.error_message ?? `${failed.capability} did not work.`);
      if (open) throw new Error(`${open} steps are not done. They are shown in Pipeline.`);
      return { said: "It is built, and it was played to its end" };
    },

    "light-game": async ({ project_id: id }, { ask, takes }, { wish, signal, again, made }) => {
      const stop = () => void arcade.stop(id);
      signal.addEventListener("abort", stop, { once: true });
      try {
        const before = arcade.state(id), own = takes.map(made).filter((t) => has(models.list(id), t));
        if (again && before.tested && !before.problem && before.now === null) return { said: before.went.at(-1)?.said ?? "" };
        if (again && before.wish) await arcade.again(id);
        else {
          arcade.hear(id, { mind: wish.mind, ask });
          await arcade.wish(id, { mind: wish.mind, ask: orderOf(wish, `${ask}${own.length ? `\nThese models of the owner are in it: ${own.join(", ")}.` : ""}`), agreed: true, takes });
        }
        signal.throwIfAborted();
        const { problem, went } = arcade.state(id);
        if (problem) throw new Error(problem);
        return { said: went.find((w) => w.step === "write")?.said ?? "" };
      } finally {
        signal.removeEventListener("abort", stop);
      }
    },

    model: async ({ project_id: id }, { ask }, { signal }) => {
      const made = await maker.make(id, { words: ask.slice(0, 600), size: sizeIn(ask)! }, signal);
      return { said: nameIn(ask), made };
    },
  };

  const said = (talk: readonly Said[] | undefined) => {
    const card = talk?.findLast((s) => s.who === "tool");
    return card && [card.command, card.lines.at(-1)].filter(Boolean).join(": ");
  };
  const doing = (id: string, { tool, of, ask }: MadeStep): string | undefined => {
    if (tool === "light-game") return said(arcade.state(id).talk);
    if (tool === "mission") return said(plays.state(id, of).talk);
    if (tool === "voices") return films.recording(id, of).waits ? "Waits until the computer is done with something else" : "Speaks the lines";
    if (tool === "model") return { waits: "Waits until the computer is done with something else", picture: "Draws it", shape: "Gives it its shape" }[maker.list(id).find((m) => m.name === nameIn(ask))?.now ?? "waits"];
    if (tool === "room") return engine.listTasks(id).filter((t) => t.state === "RUNNING").map((t) => t.capability).join(", ") || undefined;
    const sketch = easel.of(tool === "story" ? `${id}/story` : drawingKey(id, tool === "place" ? "world" : tool === "person" ? "cast" : "film", of));
    return sketch?.waits ? "Waits for its turn" : sketch?.go ? `Go ${sketch.go[0]} of ${sketch.go[1]}` : undefined;
  };

  return {
    box,
    doing,
    work: (project, step, on) => tools[step.tool](project, step, on),
    look: (project, { mind }, prompt, signal) => askJson(services, mind, { project, prompt, schema: LookSchema, signal }),
  };
}
