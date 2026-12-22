import { useCallback, useEffect, useRef, useState } from "react";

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

interface Room {
  status: string;
  revision: string;
  recording?: boolean;
}
interface Source<R, S extends Room> {
  read(): Promise<{ recipe: R; revision: string }>;
  save(revision: string, recipe: R): Promise<{ revision: string }>;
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
    box.revision = read.revision;
    show(read.recipe);
  }, [box, show]);

  const save = useRef<ReturnType<typeof latest<R>>>(undefined);
  save.current ??= latest(async (next: R) => {
    try {
      box.revision = (await now.current.source.save(box.revision, next)).revision;
      box.asked = Date.now();
    } catch (error) {
      complain(error);
      await load().catch(() => undefined);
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
    const tick = async () => {
      let wait = 1000;
      try {
        if (!box.recipe) await load();
        const next = await now.current.source.state();
        if (stopped) return;
        hear(next);
        if (next.revision !== box.revision && !save.current?.busy()) await load();
        if (next.status === "working" || next.recording || Date.now() - box.asked < 4000) wait = 90;
      } catch (error) {
        complain(error);
        wait = 4000;
      }
      if (!stopped) timer = setTimeout(() => void tick(), wait);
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
    } catch (error) {
      complain(error);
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
        setUrl((old) => {
          if (old) setTimeout(() => URL.revokeObjectURL(old.url), 1000);
          return { name, url: next };
        });
      })
      .catch(() => undefined); // the place stays empty
    return () => {
      stale = true;
    };
  }, [room, name, stamp]);
  return name ? url : undefined;
}
