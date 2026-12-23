import { DotsThree, X, type Icon } from "@phosphor-icons/react";
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import { trashApi, type Thing } from "./api";
import { clamp } from "./eyeline";
import { Island } from "./parts";

/** One thing that can be done. `keys`: what does the same from the keyboard. */
export interface Act {
  label: string;
  icon: Icon;
  do: () => unknown;
  keys?: string | undefined;
  off?: boolean | undefined;
  /** Takes something away. It stands last, behind a line. */
  removes?: boolean | undefined;
}
export type Acts = ReadonlyArray<Act | false | null | undefined>;

interface Asked {
  title: string;
  acts: Act[];
  x: number;
  y: number;
}
let show: ((asked: Asked) => void) | undefined;
let say: ((next: (told: Told | undefined) => Told | undefined) => void) | undefined;
let ask: ((question: Question) => void) | undefined;

/** Opens the menu of something at a point of the window. */
export function openMenu(title: string, acts: Acts, x: number, y: number) {
  const real = acts.filter((act): act is Act => Boolean(act));
  if (real.length > 0) show?.({ title, acts: [...real.filter((a) => !a.removes), ...real.filter((a) => a.removes)], x, y });
}

/** What the right mouse button, a long press or the menu key open on something. Text fields keep the menu of the browser. */
export const menu = (title: string, acts: () => Acts) => ({
  onContextMenu(event: MouseEvent) {
    if ((event.target as Element).closest("input:not([type=range]):not([type=radio]), textarea")) return;
    event.preventDefault();
    event.stopPropagation();
    // The menu key has no place of its own.
    const box = event.currentTarget.getBoundingClientRect();
    const keyed = event.button !== 2;
    openMenu(title, acts(), keyed ? box.left + Math.min(24, box.width / 2) : event.clientX, keyed ? box.top + Math.min(24, box.height / 2) : event.clientY);
  },
});

/** The same menu for a hand that does not know of the right button. */
export function More({ title, acts, off }: { title: string; acts: () => Acts; off?: boolean }) {
  return (
    <button
      type="button"
      className={`btn icon more${off ? " off" : ""}`}
      aria-haspopup="menu"
      aria-label={`More for ${title}`}
      title="More"
      onClick={(e) => {
        const box = e.currentTarget.getBoundingClientRect();
        openMenu(title, acts(), box.left, box.bottom + 6);
      }}
    >
      <DotsThree aria-hidden weight="bold" />
    </button>
  );
}

