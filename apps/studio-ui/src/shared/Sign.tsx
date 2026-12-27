import { AndroidLogo, Atom, Browser, Cube, DiceFive, Ear, Ghost, HandFist, Image, MusicNotes, Path, Scales, Sparkle, SpeakerHigh, Sphere, Sun, TextAa, VideoCamera, Waveform, type Icon } from "@phosphor-icons/react";
import type { ReactNode } from "react";
import { signOf } from "./signs";

/** Tools that have no sign of their own. */
const PLAIN: Record<string, [icon: Icon, tile: string]> = {
  voice: [Waveform, "linear-gradient(#ff8fa8, #d2466e)"],
  effects: [SpeakerHigh, "linear-gradient(#71c5d1, #387884)"],
  agy: [Sparkle, "linear-gradient(#5b9cff, #7a5cf0)"],
  pictures: [Image, "linear-gradient(#c394e8, #8152ae)"],
  shapes: [Cube, "linear-gradient(#6dbaa8, #3f786c)"],
  "ace-step": [MusicNotes, "linear-gradient(#7fb4ff, #3d6fd6)"],
  ear: [Ear, "linear-gradient(#a48dff, #6446dc)"],
  android: [AndroidLogo, "linear-gradient(#4fd68c, #1c9a5b)"],
  browser: [Browser, "linear-gradient(#5aa9ff, #2467e0)"],
  "skill-game-feel": [HandFist, "linear-gradient(#ff9d6b, #d2553a)"],
  "skill-camera": [VideoCamera, "linear-gradient(#5aa9ff, #2467e0)"],
  "skill-level-design": [Path, "linear-gradient(#6dbaa8, #3f786c)"],
  "skill-visuals": [Sun, "linear-gradient(#ffcf66, #c98a1b)"],
  "skill-3d-materials": [Sphere, "linear-gradient(#c394e8, #8152ae)"],
  "skill-physics": [Atom, "linear-gradient(#71c5d1, #387884)"],
  "skill-game-ai": [Ghost, "linear-gradient(#a48dff, #6446dc)"],
  "skill-procedural": [DiceFive, "linear-gradient(#ff8fa8, #d2466e)"],
  "skill-audio": [MusicNotes, "linear-gradient(#7fb4ff, #3d6fd6)"],
  "skill-readability": [TextAa, "linear-gradient(#8d97ab, #525c70)"],
  "skill-economy": [Scales, "linear-gradient(#4fd68c, #1c9a5b)"],
  unknown: [Cube, "linear-gradient(#626977, #3b404b)"],
};

/** The small tile that a program is known by. Its name always stands beside it or is said by what holds it. */
export function Sign({ of, children }: { of: string; children?: ReactNode }) {
  const sign = signOf(of);
  const [Plain, tile] = PLAIN[of] ?? PLAIN.unknown!;
  return (
    <span className="sign" style={{ background: sign?.tile ?? tile, color: sign?.ink ?? "#fff" }} aria-hidden>
      {sign ? (
        <svg viewBox={typeof sign.box === "string" ? sign.box : `0 0 ${sign.box ?? 24} ${sign.box ?? 24}`}>
          {sign.shapes.map(({ d, fill = "currentColor", line }) =>
            line ? <path key={d} d={d} fill="none" stroke={fill} strokeWidth={line} strokeLinecap="square" strokeLinejoin="round" /> : <path key={d} d={d} fill={fill} />,
          )}
        </svg>
      ) : (
        <Plain weight="fill" />
      )}
      {children}
    </span>
  );
}

/** One of a few tools, by its sign. `bare`: the signs alone, where there is little room. */
export function SignPicker(props: {
  label: string;
  options: ReadonlyArray<{ id: string; name: string; note?: string | undefined }>;
  value: string;
  bare?: boolean;
  onChange: (id: string) => void;
}) {
  return (
    <div className="sign-picker" role="radiogroup" aria-label={props.label} data-bare={props.bare || undefined}>
      {props.options.map(({ id, name, note }) => (
        <label key={id} title={note ? `${name} (${note})` : name} data-off={note ? "" : undefined}>
          <input type="radio" name={props.label} aria-label={note ? `${name}, ${note}` : name} checked={props.value === id} onChange={() => props.onChange(id)} />
          <Sign of={id} />
          {!props.bare && <span>{name}</span>}
        </label>
      ))}
    </div>
  );
}
