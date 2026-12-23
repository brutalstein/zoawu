import {
  LANGUAGE_NAMES,
  type Character,
  type ForgeKit,
  type GamePlan,
  type Language,
  type Localized,
  type PlanIdea,
  type Scene,
  type ScriptLine,
  type Shot,
} from "@zoawu/contracts";
import {
  cuesOf,
  filmScene,
  freeId,
  hasCamera,
  LANGUAGES,
  languagesOf,
  readingTime,
  sceneId,
  sceneTiming,
  shotsOf,
  subtitleProblems,
  untranslated,
  type CameraPose,
  type Cue,
  type Level,
} from "@zoawu/core/studio";
import { ArrowDown, ArrowUp, FilmSlate, Play, Plus, Stop, Trash } from "@phosphor-icons/react";
import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import { menu } from "../shared/Menu";
import { Segments } from "../shared/parts";

const Previs = lazy(() => import("../film/Previs"));

/** The plan as it would be built, for everything that depends on the room. */
export interface Built {
  plan: GamePlan;
  level: Level;
}

type Change = (script: PlanIdea["script"]) => void;
/** An empty box is a text that has not been written, not an empty text. */
const written = (text: Localized, language: Language, value: string): Localized => {
  const next = { ...text, [language]: value };
  if (!value.trim()) delete next[language];
  return next;
};
/** The language of the game first, then its translations. */
const inOrder = (idea: PlanIdea): Language[] => [idea.language, ...LANGUAGES.filter((l) => l !== idea.language)];

export interface Selected {
  scene: string;
  line: string;
}

function sceneTitle(scene: Scene, idea: PlanIdea): string {
  const { when } = scene;
  if (when.on === "intro") return "Opening";
  if (when.on === "ending") return "Ending";
  const goal = idea.objectives.findIndex((o) => o.id === when.goal);
  return `After goal ${goal + 1}, ${idea.objectives[goal]?.label[idea.language] ?? ""}`;
}