function MenuSheet() {
  const [asked, setAsked] = useState<Asked>();
  const sheet = useRef<HTMLDivElement>(null);
  show = setAsked;
  useLayoutEffect(() => {
    const element = sheet.current;
    if (!element || !asked) return;
    element.showPopover();
    const { offsetWidth: w, offsetHeight: h } = element;
    const [left, top] = [clamp(asked.x, 8, innerWidth - w - 8), asked.y + h > innerHeight - 8 ? Math.max(8, asked.y - h) : asked.y];
    // It grows out of the point that was pressed.
    Object.assign(element.style, { left: `${left}px`, top: `${top}px`, transformOrigin: `${asked.x - left}px ${asked.y - top}px` });
    element.querySelector<HTMLElement>("button:not(:disabled)")?.focus({ preventScroll: true });
  }, [asked]);
  const step = (event: KeyboardEvent) => {
    const all = [...sheet.current!.querySelectorAll<HTMLElement>("button:not(:disabled)")];
    const at = all.indexOf(document.activeElement as HTMLElement);
    const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: all.length - 1 }[event.key];
    if (event.key === "Tab") sheet.current!.hidePopover();
    if (to === undefined) return;
    event.preventDefault();
    all.at(to % all.length)?.focus();
  };
  return (
    <div ref={sheet} popover="auto" role="menu" aria-label={asked?.title} className="menu" onKeyDown={step} onContextMenu={(e) => e.preventDefault()}>
      <strong>{asked?.title}</strong>
      {asked?.acts.map((act, i) => (
        <button
          key={act.label}
          type="button"
          role="menuitem"
          disabled={act.off}
          data-removes={act.removes || undefined}
          data-first={(act.removes && !asked.acts[i - 1]?.removes && i > 0) || undefined}
          onClick={() => {
            sheet.current?.hidePopover();
            act.do();
          }}
        >
          <act.icon aria-hidden />
          <span>{act.label}</span>
          {act.keys && <kbd>{act.keys}</kbd>}
        </button>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------- what is said about it

interface Told {
  text: string;
  bad?: boolean;
  undo?: (() => unknown) | undefined;
  /** Another thing to do than to undo it. */
  yes?: string;
  /** It is no news any more when `settled` is called with the same word. By itself, that is its text. */
  about?: string;
}
/** Says something in the one place for it, with the way back when there is one. */
export const tell = (told: Told) => say?.(() => ({ about: told.text, ...told }));
export const settled = (about: string) => say?.((told) => (told?.about === about ? undefined : told));
export const complain = (error: unknown) => tell({ text: error instanceof Error ? error.message : String(error), bad: true });

const STAYS_MS = 12_000;

export function Notice() {
  const [told, setTold] = useState<Told>();
  const [held, setHeld] = useState(false);
  say = setTold;
  useEffect(() => {
    if (!told || told.bad || told.yes || held) return;
    const timer = setTimeout(() => setTold(undefined), STAYS_MS);
    return () => clearTimeout(timer);
  }, [told, held]);
  return (
    <div className="notice" onPointerEnter={() => setHeld(true)} onPointerLeave={() => setHeld(false)}>
      <Island tone={told?.bad ? "bad" : undefined} alert={told?.bad ?? false}>
        {told && (
          <>
            <span>{told.text}</span>
            {told.undo && (
              <button
                type="button"
                className="btn"
                onClick={() => {
                  setTold(undefined);
                  void Promise.resolve(told.undo!()).catch(complain);
                }}
              >
                {told.yes ?? "Undo"}
              </button>
            )}
            <button type="button" className="btn icon" aria-label="Dismiss" onClick={() => setTold(undefined)}>
              <X aria-hidden />
            </button>
          </>
        )}
      </Island>
    </div>
  );
}

/** Takes something out of the game. `after` looks again at what there is, now and when it is brought back. */
export async function discard(projectId: string, thing: Thing, after: () => unknown, back?: () => unknown) {
  try {
    const { removed, note } = await trashApi.put(projectId, thing);
    await after();
    tell({
      text: `${removed.name} is removed. ${note ?? ""}`.trim(),
      undo: async () => {
        await trashApi.back(projectId, removed.id);
        await (back ?? after)();
      },
    });
  } catch (error) {
    complain(error);
  }
}

// ---------------------------------------------------------------- questions

interface Question {
  title: string;
  /** With a field: a new name for something. */
  value?: string;
  text?: string;
  yes: string;
  done: (value: string) => unknown;
}
export const askName = (title: string, value: string, done: (name: string) => unknown) => ask?.({ title, value, yes: "Rename", done: (name) => name.trim() && name.trim() !== value && done(name.trim()) });
/** Only for what cannot be taken back. */
export const askSure = (title: string, text: string, yes: string, done: () => unknown) => ask?.({ title, text, yes, done });

function Asking() {
  const [question, setQuestion] = useState<Question>();
  const dialog = useRef<HTMLDialogElement>(null);
  ask = setQuestion;
  useEffect(() => {
    if (question) dialog.current?.showModal();
  }, [question]);
  return (
    <dialog ref={dialog} className="glass" aria-labelledby="asking" onClose={() => setQuestion(undefined)}>
      {question && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            dialog.current?.close();
            void Promise.resolve(question.done(String(new FormData(e.currentTarget).get("name") ?? ""))).catch(complain);
          }}
        >
          <h2 id="asking">{question.title}</h2>
          {question.text && <p>{question.text}</p>}
          {question.value !== undefined && (
            <label className="field">
              <span>Name</span>
              <input name="name" required maxLength={60} autoComplete="off" autoFocus defaultValue={question.value} onFocus={(e) => e.currentTarget.select()} />
            </label>
          )}
          <div className="actions">
            <button type="button" className="btn" onClick={() => dialog.current?.close()}>
              Cancel
            </button>
            <button type="submit" className={question.value === undefined ? "btn bad" : "btn primary"}>
              {question.yes}
            </button>
          </div>
        </form>
      )}
    </dialog>
  );
}

/** Stands once in the page: the menu, the notice and the question that every room uses. */
export function Voices() {
  return (
    <>
      <Notice />
      <MenuSheet />
      <Asking />
    </>
  );
}
