import type { AssetRevision } from "@zoawu/contracts";
import { Cube, type Icon } from "@phosphor-icons/react";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { loadArtifact } from "./api";
import { clamp } from "./eyeline";
import { held, hold, rubberband, Springs } from "./motion";

export function latestRevisions(assets: AssetRevision[]): AssetRevision[] {
  const latest = new Map<string, AssetRevision>();
  for (const asset of assets) {
    const current = latest.get(asset.asset_id);
    if (!current || asset.revision > current.revision) latest.set(asset.asset_id, asset);
  }
  return [...latest.values()].sort((a, b) => b.created_at.localeCompare(a.created_at));
}

export function formatBytes(bytes: number): string {
  return bytes >= 1_000_000 ? `${(bytes / 1_000_000).toFixed(1)} MB` : `${Math.round(bytes / 1000)} KB`;
}

/** Object URL for a stored file, or undefined until it has loaded. */
function useArtifactUrl(hash: string | undefined, type: string): string | undefined {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    if (!hash) return;
    let objectUrl: string | undefined;
    let stale = false;
    loadArtifact(hash)
      .then((bytes) => {
        if (stale) return;
        objectUrl = URL.createObjectURL(new Blob([bytes], { type }));
        setUrl(objectUrl);
      })
      .catch(() => undefined); // the placeholder stays
    return () => {
      stale = true;
      setUrl(undefined);
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [hash, type]);
  return url;
}

export function Recording({ hash }: { hash: string }) {
  const url = useArtifactUrl(hash, "audio/wav");
  return url ? <audio controls src={url} aria-label="Sound of the playthrough" /> : null;
}

export function Frame({ hash, alt }: { hash: string; alt: string }) {
  const url = useArtifactUrl(hash, "image/png");
  return url ? <img src={url} alt={alt} width={1600} height={900} /> : <span className="thumb-empty" />;
}

export function Thumb({ asset, size }: { asset: AssetRevision; size: number }) {
  const url = useArtifactUrl(asset.preview_hash, "image/webp");
  return url ? (
    <img src={url} alt="" width={size} height={size} />
  ) : (
    <span className="thumb-empty" style={{ width: size, height: size }}>
      <Cube aria-hidden />
    </span>
  );
}

/** What a lamp of 1800 to 12000 K looks like. */
export const WARMTH = "linear-gradient(90deg, #ff9a3c, #ffd2a1 26%, #fff4e8 46%, #dbe6ff 70%, #b4ccff)";

/** The light behind the chosen one (`data-on`). It glides there, and turns around on the way when asked to. */
export function useThumb<T extends HTMLElement>(chosen: unknown) {
  const host = useRef<T>(null);
  const springs = useRef<Springs<"x" | "w">>(undefined);
  springs.current ??= new Springs({ x: 0, w: 0 }, ({ x, w }) => {
    host.current?.style.setProperty("--x", `${x}px`);
    host.current?.style.setProperty("--w", `${w}px`);
  });
  const place = useCallback((jump: boolean) => {
    const on = host.current?.querySelector<HTMLElement>("[data-on]");
    const s = springs.current!;
    if (!on) return s.set({ x: 0, w: 0 });
    const to = { x: on.offsetLeft, w: on.offsetWidth };
    if (jump || s.value.w === 0) s.set(to);
    else s.to(to, { response: 0.32 });
  }, []);
  useLayoutEffect(() => place(false), [chosen]);
  useEffect(() => {
    const watch = new ResizeObserver(() => place(true));
    watch.observe(host.current!);
    return () => watch.disconnect();
  }, []);
  return { host, springs: springs.current, place };
}

/** Native radios, so arrow keys and focus work without extra code. The thumb can be dragged as well. */
export function Segments<T extends string | number>(props: {
  label?: string;
  labelledBy?: string;
  options: ReadonlyArray<readonly [T, string]>;
  value: T;
  onChange: (value: T) => void;
}) {
  const group = props.label ?? props.labelledBy;
  const { host, springs, place } = useThumb<HTMLDivElement>(`${props.value}|${props.options.map(([, l]) => l).join("|")}`);

  function down(event: ReactPointerEvent) {
    const element = host.current!;
    const { x, w } = springs.value;
    const grabbed = event.clientX - element.getBoundingClientRect().left;
    if (event.button !== 0 || grabbed < x || grabbed > x + w) return;
    hold(event, element, {
      move: (dx) => springs.to({ x: held(x + dx, 0, element.clientWidth - w, 24) }, { response: 0.12 }),
      end: () => {
        const middle = springs.value.x + springs.value.w / 2;
        const labels = [...element.querySelectorAll("label")];
        const far = labels.map((l) => Math.abs(l.offsetLeft + l.offsetWidth / 2 - middle));
        const next = props.options[far.indexOf(Math.min(...far))]?.[0];
        if (next === undefined || next === props.value) place(false);
        else props.onChange(next);
      },
    });
  }
  return (
    <div ref={host} className="segments" role="radiogroup" aria-label={props.label} aria-labelledby={props.labelledBy} onPointerDown={down}>
      {props.options.map(([id, label]) => (
        <label key={id} data-on={props.value === id || undefined}>
          <input type="radio" name={group} checked={props.value === id} onChange={() => props.onChange(id)} />
          <span>{label}</span>
        </label>
      ))}
    </div>
  );
}