/** Every scene of the game with what is said in it, one column per language. */
export function ScriptEditor(props: {
  idea: PlanIdea;
  level: Level;
  /** The plan as it was when its translations were last known to match. */
  base: PlanIdea | undefined;
  onChange: Change;
  selected: Selected;
  onSelect: (selected: Selected) => void;
}) {
  const { idea, level, base, onChange, selected, onSelect } = props;
  const { script } = idea;
  const languages = inOrder(idea);
  const setScene = (id: string, change: Partial<Scene>) =>
    onChange({ ...script, scenes: script.scenes.map((s) => (sceneId(s.when) === id ? { ...s, ...change } : s)) });

  return (
    <div className="script" style={{ ["--languages" as string]: languages.length }}>
      {script.scenes.map((scene) => {
        const id = sceneId(scene.when);
        const timing = sceneTiming(scene, languagesOf(idea), level);
        const shots = new Map(shotsOf(scene, idea.objectives).map((s) => [s.line, s.shot]));
        /** The first change writes the usual shots of an unstaged scene down, so that the others stay. */
        const setShot = (line: string, shot: Shot | undefined) =>
          setScene(id, { lines: scene.lines.map((l) => ({ ...l, shot: l.id === line ? shot : shots.get(l.id) })) });
        const setLine = (line: string, change: Partial<ScriptLine>) =>
          setScene(id, { lines: scene.lines.map((l) => (l.id === line ? { ...l, ...change } : l)) });
        const move = (from: number, to: number) => {
          const lines = [...scene.lines];
          lines.splice(to, 0, ...lines.splice(from, 1));
          setScene(id, { lines });
        };
        return (
          <section key={id} className="scene" aria-labelledby={`scene-${id}`}>
            <header>
              <h2 id={`scene-${id}`}>{sceneTitle(scene, idea)}</h2>
              <span className="num">{timing.length_s.toFixed(1)} s</span>
            </header>
            <details>
              <summary>
                <span>{scene.purpose}</span>
              </summary>
              <div className="notes">
                {(
                  [
                    ["purpose", "Purpose"],
                    ["place", "Place"],
                    ["first_state", "How it begins"],
                    ["last_state", "How it ends"],
                  ] as const
                ).map(([key, label]) => (
                  <label key={key} className="field">
                    <span>{label}</span>
                    <textarea required maxLength={200} rows={2} value={scene[key]} onChange={(e) => setScene(id, { [key]: e.target.value })} />
                  </label>
                ))}
              </div>
            </details>

            <ol>
              {scene.lines.map((line, i) => {
                const at = timing.rows.find((r) => r.ref.startsWith(`script.${id}.${line.id}.`));
                const was = base?.script.scenes.find((s) => sceneId(s.when) === id)?.lines.find((l) => l.id === line.id)?.text;
                const name = `${sceneTitle(scene, idea)}, line ${i + 1}`;
                return (
                  <li
                    key={line.id}
                    className={selected.scene === id && selected.line === line.id ? "line current" : "line"}
                    onFocus={() => onSelect({ scene: id, line: line.id })}
                    {...menu(name, () => [
                      { label: "Move up", icon: ArrowUp, off: i === 0, do: () => move(i, i - 1) },
                      { label: "Move down", icon: ArrowDown, off: i === scene.lines.length - 1, do: () => move(i, i + 1) },
                      { label: "Remove", icon: Trash, removes: true, off: scene.lines.length === 1, do: () => setScene(id, { lines: scene.lines.filter((l) => l.id !== line.id) }) },
                    ])}
                  >
                    <div className="line-head">
                      <time>{at?.at_s.toFixed(1)}</time>
                      <select
                        aria-label={`Speaker, ${name}`}
                        value={line.speaker ?? ""}
                        onChange={(e) => setLine(line.id, { speaker: e.target.value || null })}
                      >
                        {script.characters.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name[idea.language] ?? c.id}
                          </option>
                        ))}
                        <option value="">Caption, nobody speaks</option>
                      </select>
                      <div className="line-tools">
                        <button type="button" className="btn" aria-label={`Move up, ${name}`} disabled={i === 0} onClick={() => move(i, i - 1)}>
                          <ArrowUp aria-hidden />
                        </button>
                        <button
                          type="button"
                          className="btn"
                          aria-label={`Move down, ${name}`}
                          disabled={i === scene.lines.length - 1}
                          onClick={() => move(i, i + 1)}
                        >
                          <ArrowDown aria-hidden />
                        </button>
                        <button
                          type="button"
                          className="btn"
                          aria-label={`Remove, ${name}`}
                          disabled={scene.lines.length === 1}
                          onClick={() => setScene(id, { lines: scene.lines.filter((l) => l.id !== line.id) })}
                        >
                          <Trash aria-hidden />
                        </button>
                      </div>
                    </div>
                    {hasCamera(scene.when) && (
                      <ShotFields name={name} idea={idea} shot={shots.get(line.id)} isFirst={i === 0} onChange={(shot) => setShot(line.id, shot)} />
                    )}
                    <div className="line-texts">
                      {languages.map((language) => {
                        const text = line.text[language] ?? "";
                        const problems = text ? subtitleProblems(cuesOf(text, 0, readingTime(text))) : [];
                        const outdated =
                          language !== idea.language &&
                          text !== "" &&
                          was !== undefined &&
                          was[idea.language] !== line.text[idea.language] &&
                          was[language] === text;
                        const note = `note-${id}-${line.id}-${language}`;
                        return (
                          <label key={language} className="field" lang={language}>
                            <span lang="en">{LANGUAGE_NAMES[language]}</span>
                            <textarea
                              required={language === idea.language}
                              maxLength={160}
                              rows={2}
                              value={text}
                              placeholder={language === idea.language ? "" : "Not translated yet"}
                              aria-invalid={problems.length > 0}
                              aria-describedby={note}
                              onChange={(e) => setLine(line.id, { text: written(line.text, language, e.target.value) })}
                            />
                            <small id={note} lang="en" className={problems.length > 0 ? "bad" : "warn"}>
                              {problems[0] ?? (outdated && `The ${LANGUAGE_NAMES[idea.language]} text changed. Does this still say the same?`)}
                            </small>
                          </label>
                        );
                      })}
                    </div>
                  </li>
                );
              })}
            </ol>
            {scene.lines.length < 12 && (
              <button
                type="button"
                className="btn"
                onClick={() => {
                  const line = { id: freeId("l", scene.lines), speaker: scene.lines.at(-1)!.speaker, text: {} };
                  setScene(id, { lines: [...scene.lines, line] });
                  onSelect({ scene: id, line: line.id });
                }}
              >
                <Plus aria-hidden /> Add a line
              </button>
            )}
          </section>
        );
      })}
    </div>
  );
}

