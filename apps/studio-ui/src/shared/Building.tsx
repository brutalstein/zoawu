import { Check, Circle, Stop, Warning } from "@phosphor-icons/react";
import type { CSSProperties } from "react";
import { clock, howFar, sayLeft, type Step } from "./howfar";
import { useSeconds } from "./Wait";

const rule = (seconds: number) => (seconds < 60 ? "under a minute" : `about ${Math.round(seconds / 60)} min`);

/** The game while it is made: what is done now, by whom, what is done already, what follows, and how far it is. */
export function Building(props: { title: string; by?: string | undefined; steps: readonly Step[]; /** What the tool at work said, the newest last. */ lines?: readonly string[]; stop?: (() => void) | undefined }) {
  const { steps, lines = [] } = props;
  const at = useSeconds();
  const now = steps.filter((s) => s.is === "now");
  const [first] = now;
  const percent = howFar(steps, at);
  const heard = lines.slice(-3);
  return (
    <section className="building" aria-label="The game is being made" style={{ "--percent": percent } as CSSProperties}>
      <span className="dots" aria-hidden />
      <div className="building-ring" role="progressbar" aria-label="About how far it is" aria-valuenow={percent}>
        <strong aria-hidden />
        <small>about</small>
      </div>
      <div className="building-now">
        <small>{props.title}</small>
        <h2 key={first?.label} role="status">
          {first?.label ?? "Gets ready"}
          {now.length > 1 && ` and ${now.length - 1} more`}
        </h2>
        <p>
          {first?.note ?? (props.by ? `${props.by} is at work` : "Zoawu is at work")}
        </p>
        <div className="building-told" aria-hidden>
          <span>{steps.filter((s) => s.is === "done").length} of {steps.length} steps done</span>
          <span>{sayLeft(steps, at)}</span>
        </div>
        <ul aria-hidden={heard.length === 0 || undefined}>
          {heard.map((line, i) => (
            <li key={`${lines.length - heard.length + i}-${line}`}>{line}</li>
          ))}
        </ul>
        {props.stop && (
          <button type="button" className="btn" onClick={props.stop}>
            <Stop aria-hidden weight="fill" /> Stop
          </button>
        )}
      </div>
      <ol>
        {steps.map((s) => (
          <li key={s.id} data-is={s.is} aria-current={s.is === "now" ? "step" : undefined}>
            {s.is === "done" ? <Check aria-hidden weight="bold" /> : s.is === "bad" ? <Warning aria-hidden weight="fill" /> : s.is === "now" ? <span className="pulse" aria-hidden /> : <Circle aria-hidden />}
            {s.label}
            {s.is === "now" && s.since !== undefined && <small aria-hidden>{clock(Math.max(0, (at - s.since) / 1000))}, as a rule {rule(s.usual)}</small>}
            {s.is === "later" && <small>{rule(s.usual)}</small>}
          </li>
        ))}
      </ol>
    </section>
  );
}
