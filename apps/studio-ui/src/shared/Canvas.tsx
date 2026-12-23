import { CornersOut } from "@phosphor-icons/react";
import { useEffect, useRef, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { clamp } from "./eyeline";
import { hold, project, Springs } from "./motion";
import { useRoom } from "./Workspace";

const EDGE = 40;
const [NEAR, FAR] = [0.35, 1.6];

/** A drawing larger than the window, on a table that can be pushed, thrown and brought closer. */
export function Canvas(props: { width: number; height: number; label: string; onEmpty?: () => void; tools?: ReactNode; children: ReactNode }) {
  const table = useRef<HTMLDivElement>(null);
  const sheet = useRef<HTMLDivElement>(null);
  const room = useRoom();
  const latest = useRef({ ...props, room });
  latest.current = { ...props, room };
  const touched = useRef(false);

  const view = useRef<Springs<"x" | "y" | "k">>(undefined);
  view.current ??= new Springs({ x: 0, y: 0, k: 1 }, ({ x, y, k }) => {
    if (sheet.current) sheet.current.style.transform = `translate(${x}px, ${y}px) scale(${k})`;
  }, { x: 0.1, y: 0.1, k: 0.0005 });

  /** What is free of the table, the drawing in the middle of it, as near as it fits. */
  const fitted = () => {
    const { width, height, room } = latest.current;
    const { clientWidth, clientHeight } = table.current!;
    const top = 76;
    const [w, h] = [clientWidth - room.left - room.right - 2 * EDGE, clientHeight - top - Math.max(room.bottom, 84) - EDGE];
    const k = clamp(Math.min(w / width, h / height), NEAR, 1);
    // What does not fit even so begins at its beginning.
    return { k, x: room.left + EDGE + Math.max(0, (w - width * k) / 2), y: top + Math.max(0, (h - height * k) / 2) };
  };
  /** Never so far that the drawing is lost. */
  const near = ({ x, y, k }: { x: number; y: number; k: number }) => {
    const { width, height, room } = latest.current;
    const { clientWidth, clientHeight } = table.current!;
    return {
      k,
      x: clamp(x, room.left + 120 - width * k, clientWidth - room.right - 120),
      y: clamp(y, 140 - height * k, clientHeight - room.bottom - 120),
    };
  };
  useEffect(() => {
    if (!touched.current) view.current!.set(fitted());
    const watch = new ResizeObserver(() => !touched.current && view.current!.set(fitted()));
    watch.observe(table.current!);
    return () => watch.disconnect();
  }, [props.width, props.height, room]);

  useEffect(() => {
    const element = table.current!;
    let goal = view.current!.value;
    let at = 0;
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      touched.current = true;
      const s = view.current!;
      if (performance.now() - at > 200) goal = { ...s.value };
      at = performance.now();
      const box = element.getBoundingClientRect();
      if (event.shiftKey || (event.deltaX && !event.ctrlKey)) goal = near({ ...goal, x: goal.x - (event.deltaX || event.deltaY) });
      else {
        const k = clamp(goal.k * Math.exp(-event.deltaY * (event.ctrlKey ? 0.01 : 0.0014)), NEAR, FAR);
        const [px, py] = [event.clientX - box.left, event.clientY - box.top];
        goal = near({ k, x: px - ((px - goal.x) * k) / goal.k, y: py - ((py - goal.y) * k) / goal.k });
      }
      s.to(goal, { response: 0.22 });
    };
    element.addEventListener("wheel", wheel, { passive: false });
    return () => element.removeEventListener("wheel", wheel);
  }, []);

  function down(event: PointerEvent<HTMLDivElement>) {
    const on = (event.target as Element).closest("button");
    if (event.button !== 0 || (on && !on.matches(".pick"))) return;
    const s = view.current!;
    s.stop();
    const from = { ...s.value };
    const element = event.currentTarget;
    element.dataset.held = "";
    hold(event, element, {
      move: (dx, dy) => {
        touched.current = true;
        s.set({ x: from.x + dx, y: from.y + dy });
      },
      end: (speed) => {
        const { x, y, k } = s.value;
        const goal = near({ k, x: x + project(speed.x, 0.995), y: y + project(speed.y, 0.995) });
        s.to(goal, { velocity: { x: speed.x, y: speed.y }, response: 0.6 });
      },
      tap: () => on ?? props.onEmpty?.(),
      over: () => delete element.dataset.held,
    });
  }
  function key(event: KeyboardEvent) {
    const by = { ArrowLeft: [120, 0], ArrowRight: [-120, 0], ArrowUp: [0, 120], ArrowDown: [0, -120] }[event.key];
    if (!by || event.target !== event.currentTarget) return;
    event.preventDefault();
    touched.current = true;
    const { x, y, k } = view.current!.value;
    view.current!.to(near({ k, x: x + by[0]!, y: y + by[1]! }));
  }
  /** What gets the focus comes into view, as in a page that scrolls. */
  function seen(event: React.FocusEvent) {
    table.current!.scrollTo(0, 0);
    if (event.target === event.currentTarget || !(event.target as Element).matches(":focus-visible")) return;
    const box = event.target.getBoundingClientRect();
    const all = table.current!.getBoundingClientRect();
    const { x, y, k } = view.current!.value;
    const [left, right] = [all.left + room.left + EDGE, all.right - room.right - EDGE];
    const [top, bottom] = [all.top + 90, all.bottom - 110];
    const dx = box.left < left ? left - box.left : box.right > right ? right - box.right : 0;
    const dy = box.top < top ? top - box.top : box.bottom > bottom ? bottom - box.bottom : 0;
    if (dx || dy) view.current!.to({ k, x: x + dx, y: y + dy });
  }
  return (
    <>
      <div ref={table} className="canvas" tabIndex={0} role="region" aria-label={props.label} onPointerDown={down} onKeyDown={key} onFocus={seen}>
        <div ref={sheet} style={{ width: props.width, height: props.height }}>
          {props.children}
        </div>
      </div>
      <div className="stage-bar glass">
        {props.tools}
        <button
          type="button"
          className="btn icon"
          aria-label="Show all of it"
          title="Show all of it"
          onClick={() => {
            touched.current = false;
            view.current!.to(fitted(), { response: 0.45 });
          }}
        >
          <CornersOut aria-hidden />
        </button>
      </div>
    </>
  );
}
