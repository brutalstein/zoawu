import { CaretLeft, CaretRight } from "@phosphor-icons/react";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from "react";
import { clamp } from "./eyeline";
import { held, hold, project, Springs } from "./motion";
import { Segments } from "./parts";

export interface SheetSpec {
  id: string;
  label: string;
  side: "left" | "right";
  width: number;
  children: ReactNode;
}

/** What the sheets leave free of the stage, once they rest. */
export interface Room {
  left: number;
  right: number;
  bottom: number;
}
const RoomContext = createContext<Room>({ left: 0, right: 0, bottom: 0 });
export const useRoom = () => useContext(RoomContext);

const NARROW = "(max-width: 860px)";
const GAP = 12;
const [LEAST, MOST] = [288, 620];

function useNarrow() {
  const [narrow, setNarrow] = useState(() => matchMedia(NARROW).matches);
  useEffect(() => {
    const query = matchMedia(NARROW);
    const change = () => setNarrow(query.matches);
    query.addEventListener("change", change);
    return () => query.removeEventListener("change", change);
  }, []);
  return narrow;
}

function kept(key: string, plain: number): number {
  const value = Number(localStorage.getItem(key) ?? NaN);
  return Number.isFinite(value) ? value : plain;
}

/**
 * One work place: a stage that fills the window, and sheets of glass over it.
 * The sheets say on every frame how much they cover (`--left`, `--right`, `--bottom`), so that what
 * stands on the stage stays in the middle of what is free while a hand still moves them.
 */
export function Workspace(props: { name: string; sheets: SheetSpec[]; shelf?: ReactNode; children: ReactNode }) {
  const root = useRef<HTMLDivElement>(null);
  const narrow = useNarrow();
  const [room, setRoom] = useState<Room>({ left: 0, right: 0, bottom: 0 });
  const cover = useCallback((side: keyof Room, px: number, resting: boolean) => {
    root.current?.style.setProperty(`--${side}`, `${px}px`);
    if (resting) setRoom((r) => (Math.abs(r[side] - px) < 0.5 ? r : { ...r, [side]: px }));
  }, []);
  const store = `zoawu.sheet.${props.name}`;
  return (
    <div
      ref={root}
      className={`workspace ${props.name}`}
      data-shelf={props.shelf ? "" : undefined}
      style={{
        ["--left" as string]: `${room.left}px`,
        ["--right" as string]: `${room.right}px`,
        ["--bottom" as string]: `${room.bottom}px`,
        ["--sunk" as string]: `${room.bottom}px`,
        ["--over" as string]: `${Math.abs(room.left - room.right)}px`,
      }}
    >
      <RoomContext.Provider value={room}>
        {props.children}
        {props.shelf && <div className="shelf">{props.shelf}</div>}
        {narrow
          ? props.sheets.length > 0 && <BottomSheet store={store} sheets={props.sheets} cover={cover} />
          : props.sheets.map((sheet) => <SideSheet key={sheet.id} store={`${store}.${sheet.id}`} sheet={sheet} cover={cover} />)}
      </RoomContext.Provider>
    </div>
  );
}

type Cover = (side: keyof Room, px: number, resting: boolean) => void;