const SIZES: Array<[Shot["size"], string]> = [
  ["wide", "Wide"],
  ["medium", "Medium"],
  ["close", "Close"],
];
const MOVES: Array<[Shot["move"], string]> = [
  ["push_in", "Push in"],
  ["pull_out", "Pull out"],
  ["drift", "Drift"],
  ["hold", "Hold"],
];
const LENSES = [18, 20, 24, 28, 35, 50, 75];

/** What the camera does from a line on. The scene is one take, so a line without a shot stays with the one before. */
function ShotFields(props: { name: string; idea: PlanIdea; shot: Shot | undefined; isFirst: boolean; onChange: (shot: Shot | undefined) => void }) {
  const { name, idea, shot, isFirst, onChange } = props;
  const set = (change: Partial<Shot>) => shot && onChange({ ...shot, ...change });
  const pick = <K extends "size" | "move">(key: K, label: string, options: Array<[Shot[K], string]>) => (
    <select aria-label={`${label}, ${name}`} value={shot![key]} onChange={(e) => set({ [key]: e.target.value })}>
      {options.map(([value, text]) => (
        <option key={value} value={value}>
          {text}
        </option>
      ))}
    </select>
  );
  return (
    <div className={shot ? "shot" : "shot stays"}>
      <FilmSlate aria-hidden />
      <select
        aria-label={`Camera shows, ${name}`}
        value={shot?.subject ?? ""}
        onChange={(e) => {
          const subject = e.target.value;
          if (!subject) return onChange(undefined);
          onChange(shot ? { ...shot, subject } : { subject, size: "medium", move: "push_in", lens_mm: 35, focus: "subject", at_least_s: 0, why: "What the line is about." });
        }}
      >
        {!isFirst && <option value="">Stay on the shot before</option>}
        <option value="room">The room</option>
        <option value="door">The door</option>
        {idea.objectives.map((goal, i) => (
          <option key={goal.id} value={`goal.${goal.id}`}>
            Goal {i + 1}, {goal.label[idea.language]}
          </option>
        ))}
      </select>
      {shot && (
        <>
          {pick("size", "Framing", SIZES)}
          {pick("move", "Move", MOVES)}
          <select aria-label={`Lens, ${name}`} value={shot.lens_mm} onChange={(e) => set({ lens_mm: Number(e.target.value) })}>
            {[...new Set([...LENSES, shot.lens_mm])].sort((a, b) => a - b).map((mm) => (
              <option key={mm} value={mm}>
                {mm} mm
              </option>
            ))}
          </select>
          <select aria-label={`Focus, ${name}`} value={shot.focus} onChange={(e) => set({ focus: e.target.value as Shot["focus"] })}>
            <option value="deep">All sharp</option>
            <option value="subject">Soft background</option>
          </select>
          <label className="at-least">
            <span>at least</span>
            <input
              type="number"
              min={0}
              max={30}
              step={0.5}
              aria-label={`Shortest length in seconds, ${name}`}
              value={shot.at_least_s}
              onChange={(e) => set({ at_least_s: Math.min(30, Math.max(0, Number(e.target.value) || 0)) })}
            />
            <span>s</span>
          </label>
          <input
            className="why"
            required
            maxLength={200}
            autoComplete="off"
            aria-label={`Why this shot, ${name}`}
            value={shot.why}
            onChange={(e) => set({ why: e.target.value })}
          />
        </>
      )}
    </div>
  );
}

