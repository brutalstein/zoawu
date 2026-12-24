import type { CutSheet, FilmRecipe } from "@zoawu/contracts";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { filmApi, type FilmState } from "../shared/api";
import { Clock, cues } from "./scenes";
import { latest, useRecipe } from "../shared/useRecipe";

/** `next`, with every part of `old` that says the same. When nothing is new it is `old` itself. */
export function renewed<T extends object>(old: T, next: T): T {
  const entries = Object.entries(next).map(([key, value]) => {
    const before = old[key as keyof T];
    return [key, JSON.stringify(before) === JSON.stringify(value) ? before : value] as const;
  });
  const same = entries.length === Object.keys(old).length && entries.every(([key, value]) => old[key as keyof T] === value);
  return same ? old : (Object.fromEntries(entries) as T);
}

export const isOpen = (status: FilmState["status"] | undefined) => status === "ready" || status === "working" || status === "failed";

/** The recorded voices of a scene, each at its second. The editor sends a picture without sound. */
class Voices {
  private context: AudioContext | undefined;
  private readonly loaded = new Map<string, Promise<AudioBuffer | undefined>>();
  private sounding: AudioBufferSourceNode[] = [];

  constructor(private readonly load: (file: string) => Promise<Blob>) {}

  private buffer(file: string, made: number | undefined): Promise<AudioBuffer | undefined> {
    const key = `${file}@${made}`;
    let buffer = this.loaded.get(key);
    if (!buffer) {
      for (const old of this.loaded.keys()) if (old.startsWith(`${file}@`)) this.loaded.delete(old);
      buffer = this.load(file)
        .then(async (blob) => this.context!.decodeAudioData(await blob.arrayBuffer()))
        .catch(() => void this.loaded.delete(key)); // it is silent, and asked for again the next time
      this.loaded.set(key, buffer);
    }
    return buffer;
  }

  /** Everything that will be heard is there. Only a press of the person may make sound, so this begins with one. */
  async ready(sheet: CutSheet, takes: FilmState["takes"]): Promise<void> {
    this.context ??= new AudioContext();
    await Promise.all([this.context.resume(), ...sheet.beats.map((b) => b.voice && this.buffer(b.voice, takes[b.voice]))]);
  }

  async sound(sheet: CutSheet, takes: FilmState["takes"], clock: Clock): Promise<void> {
    this.hush();
    if (!clock.playing || !this.context) return;
    const { leap } = clock;
    const files = new Map(await Promise.all(sheet.beats.flatMap((b) => (b.voice ? [this.buffer(b.voice, takes[b.voice]).then((buffer) => [b.voice!, buffer] as const)] : []))));
    if (clock.leap !== leap) return; // meanwhile it is somewhere else
    this.hush();
    for (const { file, wait, skip } of cues(sheet, clock.at())) {
      const buffer = files.get(file);
      if (!buffer || skip >= buffer.duration) continue;
      const source = new AudioBufferSourceNode(this.context, { buffer });
      source.connect(this.context.destination);
      source.start(this.context.currentTime + wait, skip);
      this.sounding.push(source);
    }
  }

  hush() {
    for (const source of this.sounding.splice(0)) source.stop();
  }
  close() {
    this.hush();
    void this.context?.close();
    this.context = undefined;
    this.loaded.clear();
  }
}