/** Its inner edge is a handle: wider, narrower, and past the narrowest off to the side it came from. */
function SideSheet({ sheet, store, cover }: { sheet: SheetSpec; store: string; cover: Cover }) {
  const { side } = sheet;
  const panel = useRef<HTMLElement>(null);
  const grip = useRef<HTMLButtonElement>(null);
  const [tucked, setTucked] = useState(() => kept(store, sheet.width) === 0);
  const outward = side === "right" ? 1 : -1;
  const open = useRef(kept(`${store}.open`, sheet.width));

  const width = useMemo(() => {
    const show = ({ w }: { w: number }, resting: boolean) => {
      const element = panel.current;
      if (!element) return;
      const least = Math.min(LEAST, sheet.width);
      const gone = Math.max(0, least - w) * ((least + GAP) / least);
      element.style.width = `${Math.max(least, w)}px`;
      element.style.transform = gone ? `translateX(${gone * outward}px)` : "";
      element.style.visibility = w > 0.5 ? "visible" : "hidden";
      cover(side, Math.max(0, w) + Math.min(GAP, Math.max(0, w)), resting);
      if (!resting) return;
      setTucked(w < 1);
      localStorage.setItem(store, String(Math.round(w)));
      if (w >= least) localStorage.setItem(`${store}.open`, String(Math.round((open.current = w))));
    };
    return new Springs({ w: kept(store, sheet.width) }, show);
  }, []);
  useLayoutEffect(() => {
    width.set({ w: Math.min(width.value.w, innerWidth - 320) }, true);
    return () => {
      width.stop();
      cover(side, 0, true);
    };
  }, []);

  const toggle = () => {
    const out = width.value.w < 1 || tucked;
    setTucked(!out);
    width.to({ w: out ? open.current : 0 }, { response: 0.4 });
  };
  function down(event: PointerEvent<HTMLButtonElement>) {
    if (event.button !== 0) return;
    const from = width.value.w;
    const most = Math.min(MOST, innerWidth - 340);
    width.stop();
    grip.current!.dataset.held = "";
    hold(event, event.currentTarget, {
      move: (dx) => width.set({ w: Math.max(0, held(from - dx * outward, 0, most, 90)) }),
      end: (speed) => {
        const v = -speed.x * outward;
        const w = width.value.w;
        const goal = w + project(v) < LEAST * 0.62 ? 0 : clamp(w, Math.min(LEAST, sheet.width), most);
        setTucked(goal === 0);
        width.to({ w: goal }, { velocity: { w: v }, damping: Math.abs(v) > 300 ? 0.86 : 1, response: 0.34 });
      },
      tap: toggle,
      over: () => delete grip.current?.dataset.held,
    });
  }
  function key(event: KeyboardEvent) {
    const by = { ArrowLeft: outward, ArrowRight: -outward }[event.key];
    if (!by || tucked) return;
    event.preventDefault();
    width.to({ w: clamp(width.value.w + by * 40, Math.min(LEAST, sheet.width), MOST) });
  }
  // A click that comes with a pointer was followed already; the keyboard has none.
  const Arrow = (side === "right") === tucked ? CaretLeft : CaretRight;
  return (
    <>
      <section ref={panel} id={`sheet-${sheet.id}`} className={`sheet glass ${side}`} aria-label={sheet.label} inert={tucked}>
        {sheet.children}
      </section>
      <button
        ref={grip}
        type="button"
        className={`grip ${side}`}
        data-tucked={tucked || undefined}
        aria-expanded={!tucked}
        aria-controls={`sheet-${sheet.id}`}
        aria-label={`${tucked ? "Show" : "Hide"} ${sheet.label}. Arrow keys change its width.`}
        title={tucked ? `Show ${sheet.label.toLowerCase()}` : "Drag to resize, click to hide"}
        onPointerDown={down}
        onKeyDown={key}
        onClick={(e) => e.detail === 0 && toggle()}
      >
        <i aria-hidden />
        <Arrow aria-hidden weight="bold" />
      </button>
    </>
  );
}

/** On a small screen all sheets share one that is pulled up from below. */
function BottomSheet({ sheets, store, cover }: { sheets: SheetSpec[]; store: string; cover: Cover }) {
  const panel = useRef<HTMLElement>(null);
  const [active, setActive] = useState(sheets.at(-1)!.id);
  const sheet = sheets.find((s) => s.id === active) ?? sheets[0]!;
  const stops = () => [64, Math.round(innerHeight * 0.46), innerHeight - 136];
  const height = useMemo(
    () =>
      new Springs({ h: 0 }, ({ h }, resting) => {
        if (!panel.current) return;
        const full = stops()[2]!;
        panel.current.style.height = `${Math.max(full, h)}px`;
        panel.current.style.transform = `translateY(${Math.max(0, full - h)}px)`;
        panel.current.style.setProperty("--below", `${Math.max(0, full - h)}px`);
        cover("bottom", Math.min(h, innerHeight * 0.46), resting);
        if (resting) localStorage.setItem(store, String(stops().indexOf(Math.round(h))));
      }),
    [],
  );
  useLayoutEffect(() => {
    const settle = () => height.set({ h: stops()[clamp(kept(store, 1), 0, 2)]! }, true);
    settle();
    addEventListener("resize", settle);
    return () => {
      removeEventListener("resize", settle);
      height.stop();
      cover("bottom", 0, true);
    };
  }, []);
  const step = (from: number) => {
    const [low, half, full] = stops() as [number, number, number];
    height.to({ h: from < half - 2 ? half : from < full - 2 ? full : low }, { response: 0.4 });
  };
  function down(event: PointerEvent) {
    const from = height.value.h;
    height.stop();
    hold(event, event.currentTarget, {
      move: (_dx, dy) => height.set({ h: held(from - dy, 64, stops()[2]!, 60) }),
      end: (speed) => {
        const reach = height.value.h + project(-speed.y);
        const goal = stops().reduce((a, b) => (Math.abs(b - reach) < Math.abs(a - reach) ? b : a));
        height.to({ h: goal }, { velocity: { h: -speed.y }, damping: 0.84, response: 0.34 });
      },
      tap: () => step(from),
    });
  }
  return (
    <section ref={panel} className="sheet glass bottom" aria-label={sheet.label}>
      <div className="sheet-pull" onPointerDown={down}>
        <button type="button" aria-label="Height of the panel" onClick={(e) => e.detail === 0 && step(height.value.h)} />
        {sheets.length > 1 ? (
          <div onPointerDown={(e) => e.stopPropagation()}>
            <Segments label="Panel" options={sheets.map((s) => [s.id, s.label] as const)} value={sheet.id} onChange={setActive} />
          </div>
        ) : (
          <strong>{sheet.label}</strong>
        )}
      </div>
      {sheet.children}
    </section>
  );
}

/** What fills the stage from edge to edge, and yet has its middle in the middle of the free part. */
export function Backdrop(props: { children: ReactNode; className?: string }) {
  return <div className={`backdrop ${props.className ?? ""}`}>{props.children}</div>;
}
