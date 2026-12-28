import type { CastPiece } from "@zoawu/contracts";
import { ArrowDown, ArrowUp, ArrowSquareOut, DownloadSimple, MagnifyingGlass, SignIn, TShirt, X } from "@phosphor-icons/react";
import { useEffect, useState, type CSSProperties } from "react";
import { castApi, studioApi, type Garment, type Wardrobe } from "../shared/api";
import { Group, Portrait, type PartProps } from "./CastParts";
import { complain, menu, type Acts } from "../shared/Menu";
import { Slider } from "../shared/parts";
import { Sign } from "../shared/Sign";
import { Loading } from "../shared/Wait";

/** The clothes that the engine brings along. */
const BROUGHT = "/MetaHumanCharacter/Optional/Clothing/";
const KINDS = ["Jacket", "Hoodie", "Shirt", "Trousers", "Jeans", "Dress", "Boots", "Sneakers", "Hat", "Gloves"] as const;

type Rgb = readonly number[];
const curve = (n: number) => (n <= 0.0031308 ? n * 12.92 : 1.055 * n ** (1 / 2.4) - 0.055);
const straight = (n: number) => (n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4);
/** The engine counts light, a colour field counts what the eye sees. */
export const hexOf = (colour: Rgb) => `#${colour.slice(0, 3).map((n) => Math.round(curve(Math.min(1, Math.max(0, n))) * 255).toString(16).padStart(2, "0")).join("")}`;
export const lightOf = (hex: string): number[] => [...[1, 3, 5].map((i) => Number(straight(parseInt(hex.slice(i, i + 2), 16) / 255).toFixed(4))), 1];

