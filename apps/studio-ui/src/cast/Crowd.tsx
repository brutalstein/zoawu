import type { CreateCrowd, CrowdProfile } from "@zoawu/contracts";
import { Check, Plus, TShirt, UsersThree, X } from "@phosphor-icons/react";
import { useEffect, useState, type CSSProperties, type FormEvent, type RefObject } from "react";
import { castApi, crowdApi, type CastList, type CrowdStock } from "../shared/api";
import { idOf } from "../shared/eyeline";
import { settled, tell } from "../shared/Menu";
import { Segments, Slider } from "../shared/parts";
import { Face } from "../game/Story";
import { Loading } from "../shared/Wait";

type Tag = Pick<NonNullable<CreateCrowd["garments"]>[number], "slot" | "warmth" | "formality">;
interface Piece {
  item: string;
  name: string;
}

const SLOTS = [["outfit", "Whole outfit"], ["upper", "Top"], ["legs", "Legs"], ["feet", "Shoes"]] as const;
const SCALES = [
  ["warmth", "How warm", ["Light", "In between", "Warm"]],
  ["formality", "How formal", ["Casual", "In between", "Formal"]],
] as const;
/** The daemon wants 0 to 1; nobody can tell a coat of 0.6 from one of 0.7. */
const STEPS = [0, 0.5, 1];
const FIRST_COLOUR = "#60594c";
/** What the clothes of this computer are for. It is the same in every game. */
const TAGS = "zoawu.crowd.clothes";
const MOST_COLOURS = 16;

/** Many people from a few that are made already. The stock lies on this computer, and every game can take from it. */
export function CrowdDialog(props: { dialog: RefObject<HTMLDialogElement | null>; open: boolean; projectId: string; people: CastList["people"]; onClose: () => void; onAdded: () => Promise<unknown> }) {
  return (
    <dialog ref={props.dialog} className="glass crowd" aria-labelledby="crowd" onClose={props.onClose}>
      <header className="row">
        <h2 id="crowd">Ready crowds</h2>
        <button type="button" className="btn icon" aria-label="Close" title="Close" onClick={() => props.dialog.current?.close()}>
          <X aria-hidden />
        </button>
      </header>
      {props.open && <Crowds {...props} />}
    </dialog>
  );
}

