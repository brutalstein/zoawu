import { MagicWand } from "@phosphor-icons/react";
import { useState, type FormEvent } from "react";
import type { Paper } from "./papers";
import { SignPicker } from "./Sign";

/** Who can work from words: `claude`, or `ollama/<model>`, with a name to show. */
export type Mind = readonly [id: string, name: string];

export const askOf = ([id]: Mind) => {
  const [tool = "", model] = id.split(/\/(.*)/);
  return { tool, model };
};
export const nameOfTool = (minds: readonly Mind[], tool: string) => minds.find(([id]) => id.split("/")[0] === tool)?.[1] ?? "The writer";

/** The one the person took, else the one of the game's tool set, else whoever is there. */
export function useMind(minds: readonly Mind[], picked: string | undefined) {
  const [asked, setMind] = useState<string>();
  const mind = minds.find(([id]) => id === asked) ?? minds.find(([id]) => id.split("/")[0] === picked) ?? minds[0];
  return { mind, setMind };
}

/** Changes by words. While somebody else thinks, the hands stay free. */
export function useWords(props: {
  minds: readonly Mind[];
  picked: string | undefined;
  notify: (message: string) => void;
  /** Hands it over. What comes of it is seen in the room. */
  work: (ask: string, mind: ReturnType<typeof askOf>, papers: readonly Paper[]) => Promise<unknown>;
}) {
  const { mind, setMind } = useMind(props.minds, props.picked);
  const [busy, setBusy] = useState(false);
  return {
    minds: props.minds,
    mind,
    setMind,
    busy,
    async say(ask: string, papers: readonly Paper[] = []): Promise<boolean> {
      if (!mind) return false;
      setBusy(true);
      try {
        await props.work(ask, askOf(mind), papers);
        return true;
      } catch (error) {
        props.notify(error instanceof Error ? error.message : String(error));
        return false;
      } finally {
        setBusy(false);
      }
    },
  };
}
export type Words = ReturnType<typeof useWords>;

export function Say({ words, hint, what }: { words: Words; hint: string; /** What is changed: "the place". */ what: string }) {
  const [ask, setAsk] = useState("");
  if (!words.mind) {
    return (
      <p>
        Turn on a writer in <a href="#/tools">Tools</a> to change {what} with words.
      </p>
    );
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!ask.trim() || words.busy) return;
    if (await words.say(ask.trim())) setAsk("");
  }
  return (
    <form onSubmit={(e) => void submit(e)}>
      <input name="ask" aria-label="What should change" autoComplete="off" maxLength={2000} placeholder={hint} value={ask} onChange={(e) => setAsk(e.target.value)} />
      {words.minds.length > 1 && (
        <SignPicker bare label="Who does it" options={words.minds.map(([id, name]) => ({ id, name }))} value={words.mind[0]} onChange={words.setMind} />
      )}
      <button type="submit" className="btn icon" aria-label="Change it" title="Change it" disabled={!ask.trim() || words.busy}>
        <MagicWand aria-hidden />
      </button>
    </form>
  );
}