/** One scene of the game: the recipe on screen, its way to disk, the editor that plays it, and the time it is at. */
export function useFilm(projectId: string, id: string, notify: (message: string) => void) {
  const [{ clock, voices }] = useState(() => ({ clock: new Clock(), voices: new Voices((file) => filmApi.file(projectId, id, file)) }));
  const known = useRef<FilmState>(undefined);
  /** The time goes to the clock. Of what is left only the news is new, so a scene that rests or plays draws nothing again. */
  const settle = useCallback((next: FilmState): FilmState => {
    const { time, playing, ...rest } = next;
    clock.measure(next.sheet.length);
    if (time !== undefined && isOpen(next.status)) clock.hear(time, Boolean(playing));
    known.current = known.current ? renewed(known.current, rest) : rest;
    return known.current;
  }, [clock]);
  const room = useRecipe<FilmRecipe, FilmState>(
    {
      read: () => filmApi.read(projectId, id),
      save: (revision, recipe) => filmApi.save(projectId, id, revision, recipe),
      state: () => filmApi.state(projectId, id).then(settle),
    },
    notify,
  );
  const { after, stir, state } = room;
  const open = isOpen(state?.status);
  const now = useRef({ state, open });
  now.current = { state, open };

  // The voices follow the clock, wherever it goes.
  const { sheet, takes } = state ?? {};
  useEffect(() => {
    if (!sheet || !takes) return;
    let leap = -1;
    const follow = () => {
      if (clock.leap === leap) return;
      leap = clock.leap;
      void voices.sound(sheet, takes, clock);
    };
    follow();
    return clock.subscribe(follow);
  }, [clock, voices, sheet, takes]);
  useEffect(
    () => () => {
      clock.pause();
      voices.close();
    },
    [clock, voices],
  );

  const show = useRef<ReturnType<typeof latest<number>>>(undefined);
  show.current ??= latest(async (at: number) => {
    stir();
    await filmApi.ask(projectId, id, { show: at }).catch(() => undefined); // closed meanwhile: the next state says so
  });

  const run = useCallback((action: "open" | "close" | "record" | "hush") => after(async () => settle(await filmApi.run(projectId, id, action))), [projectId, id, after, settle]);
  const ask = useCallback((desk: Parameters<typeof filmApi.ask>[2]) => after(async () => void (await filmApi.ask(projectId, id, desk))), [projectId, id, after]);
  /** Goes to a second, on the page at once and in the editor as fast as it can. */
  const seek = useCallback((to: number) => {
    clock.ask();
    clock.seek(to);
    if (now.current.open) void show.current?.(clock.at());
  }, [clock]);
  const play = useCallback(async (from?: number) => {
    const { state, open } = now.current;
    if (!state || state.sheet.length === 0) return;
    await voices.ready(state.sheet, state.takes);
    clock.ask();
    clock.play(from);
    if (open) void ask({ play: clock.at() });
  }, [clock, voices, ask]);
  const pause = useCallback(() => {
    clock.ask();
    clock.pause();
    if (now.current.open) void ask({ play: null });
  }, [clock, ask]);
  /** The whole scene as a film. A closed editor opens first, and finds the order on its desk. */
  const make = useCallback(async () => {
    clock.pause();
    if (now.current.state?.status === "closed" && !(await run("open"))) return false;
    return ask({ make: true });
  }, [clock, run, ask]);

  return {
    ...room,
    clock,
    open,
    settle,
    run,
    ask,
    seek,
    play,
    pause,
    make,
    plan: () => after(async () => void (await filmApi.plan(projectId, id))),
  };
}
export type FilmHandle = ReturnType<typeof useFilm>;

/** Something about the second that the scene is at. Drawn again only when the answer is another one, so it has to be a plain value. */
export const useMoment = <T extends string | number | boolean | undefined>(clock: Clock, pick: (time: number) => T): T => useSyncExternalStore(clock.subscribe, () => pick(clock.at()));

/** The pictures of the shots, loaded once for every place that shows them. An old one stays until the new one is there. */
export function useStills(projectId: string, id: string, takes: FilmState["takes"] | undefined): Readonly<Record<string, string>> {
  const [urls, setUrls] = useState<Record<string, string>>({});
  const has = useRef(new Map<string, { made: number; url?: string }>()).current;
  useEffect(() => {
    if (!takes) return;
    const next = Object.entries(takes).filter(([file, made]) => file.endsWith(".png") && has.get(file)?.made !== made);
    if (next.length === 0) return;
    for (const [file, made] of next) has.set(file, { ...has.get(file), made });
    void Promise.all(
      next.map(async ([file, made]) => {
        const blob = await filmApi.file(projectId, id, file).catch(() => undefined); // its place stays empty
        const kept = has.get(file);
        if (!blob || kept?.made !== made) return;
        if (kept.url) setTimeout(URL.revokeObjectURL, 1000, kept.url);
        kept.url = URL.createObjectURL(blob);
      }),
    ).then(() => setUrls(Object.fromEntries([...has].flatMap(([file, { url }]) => (url ? [[file.slice("shots/".length, -".png".length), url]] : [])))));
  }, [takes, projectId, id, has]);
  useEffect(
    () => () => {
      for (const { url } of has.values()) if (url) URL.revokeObjectURL(url);
      has.clear();
    },
    [has],
  );
  return urls;
}