function Crowds(props: Parameters<typeof CrowdDialog>[0]) {
  const { projectId } = props;
  const [stock, setStock] = useState<CrowdStock[]>();
  const [adding, setAdding] = useState<string>();
  const [error, setError] = useState<string>();
  const fail = (e: unknown) => setError(e instanceof Error ? e.message : String(e));
  const load = () => crowdApi.list().then((r) => setStock(r.crowds), fail);
  useEffect(() => void load(), []);

  const here = (id: string) => props.people.some((p) => p.id === `crowd-${id}-1`);
  async function add({ id }: CrowdStock) {
    setAdding(id);
    setError(undefined);
    try {
      const { people } = await crowdApi.add(projectId, id);
      await props.onAdded();
      const text = `${people.length} people of ${id} are in this game.`;
      tell({ text });
      setTimeout(() => settled(text), 6000);
    } catch (e) {
      fail(e);
    } finally {
      setAdding(undefined);
    }
  }

  return (
    <>
      {error && (
        <p className="hint bad" role="alert">
          {error}
        </p>
      )}
      {!stock ? (
        !error && <Loading small what="Looks for crowds on this computer" />
      ) : stock.length === 0 ? (
        <p className="hint">There is none yet. Mix the first one below, and it is ready for every game on this computer.</p>
      ) : (
        <ul className="stock">
          {stock.map((crowd) => (
            <li key={crowd.id}>
              <UsersThree aria-hidden />
              <span>
                <strong>{crowd.id}</strong>
                <small>
                  {crowd.count} people, {crowd.distinct} different looks
                </small>
              </span>
              {here(crowd.id) ? (
                <small className="ok">
                  <Check aria-hidden /> In this game
                </small>
              ) : (
                <button type="button" className="btn" disabled={adding !== undefined} aria-label={`Add ${crowd.id} to this game`} onClick={() => void add(crowd)}>
                  {adding === crowd.id ? "Adding" : "Add to this game"}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      <Mix {...props} taken={stock?.map((c) => c.id) ?? []} onMade={load} />
    </>
  );
}

function Mix(props: Parameters<typeof CrowdDialog>[0] & { taken: readonly string[]; onMade: () => Promise<unknown> }) {
  const { projectId } = props;
  // Who came out of a crowd is no base for another: they are the same few people again.
  const made = props.people.filter((p) => !p.id.startsWith("crowd-"));
  const [bases, setBases] = useState<string[]>(() => made.slice(0, 32).map((p) => p.id));
  const [count, setCount] = useState(40);
  const [want, setWant] = useState<{ warmth: number; formality: number }>({ warmth: -1, formality: -1 });
  const [palette, setPalette] = useState<string[]>([]);
  const [pieces, setPieces] = useState<Piece[]>();
  const [tags, setTags] = useState<Record<string, Tag>>(() => JSON.parse(localStorage.getItem(TAGS) ?? "{}") as Record<string, Tag>);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [unpacked, setUnpacked] = useState(false);
  const first = made[0]?.id;
  useEffect(() => {
    if (first) void castApi.clothes(projectId, first).then((w) => setPieces(w.cards.flatMap((card) => (card.pieces ?? []).map((p) => ({ item: p.item, name: card.pieces!.length === 1 ? card.name : p.name })))), (e: Error) => setError(e.message));
  }, [projectId, first]);

  const tag = (item: string, next: Tag | undefined) => {
    const { [item]: _, ...rest } = tags;
    const all = next ? { ...rest, [item]: next } : rest;
    localStorage.setItem(TAGS, JSON.stringify(all));
    setTags(all);
  };
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const id = idOf(String(new FormData(form).get("name")), 27);
    setError(undefined);
    if (!id) return setError("Give it a name with letters or numbers.");
    if (props.taken.includes(id)) return setError(`There is already a crowd called ${id}.`);
    setBusy(true);
    try {
      const recipes = await Promise.all(bases.map((base) => castApi.read(projectId, base)));
      const profile: CrowdProfile = {
        ...(want.warmth >= 0 && { warmth: want.warmth }),
        ...(want.formality >= 0 && { formality: want.formality }),
        ...(palette.length > 0 && { palette }),
      };
      const garments = (pieces ?? []).flatMap(({ item }) => (tags[item] ? [{ item, ...tags[item] }] : []));
      await crowdApi.create({ id, bases: recipes.map(({ recipe }) => ({ recipe })), count, seed: Math.floor(Math.random() * 2 ** 32), profile, garments });
      form.reset();
      await props.onMade();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  const worn = (pieces ?? []).filter((p) => tags[p.item]);
  const dressed = worn.some((p) => tags[p.item]!.slot === "outfit") || (["upper", "legs", "feet"] as const).every((slot) => worn.some((p) => tags[p.item]!.slot === slot));
  // It opens by itself while something is missing, and closes only by hand: more can be said of a piece than what it is.
  useEffect(() => setUnpacked(pieces !== undefined && !dressed), [pieces]);

  if (made.length === 0) return <p className="hint">To mix a new one, make one or two people first. The crowd takes their faces and bodies.</p>;
  return (
    <form onSubmit={(e) => void submit(e)}>
      <h3>Mix a new one</h3>
      <label className="field">
        <span>Name</span>
        <input name="name" required maxLength={27} autoComplete="off" placeholder="market-day" />
      </label>
      <fieldset className="group">
        <legend>Made from</legend>
        <div className="shelf-grid">
          {made.map((person) => {
            const on = bases.includes(person.id);
            return (
              <button key={person.id} type="button" aria-pressed={on} disabled={!on && bases.length >= 32} onClick={() => setBases(on ? bases.filter((b) => b !== person.id) : [...bases, person.id])}>
                <Face projectId={projectId} person={person} />
                {person.id}
              </button>
            );
          })}
        </div>
        <Slider label="How many people" min={1} max={200} step={1} value={count} shown={String(count)} onChange={setCount} />
      </fieldset>
      <fieldset className="group">
        <legend>What they wear</legend>
        {SCALES.map(([key, label, names]) => (
          <Segments key={key} label={label} options={[[-1, `Any ${key === "warmth" ? "warmth" : "style"}`], ...STEPS.map((n, i) => [n, names[i]!] as const)]} value={want[key]} onChange={(n) => setWant({ ...want, [key]: n })} />
        ))}
        <div className="swatches">
          {palette.map((hex, i) => (
            <span key={i} className="colour">
              <label className="swatch" style={{ "--c": hex } as CSSProperties}>
                <input type="color" aria-label={`Colour ${i + 1}`} value={hex} onChange={(e) => setPalette(palette.map((c, k) => (k === i ? e.target.value : c)))} />
                {hex}
              </label>
              <button type="button" className="btn icon" aria-label={`Remove colour ${i + 1}`} title="Remove" onClick={() => setPalette(palette.filter((_, k) => k !== i))}>
                <X aria-hidden />
              </button>
            </span>
          ))}
          {palette.length < MOST_COLOURS && (
            <button type="button" className="btn" onClick={() => setPalette([...palette, palette.at(-1) ?? FIRST_COLOUR])}>
              <Plus aria-hidden /> Colour
            </button>
          )}
        </div>
        {palette.length === 0 && <p className="hint">Without a colour of your own they wear quiet, mixed ones.</p>}
      </fieldset>
      <details className="garment" open={unpacked} onToggle={(e) => setUnpacked(e.currentTarget.open)}>
        <summary>
          <TShirt aria-hidden />
          <span>
            Your wardrobe
            <small>{pieces?.length ? `${worn.length} of ${pieces.length} pieces are used` : "Empty"}</small>
          </span>
        </summary>
        {pieces?.length === 0 && <p className="hint">Fetch clothes for one person first, in Clothes. They stay on this computer for the crowds too.</p>}
        {pieces !== undefined && pieces.length > 0 && !dressed && <p className="hint">Say what each piece is. A crowd needs a whole outfit, or a top, legs and shoes.</p>}
        <ul className="fits">
          {pieces?.map(({ item, name }) => {
            const now = tags[item];
            return (
              <li key={item}>
                <strong>{name}</strong>
                <select aria-label={`What ${name} is`} value={now?.slot ?? ""} onChange={(e) => tag(item, e.target.value ? { ...now, slot: e.target.value as Tag["slot"] } : undefined)}>
                  <option value="">Not used</option>
                  {SLOTS.map(([slot, label]) => (
                    <option key={slot} value={slot}>
                      {label}
                    </option>
                  ))}
                </select>
                {now &&
                  SCALES.map(([key, label, names]) => (
                    <select
                      key={key}
                      aria-label={`${label} ${name} is`}
                      value={now[key] ?? ""}
                      onChange={(e) => {
                        const { [key]: _, ...rest } = now;
                        tag(item, { ...rest, ...(e.target.value && { [key]: Number(e.target.value) }) });
                      }}
                    >
                      <option value="">{label}?</option>
                      {STEPS.map((n, i) => (
                        <option key={n} value={n}>
                          {names[i]}
                        </option>
                      ))}
                    </select>
                  ))}
              </li>
            );
          })}
        </ul>
      </details>
      {error && (
        <p className="hint bad" role="alert">
          {error}
        </p>
      )}
      <div className="actions">
        <button type="submit" className="btn primary" disabled={busy || bases.length === 0 || !dressed}>
          {busy ? "Mixing" : `Mix ${count} ${count === 1 ? "person" : "people"}`}
        </button>
      </div>
    </form>
  );
}