/** Next to the script: how a scene looks in the game, who speaks, and which languages ship. */
export function ScriptPanel(props: { idea: PlanIdea; built: Built; kits: ForgeKit[]; selected: Selected; onChange: Change; onLanguage: (language: Language) => void }) {
  const { idea, selected, onChange } = props;
  const { script } = idea;
  const languages = inOrder(idea);
  const spoken = new Set(script.scenes.flatMap((s) => s.lines.map((l) => l.speaker)));
  const setCharacter = (id: string, change: Partial<Character>) =>
    onChange({ ...script, characters: script.characters.map((c) => (c.id === id ? { ...c, ...change } : c)) });

  return (
    <>
      <Preview idea={idea} built={props.built} kits={props.kits} selected={selected} />

      <fieldset>
        <legend>Who speaks</legend>
        {script.characters.map((character) => (
          <div key={character.id} className="character">
            {languages.map((language) => (
              <label key={language} className="field">
                <span>Name in {LANGUAGE_NAMES[language]}</span>
                <input
                  required={language === idea.language}
                  maxLength={24}
                  autoComplete="off"
                  lang={language}
                  value={character.name[language] ?? ""}
                  onChange={(e) => setCharacter(character.id, { name: written(character.name, language, e.target.value) })}
                />
              </label>
            ))}
            <label className="field wide">
              <span>Who that is</span>
              <textarea required maxLength={200} rows={2} value={character.role} onChange={(e) => setCharacter(character.id, { role: e.target.value })} />
            </label>
            {!spoken.has(character.id) && (
              <button
                type="button"
                className="btn wide"
                onClick={() => onChange({ ...script, characters: script.characters.filter((c) => c.id !== character.id) })}
              >
                <Trash aria-hidden /> Remove, says nothing
              </button>
            )}
          </div>
        ))}
        {script.characters.length < 6 && (
          <button
            type="button"
            className="btn"
            onClick={() => {
              const id = freeId("c", script.characters);
              const name = Object.fromEntries(LANGUAGES.map((l) => [l, { en: "New voice", tr: "Yeni ses" }[l]]));
              onChange({ ...script, characters: [...script.characters, { id, name, role: "A voice on the radio." }] });
            }}
          >
            <Plus aria-hidden /> Add a voice
          </button>
        )}
      </fieldset>

      <fieldset>
        <legend>Languages</legend>
        <label className="field">
          <span>The game starts in</span>
          <select value={idea.language} onChange={(e) => props.onLanguage(e.target.value as Language)}>
            {LANGUAGES.map((language) => (
              <option key={language} value={language} disabled={untranslated(idea, language).length > 0}>
                {LANGUAGE_NAMES[language]}
              </option>
            ))}
          </select>
          <small>The player can change it in the options, in the middle of a sentence too.</small>
        </label>
        {languages.slice(1).map((language) => {
          const missing = untranslated(idea, language);
          return (
            <p key={language} className={missing.length ? "hint warn" : "hint"}>
              {missing.length === 0
                ? `${LANGUAGE_NAMES[language]} is complete and ships with the game.`
                : `${LANGUAGE_NAMES[language]} stays out of the game until these are translated: ${missing.join("; ")}.`}
            </p>
          );
        })}
      </fieldset>
    </>
  );
}

