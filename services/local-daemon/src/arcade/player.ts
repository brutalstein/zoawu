import { ARCADE_PLAYER_VERSION, BotActionSchema, BotObservationSchema, type BotAction, type BotObservation } from "@zoawu/contracts";
import { botPage, botScript } from "@zoawu/engine-adapters";
import type { Browser, CDPSession, JSHandle, Page } from "playwright-core";

/** What the shell of a light game tells about a round. The game cannot reach it: it stands in a frame of another origin. */
export interface Look {
  phase: "title" | "play" | "paused" | "over";
  round: number;
  won: boolean;
  /** The level that the shell opened, whatever the game says about it. 0 without levels. */
  stage: number;
  score: number; peakScore: number;
  level: number; peakLevel: number;
  lives: number | null;
  /** So often a hand reached the game in this round, and how often when it ended. The shell counts it. */
  hands: number; wonBy: number | null;
  /** So long this round was played, without pauses. */
  seconds: number;
  /** The clock of the game in this round. It runs behind on a device that does not keep up. */
  time: number;
  things: number; calls: number;
  /** What the game sent that no game may send. */
  refused: number;
  faults: string[];
  goals: BotObservation["goals"];
  W: number; H: number;
  box: { left: number; top: number; width: number; height: number };
}
type Seen = Look & Pick<BotObservation, "best" | "keys" | "pointer"> & { seen: string | null };
/** The shell hands this to whoever asks for it in its own page. */
export interface Control {
  started(): Promise<boolean>;
  begin(level?: number): void;
  seed(n: number): void;
  look(): Promise<Look>;
  see(): Promise<Seen>;
  frames(): number[];
  /** Whether a picture of the browser (JPEG, base64) shows more than one color where the game stands. */
  drawn(jpeg: string): Promise<boolean>;
}
/** The shell hears this event in its own page. No other origin can send it. */
export const takeControl = async (page: Page): Promise<JSHandle<Control>> =>
  (await page.evaluateHandle(`(() => { let given; dispatchEvent(new CustomEvent("zoawu:try", { detail: (control) => void (given = control) })); return given; })()`)) as JSHandle<Control>;

/** The page of the player needs an address, or Chrome lets no closed frame stand in it. Nothing is asked from the network. */
export const GAME_AT = "https://game.zoawu.invalid/";
/** Opens a page from memory. Everything else that it asks for is refused. */
export async function openAlone(page: Page, html: string, headers: Record<string, string> = {}): Promise<void> {
  let given = false;
  await page.context().route("**/*", (route) => {
    if (given || route.request().url() !== GAME_AT) return route.abort();
    given = true;
    return route.fulfill({ contentType: "text/html; charset=utf-8", headers, body: html });
  });
  await page.goto(GAME_AT, { waitUntil: "load", timeout: 0 }); // the trial has a limit of its own
}

const THINKS_MS = 5_000;
const STARTS_MS = 60_000;
/** Twelve times a second, as a quick hand. */
const EVERY_MS = 80;

type Answer = { act?: string; fault?: string };
interface Room { ask(text: string, most: number): Promise<Answer>; close(): void }

/** Where the players of games think: one empty page for a trial, and in it a worker for each game that is played. */
export class BotRoom {
  private constructor(private readonly page: Page, private readonly code: string) {}

  static async open(browser: Browser, code: string): Promise<BotRoom> {
    const context = await browser.newContext(), page = await context.newPage();
    // Without an origin of its own there is no disk either, on which one player could leave a word for the next.
    await openAlone(page, botPage(), { "content-security-policy": "sandbox allow-scripts" });
    return new BotRoom(page, botScript(code));
  }

  async player(): Promise<Player> {
    const room = (await this.page.evaluateHandle(`openBot(${JSON.stringify(this.code)})`)) as JSHandle<Room>;
    return new Player(room);
  }

  close = (): Promise<void> => this.page.context().close();
}

/** The game's own player. It gets a copy of what is seen and answers what a hand does. Nothing it says is trusted. */
export class Player {
  private asked = false;
  constructor(private readonly room: JSHandle<Room>) {}

  async act(look: BotObservation): Promise<{ act: BotAction } | { fault: string }> {
    // The first answer waits until the worker runs at all.
    const most = this.asked ? THINKS_MS : STARTS_MS;
    this.asked = true;
    const { act, fault } = await this.room.evaluate((room, [text, most]) => room.ask(text as string, most as number), [JSON.stringify(look), most] as const);
    if (fault !== undefined || act === undefined) return { fault: `bot(look, memory): ${fault ?? "no answer"}` };
    const read = BotActionSchema.safeParse(JSON.parse(act));
    return read.success ? { act: read.data } : { fault: `bot(look, memory) answered ${act.slice(0, 160)}, and no hand can do that. ${read.error.issues[0]?.path.join(".") ?? ""}: ${read.error.issues[0]?.message ?? ""}` };
  }
  close = (): Promise<void> => this.room.evaluate((room) => room.close());
}

const CODES = { left: "ArrowLeft", right: "ArrowRight", up: "ArrowUp", down: "ArrowDown", action: "Space", other: "KeyX", run: "ShiftLeft", low: "KeyC", use: "KeyE" } as const;
type KeyName = keyof typeof CODES;
/** So far a stroke over the picture turns the head in first person, for each of its points: see the shell. */
const PER_POINT = 0.005;

/**
 * Does with the browser what a hand does with the device: the same mouse, touch and key events reach the page as from a
 * person, and go the same way through it. A finger that leaves the picture stays at its edge.
 */
