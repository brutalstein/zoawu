import type { Icon } from "@phosphor-icons/react";
import type { KeyboardEvent } from "react";
import { useThumb } from "./parts";

/** The parts of a sheet. `name` is also the id of the panel that they show. */
export function Tabs<T extends string>(props: {
  name: string;
  label: string;
  tabs: ReadonlyArray<readonly [id: T, label: string, icon: Icon, ...rest: unknown[]]>;
  value: T;
  onChange: (value: T) => void;
}) {
  const { name, tabs, value } = props;
  const { host } = useThumb<HTMLDivElement>(value);
  function key(event: KeyboardEvent) {
    const at = tabs.findIndex(([t]) => t === value);
    const to = { ArrowLeft: at - 1, ArrowRight: at + 1, Home: 0, End: -1 }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    const next = tabs.at(to % tabs.length)![0];
    props.onChange(next);
    document.getElementById(`${name}-${next}`)?.focus();
  }
  return (
    <div ref={host} className="tabs" role="tablist" aria-label={props.label} onKeyDown={key}>
      {tabs.map(([t, label, Icon]) => (
        <button
          key={t}
          type="button"
          role="tab"
          id={`${name}-${t}`}
          aria-selected={value === t}
          aria-controls={name}
          tabIndex={value === t ? 0 : -1}
          data-on={value === t || undefined}
          onClick={() => props.onChange(t)}
        >
          <Icon aria-hidden weight={value === t ? "fill" : "regular"} />
          {label}
        </button>
      ))}
    </div>
  );
}
