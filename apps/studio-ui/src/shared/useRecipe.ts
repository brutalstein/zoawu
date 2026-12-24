import { useCallback, useEffect, useRef, useState } from "react";
import { atWork, type Sketch } from "./api";

/** The hand of a mind that draws. */
const MIND = "mind";

/** Sends only the newest of what changes faster than it can be answered. */
export function latest<T>(send: (value: T) => Promise<unknown>) {
  let next: { value: T } | undefined;
  let running: Promise<void> | undefined;
  const drain = async () => {
    while (next) {
      const { value } = next;
      next = undefined;
      await send(value);
    }
    running = undefined;
  };
  return Object.assign(
    (value: T): Promise<void> => {
      next = { value };
      return (running ??= drain());
    },
    { busy: () => running !== undefined, settled: () => running ?? Promise.resolve() },
  );
}

const ONE_GESTURE_MS = 900;
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const isNamed = (list: unknown): list is Array<{ id: string }> => Array.isArray(list) && list.every((item) => typeof item?.id === "string");
const isPlain = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** Two hands on one recipe: what I changed since `base` goes onto what is there by now. Where both changed the same, mine stays. */
export function join<T>(base: T, mine: T, theirs: T): T {
  if (same(mine, base)) return theirs;
  if (same(theirs, base)) return mine;
  if (isNamed(base) && isNamed(mine) && isNamed(theirs)) {
    const [was, my] = [new Map(base.map((x) => [x.id, x])), new Map(mine.map((x) => [x.id, x]))];
    const there = new Set(theirs.map((x) => x.id));
    return [
      ...theirs.filter((x) => my.has(x.id) || !was.has(x.id)).map((x) => (my.has(x.id) ? join(was.get(x.id) ?? x, my.get(x.id)!, x) : x)),
      ...mine.filter((x) => !was.has(x.id) && !there.has(x.id)),
    ] as T;
  }
  if (isPlain(base) && isPlain(mine) && isPlain(theirs)) {
    const keys = new Set([...Object.keys(mine), ...Object.keys(theirs)]);
    return Object.fromEntries([...keys].map((key) => [key, join(base[key], mine[key], theirs[key])]).filter(([, value]) => value !== undefined)) as T;
  }
  return mine;
}

interface Room {
  status: string;
  revision: string;
  recording?: boolean;
  recording_waits?: boolean;
  drawing?: Sketch | null;
}
interface Source<R, S extends Room> {
  read(): Promise<{ recipe: R; revision: string }>;
  /** Answers with the recipe as it was laid down, when more followed from the change. */
  save(revision: string, recipe: R): Promise<{ revision: string; recipe?: R }>;
  state(): Promise<S>;
  /** Hears every answer of the editor before it is shown. */
  heard?(next: S, before: S | undefined): void;
}