/** `PrimaryColorShirt` as somebody would say it. */
export function knobName(name: string): string {
  const words = name.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replaceAll("_", " ").toLowerCase().trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** Listings that were fetched to be put on somebody, also while another part of them is worked on. */
const wishes = new Set<string>();

export function ClothesPart(props: PartProps) {
  const { cast, recipe, projectId, id } = props;
  const { state } = cast;
  const fab = state?.fab;
  const live = state?.status === "ready" || state?.status === "working";
  const [wardrobe, setWardrobe] = useState<Wardrobe>();
  const [words, setWords] = useState("");
  const worn = recipe.clothes ?? [];

  const load = () => castApi.clothes(projectId, id).then(setWardrobe, complain);
  const came = Object.keys(fab?.came ?? {}).length;
  useEffect(() => void load(), [projectId, id, fab?.n, came, live]);

  const wear = (next: CastPiece[], gesture = "") => cast.change({ ...recipe, clothes: next }, gesture);
  const toggle = (item: string, from?: string) =>
    wear(worn.some((p) => p.item === item) ? worn.filter((p) => p.item !== item) : [...worn, { item, ...(from && { from }) }]);
  const ask = (wish: Parameters<typeof castApi.shop>[2]) => void cast.after(async () => void (await castApi.shop(projectId, id, wish)));
  const look = (what: string, more = false) => ask({ look: what, more });

  useEffect(() => {
    const ready = Object.entries(fab?.came ?? {}).filter(([listing]) => wishes.has(`${id}/${listing}`));
    if (ready.length === 0) return;
    for (const [listing] of ready) wishes.delete(`${id}/${listing}`);
    const fresh = ready.flatMap(([from, items]) => items.slice(0, 1).map((item) => ({ item, from }))).filter(({ item }) => !worn.some((p) => p.item === item));
    if (fresh.length > 0) wear([...worn, ...fresh]);
  }, [came]);

  const on = Boolean(wardrobe?.on);
  const none = !wardrobe?.found;
  // Also once the person has signed in: what was asked before that was never answered.
  useEffect(() => {
    if (live && on && none && !fab?.looking && !fab?.need) look(words);
  }, [live, on, none, fab?.need]);

  const cards = wardrobe?.cards ?? [];
  const pieces = cards.flatMap((card) => (card.pieces ?? []).map((piece) => ({ ...piece, card, name: card.pieces!.length === 1 ? card.name.replace(/^MetaHuman /, "") : piece.name })));
  const brought = (cast.catalog?.library.Clothing ?? []).filter((n) => n.startsWith("WI_")).map((n) => ({ item: BROUGHT + n, name: "T-shirt and shorts", picture: `${n}.png`, card: undefined }));
  const all = [...brought, ...pieces];
  const has = new Set(cards.filter((c) => c.pieces?.length).map((c) => c.id));
  const found = (wardrobe?.found?.cards ?? []).filter((c) => !has.has(c.id));

  const picture = (piece: (typeof all)[number] | undefined) =>
    piece?.picture ? (
      <Portrait projectId={projectId} id={id} item={piece.picture.replace(/\.png$/, "")} />
    ) : piece?.card?.picture ? (
      <img src={piece.card.picture} alt="" loading="lazy" referrerPolicy="no-referrer" />
    ) : (
      <span className="thumb-empty"><TShirt aria-hidden /></span>
    );
  const shift = (i: number, by: number) => {
    const next = [...worn];
    const [piece] = next.splice(i, 1);
    next.splice(i + by, 0, piece!);
    wear(next);
  };

  return (
    <>
      <Group title="Wearing">
        {worn.length === 0 && <p className="hint">Nothing yet. Pick a piece below, and it is put on at once.</p>}
        {worn.map((piece, i) => {
          const known = all.find((p) => p.item === piece.item);
          const name = known?.name ?? knobName(piece.item.split("/").at(-1)!.replace(/^WI_/, ""));
          const off = () => wear(worn.filter((_, k) => k !== i));
          const acts = (): Acts => [
            i > 0 && { label: "Put under the rest", icon: ArrowDown, do: () => shift(i, -1) },
            i < worn.length - 1 && { label: "Put over the rest", icon: ArrowUp, do: () => shift(i, 1) },
            Boolean(known?.card?.page) && { label: "Open its page on Fab", icon: ArrowSquareOut, do: () => window.open(known!.card!.page!, "_blank", "noopener") },
            { label: "Take off", icon: X, removes: true, do: off },
          ];
          const knobs = Object.entries(state?.clothes?.[piece.item] ?? {});
          const set = (knob: string, value: unknown) =>
            wear(worn.map((p, k) => (k === i ? { ...p, set: { ...p.set, [knob]: value } } : p)) as CastPiece[], `clothes.${i}.${knob}`);
          return (
            <details key={piece.item} className="garment" {...menu(name, acts)}>
              <summary>
                {picture(known)}
                <span>
                  {name}
                  {state?.lacking?.includes(piece.item) && <small className="warn">Not in this game yet</small>}
                </span>
                <button type="button" className="btn icon" aria-label={`Take off ${name}`} title="Take off" onClick={(e) => (e.preventDefault(), off())}>
                  <X aria-hidden />
                </button>
              </summary>
              {state?.lacking?.includes(piece.item) && piece.from && (
                <button type="button" className="btn" disabled={!live} onClick={() => ask({ fetch: piece.from! })}>
                  <DownloadSimple aria-hidden /> Fetch it from Fab
                </button>
              )}
              {knobs.length === 0 && <p className="hint">{live ? "This piece comes as it is." : `Colour and cloth can be changed once ${id} is on the stage.`}</p>}
              <div className="swatches">
                {knobs.map(([knob, plain]) => {
                  const now = piece.set?.[knob] ?? plain;
                  return Array.isArray(plain) ? (
                    <label key={knob} className="swatch" style={{ "--c": hexOf(now as number[]) } as CSSProperties}>
                      <input type="color" value={hexOf(now as number[])} onChange={(e) => set(knob, lightOf(e.target.value))} />
                      {knobName(knob).replace(/ ?colou?r ?/i, " ").trim()}
                    </label>
                  ) : null;
                })}
              </div>
              {knobs.map(([knob, plain]) => {
                const now = piece.set?.[knob] ?? plain;
                if (typeof plain === "boolean") {
                  return (
                    <button key={knob} type="button" className="btn" aria-pressed={now === true} onClick={() => set(knob, now !== true)}>
                      {knobName(knob)}
                    </button>
                  );
                }
                if (typeof plain !== "number") return null;
                const max = Math.max(1, plain * 2);
                return <Slider key={knob} label={knobName(knob)} min={Math.min(0, plain * 2)} max={max} step={max / 100} value={Number(now)} shown={Number(now).toFixed(2)} onChange={(n) => set(knob, n)} />;
              })}
            </details>
          );
        })}
      </Group>
      <Group title="Your wardrobe">
        <div className="shelf-grid">
          {all.map((piece) => (
            <button key={piece.item} type="button" aria-pressed={worn.some((p) => p.item === piece.item)} title={piece.card ? `${piece.card.name}, by ${piece.card.by}` : undefined} onClick={() => toggle(piece.item, piece.card?.id)}>
              {picture(piece)}
              {piece.name}
            </button>
          ))}
        </div>
      </Group>
      <Group title="More, ready and free">
        {!on ? (
          <div className="offer">
            <p className="hint">
              <Sign of="fab" /> Fab is Epic's market. Its free clothes fit themselves to the body, and what you fetch once stays on this computer for all your games.
            </p>
            <button type="button" className="btn primary" onClick={() => void studioApi.allowTool("fab", true).then(load, complain)}>
              Use Fab
            </button>
          </div>
        ) : !live ? (
          <p className="hint">Put {id} on the stage to look for clothes.</p>
        ) : (
          <>
            <form
              className="search"
              role="search"
              onSubmit={(e) => {
                e.preventDefault();
                look(words);
              }}
            >
              <MagnifyingGlass aria-hidden />
              <input type="search" name="clothes" aria-label="Search clothes" placeholder="Leather jacket, cargo pants" value={words} onChange={(e) => setWords(e.target.value)} />
            </form>
            <div className="chips">
              {KINDS.map((kind) => (
                <button
                  key={kind}
                  type="button"
                  className="btn"
                  aria-pressed={wardrobe?.found?.words === kind.toLowerCase()}
                  onClick={() => {
                    setWords(kind);
                    look(kind.toLowerCase());
                  }}
                >
                  {kind}
                </button>
              ))}
            </div>
            {fab?.need && <Hurdle need={fab.need} signing={fab.signing} page={found[0]?.page} sign={() => ask({ sign: true })} again={() => fab.owed.forEach((listing) => ask({ fetch: listing }))} />}
            {fab?.problem && (
              <p className="hint bad" role="alert">
                {fab.problem}
              </p>
            )}
            {fab?.looking && found.length === 0 && <Loading small what="Looks for clothes" />}
            {!fab?.looking && !none && found.length === 0 && !wardrobe?.found?.more && <p className="hint">Nothing free by that name. Try one word, in English.</p>}
            <ul className="cards" aria-busy={fab?.looking}>
              {found.map((card) => (
                <Offer
                  key={card.id}
                  card={card}
                  coming={fab?.coming[card.id]}
                  onPick={() => {
                    wishes.add(`${id}/${card.id}`);
                    ask({ fetch: card.id });
                  }}
                />
              ))}
            </ul>
            {wardrobe?.found?.more && (
              // Not disabled: the keyboard would lose its place in the list.
              <button type="button" className="btn" aria-busy={fab?.looking} onClick={() => fab?.looking || look(wardrobe.found!.words, true)}>
                {fab?.looking ? "Looking for more" : "Show more"}
              </button>
            )}
            <p className="hint">
              <Sign of="fab" /> From Fab, only what is free.
            </p>
          </>
        )}
      </Group>
    </>
  );
}

function Offer({ card, coming, onPick }: { card: Garment; coming: number | undefined; onPick: () => void }) {
  const acts = (): Acts => [
    { label: "Fetch and put on", icon: DownloadSimple, do: onPick },
    Boolean(card.page) && { label: "Open its page on Fab", icon: ArrowSquareOut, do: () => window.open(card.page!, "_blank", "noopener") },
  ];
  return (
    <li {...menu(card.name, acts)}>
      <button type="button" title={`${card.name}, by ${card.by}`} disabled={coming !== undefined} aria-busy={coming !== undefined} onClick={onPick}>
        {card.picture ? <img src={card.picture} alt="" loading="lazy" referrerPolicy="no-referrer" /> : <span className="thumb-empty"><TShirt aria-hidden /></span>}
        <span>{card.name}</span>
        <small>{coming === undefined ? card.by : coming > 0 ? `${Math.round(coming)} MB so far` : "On its way"}</small>
      </button>
    </li>
  );
}

/** What only the person can do, said once and with the way there. */
function Hurdle(props: { need: "sign-in" | "terms"; signing: boolean; page?: string | null | undefined; sign: () => void; again: () => void }) {
  return props.need === "sign-in" ? (
    <div className="offer" role="status">
      <p className="hint">{props.signing ? "Epic waits for you in your browser. This goes on by itself when you are signed in." : "Fab gives its clothes to people with a free Epic account. You sign in at Epic, in your own browser, once."}</p>
      <button type="button" className={props.signing ? "btn" : "btn primary"} onClick={props.sign}>
        <SignIn aria-hidden /> {props.signing ? "Open the sign-in again" : "Sign in at Epic"}
      </button>
    </div>
  ) : (
    <div className="offer" role="status">
      <p className="hint">Before the first piece, Fab wants you to read and accept its terms. Open a listing, choose Add to library, and accept. Then come back.</p>
      <div className="chips">
        <a className="btn primary" href={props.page ?? "https://www.fab.com"} target="_blank" rel="noreferrer">
          <ArrowSquareOut aria-hidden /> Open Fab
        </a>
        <button type="button" className="btn" onClick={props.again}>
          I have accepted them
        </button>
      </div>
    </div>
  );
}