interface Measure {
  label: string;
  min: number;
  max: number;
  step: number;
  value: number;
  shown: string;
}
const onStep = ({ min, max, step }: Measure, n: number) => clamp(Number((min + Math.round((n - min) / step) * step).toFixed(6)), min, max);

/** For keys and screen readers: what a hand does on the row, the native slider does underneath. */
function Range(props: Measure & { onChange: (value: number) => void }) {
  return (
    <input
      type="range"
      aria-label={props.label}
      name={props.label.toLowerCase()}
      min={props.min}
      max={props.max}
      step={props.step}
      value={props.value}
      aria-valuetext={props.shown}
      onChange={(e) => props.onChange(Number(e.target.value))}
    />
  );
}

/** The whole row is the handle. It moves with the hand from where it was taken; Shift makes it ten times finer. */
export function Slider(props: Measure & { onChange: (value: number) => void; paint?: string; icon?: Icon }) {
  const row = useRef<HTMLDivElement>(null);
  const latest = useRef(props);
  latest.current = props;
  const send = (n: number) => {
    const next = onStep(latest.current, n);
    if (next !== latest.current.value) latest.current.onChange(next);
  };
  const stretch = useRef<Springs<"s">>(undefined);
  stretch.current ??= new Springs({ s: 0 }, ({ s }) => row.current?.style.setProperty("--stretch", String(s / (row.current.clientWidth || 1))));
  const glide = useRef<Springs<"v">>(undefined);
  glide.current ??= new Springs({ v: 0 }, ({ v }) => send(v), 1e-4);

  function down(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || event.currentTarget.querySelector("input")?.disabled) return;
    const element = event.currentTarget;
    const { min, max } = props;
    const width = element.clientWidth;
    glide.current!.stop();
    element.querySelector("input")?.focus({ preventScroll: true });
    element.dataset.held = "";
    const from = { dx: 0, value: props.value, fine: false };
    let raw = props.value;
    hold(
      event,
      element,
      {
        move(dx, _dy, e) {
          if (e.shiftKey !== from.fine) Object.assign(from, { dx, value: clamp(raw, min, max), fine: e.shiftKey });
          raw = from.value + ((dx - from.dx) / width) * (max - min) * (from.fine ? 0.1 : 1);
          const past = raw - clamp(raw, min, max);
          stretch.current!.set({ s: rubberband((past / (max - min)) * width, 26) });
          send(raw);
        },
        end: () => stretch.current!.to({ s: 0 }, { damping: 0.7, response: 0.34 }),
        tap(e) {
          const box = element.getBoundingClientRect();
          glide.current!.set({ v: props.value });
          glide.current!.to({ v: onStep(props, min + ((e.clientX - box.left) / box.width) * (max - min)) }, { response: 0.28 });
        },
        over: () => delete element.dataset.held,
      },
      2,
    );
  }
  const share = clamp((props.value - props.min) / (props.max - props.min), 0, 1);
  return (
    <div
      ref={row}
      className="slider"
      data-paint={props.paint ? "" : undefined}
      style={{ ["--share" as string]: share, ...(props.paint && { ["--paint" as string]: props.paint }) }}
      onPointerDown={down}
      onMouseDown={(e) => e.preventDefault()}
    >
      <Range {...props} onChange={props.onChange} />
      <span aria-hidden>
        {props.icon && <props.icon />}
        {props.label}
      </span>
      <output aria-hidden>{props.shown}</output>
    </div>
  );
}