/** A recipe that a room is made of: what is on screen, its way to disk, undo, and what the editor answers. */
export function useRecipe<R, S extends Room>(source: Source<R, S>, notify: (message: string) => void) {
  const [recipe, setRecipe] = useState<R>();
  const [state, setState] = useState<S>();
  const [steps, setSteps] = useState({ past: 0, future: 0 });
  const box = useRef({
    recipe: undefined as R | undefined,
    state: undefined as S | undefined,
    revision: "",
    /** The recipe as it is on disk. */
    disk: undefined as R | undefined,
    past: [] as R[],
    future: [] as R[],
    gesture: { key: "", at: 0 },
    asked: 0,
  }).current;
  const now = useRef({ source, notify });
  now.current = { source, notify };
  const complain = useCallback((error: unknown) => now.current.notify(error instanceof Error ? error.message : String(error)), []);

  const show = useCallback((next: R) => {
    box.recipe = next;
    setRecipe(next);
    setSteps({ past: box.past.length, future: box.future.length });
  }, [box]);

  const load = useCallback(async () => {
    const read = await now.current.source.read();
    const next = box.recipe && box.disk ? join(box.disk, box.recipe, read.recipe) : read.recipe;
    Object.assign(box, { revision: read.revision, disk: read.recipe });
    // Somebody else worked on it, or a mind did: that is a step too, and can be taken back. What a mind draws bit by bit is one.
    if (box.recipe && !same(box.recipe, next)) {
      if (box.gesture.key !== MIND) box.past.push(box.recipe);
      box.gesture = { key: atWork(box.state?.drawing) ? MIND : "", at: 0 };
      box.future = [];
    }
    show(next);
    return next;
  }, [box, show]);

  /** Looks again soon, when the next look is far off. */
  const wake = useRef<() => void>(undefined);
  const save = useRef<ReturnType<typeof latest<R>>>(undefined);
  save.current ??= latest(async () => {
    for (let tries = 0; ; tries++) {
      const { revision } = box;
      const next = box.recipe!; // what came in the meantime is in it
      try {
        const laid = await now.current.source.save(revision, next);
        box.revision = laid.revision;
        box.disk = laid.recipe ?? next;
        if (laid.recipe && !same(laid.recipe, box.recipe)) show(join(next, box.recipe!, laid.recipe));
        box.asked = Date.now();
        wake.current?.();
        return;
      } catch (error) {
        const joined = await load().catch(() => undefined);
        // Somebody was faster: mine goes onto theirs. Anything else is told, and what is on disk counts.
        if (joined && box.revision !== revision && tries < 5) continue;
        complain(error);
        if (box.disk) show(box.disk);
        return;
      }
    }
  });

  /** `gesture` joins the changes of one drag, so that undo takes the whole drag back. */
  const change = useCallback((next: R, gesture = "") => {
    if (!box.recipe) return;
    const time = Date.now();
    if (!gesture || gesture !== box.gesture.key || time - box.gesture.at > ONE_GESTURE_MS) box.past.push(box.recipe);
    if (box.past.length > 200) box.past.shift();
    box.gesture = { key: gesture, at: time };
    box.future = [];
    show(next);
    void save.current?.(next);
  }, [box, show]);

  /** What the editor put right after a change belongs to that change: one undo takes both back. */
  const amend = useCallback((next: R) => {
    show(next);
    void save.current?.(next);
  }, [show]);

  const step = useCallback((from: "past" | "future") => {
    const next = box[from].pop();
    if (!next || !box.recipe) return;
    box[from === "past" ? "future" : "past"].push(box.recipe);
    box.gesture = { key: "", at: 0 };
    show(next);
    void save.current?.(next);
  }, [box, show]);

  const hear = useCallback((next: S) => {
    now.current.source.heard?.(next, box.state);
    box.state = next;
    setState(next);
  }, [box]);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    let stopped = false;
    let far = false;
    wake.current = () => {
      if (!far) return;
      far = false;
      clearTimeout(timer);
      timer = setTimeout(() => void tick(), 90);
    };
    const tick = async () => {
      far = false;
      let wait = 1000;
      try {
        if (!box.recipe) await load();
        const next = await now.current.source.state();
        if (stopped) return;
        hear(next);
        if (next.revision !== box.revision && !save.current?.busy()) await load();
        if (next.status === "working" || (next.recording && !next.recording_waits) || Date.now() - box.asked < 4000) wait = 90;
      } catch (error) {
        complain(error);
        wait = 4000;
      }
      if (stopped) return;
      timer = setTimeout(() => void tick(), wait);
      far = wait > 90;
    };
    void tick();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [box, load, hear, complain]);

  /** Does something that needs the recipe on disk first, and looks closely at what comes of it. */
  const after = useCallback(async (work: () => Promise<S | void>) => {
    try {
      await save.current?.settled();
      const next = await work();
      if (next) hear(next);
      box.asked = Date.now();
      wake.current?.();
      return true;
    } catch (error) {
      complain(error);
      return false;
    }
  }, [box, hear, complain]);

  return {
    recipe,
    state,
    change,
    amend,
    after,
    /** The recipe at this moment, for what happens between two pictures of the page. */
    now: () => box.recipe,
    stir: () => void (box.asked = Date.now()),
    undo: steps.past ? () => step("past") : undefined,
    redo: steps.future ? () => step("future") : undefined,
  };
}

/** Object URL of a picture, film or recording, with its name. The last one stays until the next has loaded, so nothing flickers. */
export function usePicture(load: (name: string) => Promise<Blob>, room: string, name: string | undefined, stamp: string | number = ""): { name: string; url: string } | undefined {
  const [url, setUrl] = useState<{ name: string; url: string }>();
  const current = useRef<string>(undefined);
  useEffect(() => () => {
    if (current.current) URL.revokeObjectURL(current.current);
    current.current = undefined;
  }, []);
  useEffect(() => {
    if (!name) return;
    let stale = false;
    load(name)
      .then(async (blob) => {
        const next = URL.createObjectURL(blob);
        if (blob.type.startsWith("image/")) {
          const image = new Image();
          image.src = next;
          await image.decode().catch(() => undefined);
        }
        if (stale) return URL.revokeObjectURL(next);
        const old = current.current;
        current.current = next;
        setUrl({ name, url: next });
        if (old) setTimeout(() => URL.revokeObjectURL(old), 1000);
      })
      .catch(() => undefined); // the place stays empty
    return () => {
      stale = true;
    };
  }, [room, name, stamp]);
  return name ? url : undefined;
}
