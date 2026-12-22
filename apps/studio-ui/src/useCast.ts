import type { CastRecipe, CastView } from "@zoawu/contracts";
import { useCallback, useEffect, useRef, useState } from "react";
import { castApi, type CastCatalog, type CastState } from "./api";

/** Sends only the newest of what changes faster than it can be answered. */
function latest<T>(send: (value: T) => Promise<unknown>) {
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

/** One person of the cast: the recipe on screen, its way to disk, and what the editor answers. */
export function useCast(projectId: string, id: string, notify: (message: string) => void) {
  const [recipe, setRecipe] = useState<CastRecipe>();
  const [catalog, setCatalog] = useState<CastCatalog | null>(null);
  const [state, setState] = useState<CastState>();
  const [steps, setSteps] = useState({ past: 0, future: 0 });
  const box = useRef({
    recipe: undefined as CastRecipe | undefined,
    revision: "",
    past: [] as CastRecipe[],
    future: [] as CastRecipe[],
    gesture: { key: "", at: 0 },
    asked: 0,
  }).current;
  const say = useRef(notify);
  say.current = notify;

  const show = useCallback((next: CastRecipe) => {
    box.recipe = next;
    setRecipe(next);
    setSteps({ past: box.past.length, future: box.future.length });
  }, [box]);

  const load = useCallback(async () => {
    const read = await castApi.read(projectId, id);
    box.revision = read.revision;
    setCatalog(read.catalog);
    show(read.recipe);
  }, [projectId, id, box, show]);

  const save = useRef<ReturnType<typeof latest<CastRecipe>>>(undefined);
  save.current ??= latest(async (next: CastRecipe) => {
    try {
      box.revision = (await castApi.save(projectId, id, box.revision, next)).revision;
      box.asked = Date.now();
    } catch (error) {
      say.current(error instanceof Error ? error.message : String(error));
      await load().catch(() => undefined);
    }
  });
  const look = useRef<ReturnType<typeof latest<CastView>>>(undefined);
  look.current ??= latest(async (view: CastView) => {
    box.asked = Date.now();
    await castApi.ask(projectId, id, { view }).catch(() => undefined); // closed meanwhile: the next state says so
  });

  /** `gesture` joins the changes of one drag, so that undo takes the whole drag back. */
  const change = useCallback((next: CastRecipe, gesture = "") => {
    if (!box.recipe) return;
    const now = Date.now();
    if (!gesture || gesture !== box.gesture.key || now - box.gesture.at > ONE_GESTURE_MS) box.past.push(box.recipe);
    if (box.past.length > 200) box.past.shift();
    box.gesture = { key: gesture, at: now };
    box.future = [];
    show(next);
    void save.current?.(next);
  }, [box, show]);

  const step = useCallback((from: "past" | "future") => {
    const next = box[from].pop();
    if (!next || !box.recipe) return;
    box[from === "past" ? "future" : "past"].push(box.recipe);
    box.gesture = { key: "", at: 0 };
    show(next);
    void save.current?.(next);
  }, [box, show]);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    let stopped = false;
    let known = "";
    const tick = async () => {
      let wait = 1000;
      try {
        if (!box.recipe) await load();
        const next = await castApi.state(projectId, id);
        if (stopped) return;
        setState(next);
        if (next.status !== known) {
          if (known && next.status === "ready" && (known === "opening" || known === "working")) {
            await castApi.read(projectId, id).then((r) => setCatalog(r.catalog));
          }
          known = next.status;
        }
        if (next.revision !== box.revision && !save.current?.busy()) await load();
        if (next.status === "working" || next.recording || Date.now() - box.asked < 4000) wait = 90;
      } catch (error) {
        say.current(error instanceof Error ? error.message : String(error));
        wait = 4000;
      }
      if (!stopped) timer = setTimeout(() => void tick(), wait);
    };
    void tick();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [projectId, id, box, load]);

  const run = useCallback(async (action: "open" | "close" | "record") => {
    try {
      await save.current?.settled();
      setState(await castApi.run(projectId, id, action));
      box.asked = Date.now();
    } catch (error) {
      say.current(error instanceof Error ? error.message : String(error));
    }
  }, [projectId, id, box]);

  const order = useCallback(async (ask: { make?: string; stop?: string }) => {
    try {
      await save.current?.settled();
      await castApi.ask(projectId, id, ask);
      box.asked = Date.now();
    } catch (error) {
      say.current(error instanceof Error ? error.message : String(error));
    }
  }, [projectId, id, box]);

  return {
    recipe,
    catalog,
    state,
    change,
    run,
    order,
    look: look.current,
    undo: steps.past ? () => step("past") : undefined,
    redo: steps.future ? () => step("future") : undefined,
  };
}
export type CastHandle = ReturnType<typeof useCast>;

/** Object URL of a picture, film or recording. The last one stays until the next has loaded, so nothing flickers. */
export const useCastFile = (projectId: string, id: string, name: string | undefined, stamp?: string | number) =>
  useCastPicture(projectId, id, name, stamp)?.url;

/** The same with the name of the file that is shown, which may still be the one before. */
export function useCastPicture(projectId: string, id: string, name: string | undefined, stamp: string | number = ""): { name: string; url: string } | undefined {
  const [url, setUrl] = useState<{ name: string; url: string }>();
  useEffect(() => {
    if (!name) return;
    let stale = false;
    castApi
      .file(projectId, id, name)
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
  }, [projectId, id, name, stamp]);
  return name ? url : undefined;
}