export class Hands {
  private down: { x: number; y: number } | undefined;
  private held: readonly KeyName[] = [];
  constructor(private readonly page: Page, private readonly cdp: CDPSession, private readonly touch: boolean) {}

  private at = ({ W, H, box }: Look, x: number, y: number) => {
    const inside = (v: number, most: number) => Math.min(most - 1, Math.max(1, v));
    return { x: box.left + (inside(x, W) / W) * box.width, y: box.top + (inside(y, H) / H) * box.height };
  };
  private async point(kind: "press" | "move" | "release", at: { x: number; y: number }): Promise<void> {
    if (this.touch) await this.cdp.send("Input.dispatchTouchEvent", { type: kind === "press" ? "touchStart" : kind === "move" ? "touchMove" : "touchEnd", touchPoints: kind === "release" ? [] : [at] });
    else await this.cdp.send("Input.dispatchMouseEvent", { type: kind === "press" ? "mousePressed" : kind === "move" ? "mouseMoved" : "mouseReleased", ...at, button: kind === "move" && !this.down ? "none" : "left", buttons: kind === "release" || (kind === "move" && !this.down) ? 0 : 1, clickCount: kind === "move" ? 0 : 1 });
    this.down = kind === "release" || (kind === "move" && !this.down) ? undefined : at;
  }
  private lift = async () => { if (this.down) await this.point("release", this.down); };
  private async along(look: Look, points: ReadonlyArray<readonly [number, number]>): Promise<void> {
    await this.lift();
    for (const [i, [x, y]] of points.entries()) await this.point(i ? "move" : "press", this.at(look, x, y));
    await this.lift();
  }

  async do(act: BotAction, look: Look): Promise<void> {
    const { W, H } = look, hold = act.hold ?? [];
    for (const name of this.held) if (!hold.includes(name)) await this.page.keyboard.up(CODES[name]);
    for (const name of hold) if (!this.held.includes(name)) await this.page.keyboard.down(CODES[name]);
    this.held = hold;
    if (act.key && !hold.includes(act.key)) await this.page.keyboard.press(CODES[act.key], { delay: 50 });
    // A finger steers by lying on the screen, a mouse by going over it.
    if (act.move) await this.point(this.touch && !this.down ? "press" : "move", this.at(look, ...act.move));
    if (act.tap) await this.along(look, [act.tap]);
    if (act.press) await this.point(this.down ? "move" : "press", this.at(look, ...act.press));
    else if (act.press === false) await this.lift();
    if (act.swipe) {
      const [dx, dy] = ({ left: [-90, 0], right: [90, 0], up: [0, -90], down: [0, 90] } as const)[act.swipe];
      await this.along(look, [[W / 2, H / 2], [W / 2 + dx, H / 2 + dy]]);
    }
    if (act.look) {
      const [x, y] = act.look.map((radians, i) => Math.min(0.45, Math.max(-0.45, radians / PER_POINT / [W, H][i]!)) * [W, H][i]!) as [number, number];
      await this.along(look, Array.from({ length: 5 }, (_, i) => [W / 2 + x * (i / 4 - 0.5), H / 2 + y * (i / 4 - 0.5)] as const));
    }
    if (act.drag) {
      const [a, b, c, d] = act.drag;
      await this.along(look, Array.from({ length: 7 }, (_, i) => [a + ((c - a) * i) / 6, b + ((d - b) * i) / 6] as const));
    }
  }
  async rest(): Promise<void> {
    await this.lift();
    for (const name of this.held) await this.page.keyboard.up(CODES[name]);
    this.held = [];
  }
}

/** The game plays itself until somebody says stop: it is looked at, its player is asked, and hands do the answer. */
export function playing(control: JSHandle<Control>, player: Player, hands: Hands, tell: (fault: string) => void): { stop: () => Promise<void>; turns: () => number } {
  let on = true, turns = 0;
  const failed = (fault: string) => { turns = Infinity; tell(fault); }; // no more turns are to be waited for
  const over = (async () => {
    while (on) {
      const began = Date.now(), seen = await control.evaluate((c) => c.see());
      if (seen.phase === "play") {
        if (seen.seen === null) return failed("The game has no observe(Z), so its player sees nothing. bot(look, memory) runs outside the game and knows only what observe(Z) returns as plain data. A bot(Z) of the old kind must be rewritten that way.");
        const { W, H, round, stage, time, score, best, level, lives, goals, keys, pointer } = seen;
        const look = BotObservationSchema.parse({ v: ARCADE_PLAYER_VERSION, W, H, round, stage, time, score, best, level, lives, goals, keys, pointer, seen: JSON.parse(seen.seen) });
        const answer = await player.act(look);
        if (!on) break;
        if ("fault" in answer) return failed(answer.fault);
        await hands.do(answer.act, seen);
        turns++;
      }
      const left = EVERY_MS - (Date.now() - began);
      if (on && left > 0) await new Promise((next) => setTimeout(next, left));
    }
  })();
  over.catch((error: unknown) => {
    // When the browser is closed under it, there is nothing left to play.
    const said = String(error instanceof Error ? error.message : error);
    if (on && !/closed|destroyed|detached/i.test(said)) failed(`Its player cannot see the game: ${said.slice(0, 300)}`);
  });
  return { turns: () => turns, stop: async () => { on = false; await over.catch(() => undefined); await hands.rest().catch(() => undefined); } };
}