/** Two measures that belong together, on one field: X from left to right, Y from top to bottom. */
export function Pad(props: { label: string; x: Measure; y: Measure; paint: string; onChange: (x: number, y: number, along: "x" | "y" | "both") => void }) {
  const latest = useRef(props);
  latest.current = props;
  const field = useRef<HTMLDivElement>(null);
  const share = (m: Measure) => (m.value - m.min) / (m.max - m.min);
  const send = (x: number, y: number) => {
    const now = latest.current;
    const next = [onStep(now.x, now.x.min + x * (now.x.max - now.x.min)), onStep(now.y, now.y.min + y * (now.y.max - now.y.min))] as const;
    if (next[0] !== now.x.value || next[1] !== now.y.value) now.onChange(...next, "both");
  };
  const puck = useRef<Springs<"x" | "y">>(undefined);
  puck.current ??= new Springs({ x: 0, y: 0 }, ({ x, y }, resting) => {
    field.current?.style.setProperty("--px", String(x));
    field.current?.style.setProperty("--py", String(y));
    if (resting && field.current) delete field.current.dataset.held;
    send(clamp(x, 0, 1), clamp(y, 0, 1));
  }, 1e-4);
  function down(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || event.currentTarget.querySelector("input")?.disabled) return;
    const element = event.currentTarget;
    const { width, height, left, top } = element.getBoundingClientRect();
    const from = { x: share(props.x), y: share(props.y) };
    element.dataset.held = "";
    puck.current!.set(from);
    hold(
      event,
      element,
      {
        move: (dx, dy) => puck.current!.set({ x: held(from.x + dx / width, 0, 1, 0.08), y: held(from.y + dy / height, 0, 1, 0.12) }),
        end: () => puck.current!.to({ x: clamp(puck.current!.value.x, 0, 1), y: clamp(puck.current!.value.y, 0, 1) }, { damping: 0.75, response: 0.3 }),
        tap: (e) => puck.current!.to({ x: clamp((e.clientX - left) / width, 0, 1), y: clamp((e.clientY - top) / height, 0, 1) }, { response: 0.28 }),
      },
      2,
    );
  }
  return (
    <div
      ref={field}
      className="pad"
      role="group"
      aria-label={props.label}
      style={{ background: props.paint, ["--x" as string]: share(props.x), ["--y" as string]: share(props.y) }}
      onPointerDown={down}
    >
      <Range {...props.x} onChange={(x) => props.onChange(x, props.y.value, "x")} />
      <Range {...props.y} onChange={(y) => props.onChange(props.x.value, y, "y")} />
      <i aria-hidden />
    </div>
  );
}

/** What is going on, in one place. It grows and shrinks with what it has to say, and goes when there is nothing. */
export function Island(props: { children?: ReactNode; tone?: "bad" | undefined; busy?: boolean; alert?: boolean }) {
  const outer = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  const said = useRef<ReactNode>(null);
  if (props.children) said.current = props.children;
  const size = useRef<Springs<"w" | "h">>(undefined);
  size.current ??= new Springs({ w: 0, h: 0 }, ({ w, h }) => Object.assign(outer.current?.style ?? {}, { width: `${w}px`, height: `${h}px` }));
  useEffect(() => {
    const element = inner.current!;
    const watch = new ResizeObserver(() => {
      const to = { w: element.offsetWidth, h: element.offsetHeight };
      if (size.current!.value.w === 0) size.current!.set(to);
      else size.current!.to(to, { damping: 0.86, response: 0.36 });
    });
    watch.observe(element);
    return () => watch.disconnect();
  }, []);
  return (
    <div ref={outer} className="island glass" data-gone={!props.children || undefined} data-tone={props.tone} role={props.alert ? "alert" : "status"}>
      {/* What it said last stays while it fades, and nobody can press it any more. */}
      <div ref={inner} inert={!props.children}>
        {props.busy && <span className="pulse" aria-hidden />}
        {said.current}
      </div>
    </div>
  );
}

/** A dialog grows out of the button that asked for it, and goes back into it. */
export function openFrom(dialog: HTMLDialogElement | null, trigger: Element) {
  if (!dialog) return;
  dialog.showModal();
  const { left, top, width, height } = trigger.getBoundingClientRect();
  const x = left + width / 2 - (innerWidth - dialog.offsetWidth) / 2;
  const y = top + height / 2 - (innerHeight - dialog.offsetHeight) / 2;
  dialog.style.transformOrigin = `${x}px ${y}px`;
}

/** Text that counts when it is finished. Left empty, it is again what it was. */
export function Writing(props: { value: string; rows: number; max: number; name?: string; onDone: (value: string) => void }) {
  const [draft, setDraft] = useState(props.value);
  useEffect(() => setDraft(props.value), [props.value]);
  const field = {
    name: props.name,
    maxLength: props.max,
    value: draft,
    onChange: (e: { target: { value: string } }) => setDraft(e.target.value),
    onBlur: () => (draft.trim() && draft !== props.value ? props.onDone(draft.trim()) : setDraft(props.value)),
  };
  return props.rows > 1 ? <textarea rows={props.rows} {...field} /> : <input autoComplete="off" {...field} onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()} />;
}
