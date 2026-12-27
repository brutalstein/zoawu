import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { askModels, leaveModels, modelCanvas, tellModels, type ViewMode } from "./studio3d";

export type { ViewMode };

export interface ViewerHandle {
  resetCamera(): void;
  snapshot(): Promise<Blob | undefined>;
}

interface ViewerProps {
  /** Changes when a different model should load. */
  modelKey: string;
  load: () => Promise<ArrayBuffer>;
  mode: ViewMode;
  spin: boolean;
  grid: boolean;
  /** The move of its skeleton that it shows. */
  move?: string | undefined;
  /** Live stretch for the kit preview, in glTF axes. */
  stretch?: [number, number, number];
  label: string;
  onError: (message: string) => void;
  handle: { current: ViewerHandle | null };
}

const TURN = 0.16;
const KEYS: Record<string, [around: number, over: number, nearer: number]> = {
  ArrowLeft: [-TURN, 0, 1],
  ArrowRight: [TURN, 0, 1],
  ArrowUp: [0, -TURN, 1],
  ArrowDown: [0, TURN, 1],
  "+": [0, 0, 0.88],
  "=": [0, 0, 0.88],
  "-": [0, 0, 1.14],
};

/** A model on its stage. The page holds the canvas and tells what a hand does on it; a worker reads the model and draws. */
export function Viewer(props: ViewerProps) {
  const { modelKey, mode, spin, grid, stretch, move, label } = props;
  const host = useRef<HTMLDivElement>(null);
  const latest = useRef(props);
  latest.current = props;
  /** Another canvas, after the first was lost. */
  const [again, setAgain] = useState(0);

  useEffect(() => {
    const element = host.current!;
    const canvas = modelCanvas(() => setAgain((n) => n + 1));
    element.append(canvas);
    latest.current.handle.current = { resetCamera: () => tellModels({ is: "reset" }), snapshot: () => askModels({ is: "snapshot" }) };
    const resize = new ResizeObserver(() => {
      const { clientWidth: width, clientHeight: height } = element;
      if (width && height) tellModels({ is: "size", width, height, sharp: Math.min(devicePixelRatio, 2) });
    });
    resize.observe(element);

    const end = new AbortController();
    const pass = (event: PointerEvent | WheelEvent) => {
      const { clientX, clientY, pageX, pageY, button, buttons, ctrlKey, metaKey, shiftKey } = event;
      const own = event instanceof WheelEvent ? { deltaY: event.deltaY, deltaMode: event.deltaMode } : { pointerId: event.pointerId, pointerType: event.pointerType };
      tellModels({ is: "hand", type: event.type, at: { clientX, clientY, pageX, pageY, button, buttons, ctrlKey, metaKey, shiftKey, ...own } });
    };
    const on = (type: "pointerdown" | "pointermove" | "pointerup" | "pointercancel" | "wheel" | "contextmenu", hear: (event: never) => void) =>
      element.addEventListener(type, hear as EventListener, { passive: false, signal: end.signal });
    on("pointerdown", (event: PointerEvent) => {
      element.setPointerCapture(event.pointerId);
      pass(event);
    });
    on("pointermove", (event: PointerEvent) => element.hasPointerCapture(event.pointerId) && pass(event));
    on("pointerup", pass);
    on("pointercancel", pass);
    on("wheel", (event: WheelEvent) => {
      event.preventDefault();
      pass(event);
    });
    on("contextmenu", (event: MouseEvent) => event.preventDefault());
    return () => {
      end.abort();
      resize.disconnect();
      leaveModels(canvas);
      latest.current.handle.current = null;
    };
  }, [again]);

  const [sx, sy, sz] = stretch ?? [1, 1, 1];
  useEffect(() => tellModels({ is: "look", mode, spin, grid, stretch: [sx, sy, sz], move }), [mode, spin, grid, sx, sy, sz, move, again]);

  useEffect(() => {
    let stale = false;
    latest.current
      .load()
      .then((glb) => (stale ? undefined : askModels({ is: "load", glb })))
      .catch((error: unknown) => stale || latest.current.onError(error instanceof Error ? error.message : String(error)));
    return () => {
      stale = true;
    };
  }, [modelKey, again]);

  const key = (event: KeyboardEvent) => {
    const turn = KEYS[event.key];
    if (!turn || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    tellModels({ is: "turn", around: turn[0], over: turn[1], nearer: turn[2] });
  };
  return <div ref={host} className="viewer" role="application" tabIndex={0} aria-label={`${label}. Arrow keys turn it, plus and minus go nearer and farther.`} onKeyDown={key} />;
}