/** Where the player stands when a goal is done. The camera is theirs then. */
function goalView(level: Level, goal: string): CameraPose {
  const index = level.goals.findIndex((g) => g.id === goal);
  const stop = level.stops.findLast((s) => level.objects[s.object]!.goal === index);
  const from = stop?.route.at(-1) ?? level.spawn;
  const to = stop ? level.objects[stop.object]! : { x: 0, y: 1.2, z: level.depth / 2, height: 0 };
  const [dx, dz] = [to.x - from.x, to.z - from.z];
  const down = 1.7 - (to.y + to.height / 2);
  const degrees = 180 / Math.PI;
  return { ...from, y: 1.7, yaw: Math.atan2(dx, dz) * degrees, pitch: Math.atan2(down, Math.hypot(dx, dz)) * degrees * 0.6, lens_mm: 20.8, focus_m: 4, f_stop: 16 };
}

/** Films a scene the way the camera and subtitles steps do, with text at the size the game uses. */
function Preview({ idea, built, kits, selected }: { idea: PlanIdea; built: Built; kits: ForgeKit[]; selected: Selected }) {
  const { plan, level } = built;
  const [wanted, setLanguage] = useState<Language>(idea.language);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const languages = inOrder(idea).filter((l) => languagesOf(idea).includes(l));
  const language = languages.includes(wanted) ? wanted : idea.language;
  const scene = idea.script.scenes.find((s) => sceneId(s.when) === selected.scene) ?? idea.script.scenes[0]!;
  const timing = sceneTiming(scene, languages, level);
  const path = useMemo(() => filmScene(scene, timing, level), [JSON.stringify([scene.lines, timing]), level]);
  const cues: Array<Cue & { line: string; speaker: string | undefined }> = scene.lines.flatMap((line) => {
    const row = timing.rows.find((r) => r.ref === `script.${sceneId(scene.when)}.${line.id}.${language}`);
    const speaker = idea.script.characters.find((c) => c.id === line.speaker)?.name[language];
    return row ? cuesOf(line.text[language] ?? "", row.at_s, row.length_s).map((cue) => ({ ...cue, line: line.id, speaker })) : [];
  });

  useEffect(() => setPlaying(false), [selected.scene]);
  useEffect(() => {
    if (!playing) return;
    const start = performance.now();
    let frame = 0;
    const tick = () => {
      const t = (performance.now() - start) / 1000;
      if (t >= timing.length_s) return setPlaying(false);
      setTime(t);
      frame = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(frame);
  }, [playing, timing.length_s]);

  const cue = playing ? cues.find((c) => time >= c.at_s && time < c.at_s + c.length_s) : (cues.find((c) => c.line === selected.line) ?? cues[0]);
  const line = timing.rows.find((r) => r.ref.startsWith(`script.${sceneId(scene.when)}.${selected.line}.`));
  // At rest a little into the line, when the camera has arrived.
  const shown = playing ? time : line ? line.at_s + line.length_s * 0.8 : 0;
  const pose = path
    ? (path.keys.findLast((k) => k.t <= shown) ?? path.keys[0]!)
    : goalView(level, scene.when.on === "goal" ? scene.when.goal : "");
  return (
    <fieldset>
      <legend>In the game</legend>
      <div className="screen" style={{ background: idea.colors.background }}>
        <Suspense fallback={null}>
          <Previs plan={plan} level={level} kits={kits} pose={pose} label={`${sceneTitle(scene, idea)}, ${shown.toFixed(1)} s`} />
        </Suspense>
        {cue && (
          <p lang={language}>
            {cue.speaker && <strong style={{ color: `color-mix(in srgb, ${idea.colors.accent} 55%, white)` }}>{cue.speaker}</strong>}
            {cue.text}
          </p>
        )}
      </div>
      <div className="row">
        <button type="button" className="btn" onClick={() => setPlaying(!playing)}>
          {playing ? <Stop aria-hidden /> : <Play aria-hidden />} {playing ? "Stop" : "Play the scene"}
        </button>
        {languages.length > 1 && (
          <Segments label="Subtitle language" options={languages.map((l) => [l, LANGUAGE_NAMES[l]] as const)} value={language} onChange={setLanguage} />
        )}
      </div>
    </fieldset>
  );
}
