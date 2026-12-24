import type { Config, PixelStreaming } from "@epicgames-ps/lib-pixelstreamingfrontend-ue5.8";
import { useEffect, useRef, useState, type PointerEvent, type ReactNode } from "react";
import { worldApi } from "./api";
import { keepCover, useCover } from "./cover";

export interface LivePress {
  /** 0 to 1 from the top left of the picture. */
  x: number;
  y: number;
}
interface LiveProps {
  /** Whose picture it is: the last one is kept under this name. Without a name it is not kept. */
  place?: string;
  /** The editor is up and sends its picture. */
  on: boolean;
  /** The game runs: mouse and keys are the player's, and the mouse stays in the picture. */
  playing: boolean;
  label: string;
  onDown: (at: LivePress) => void;
  onMove: (at: LivePress) => void;
  onUp: (at: LivePress) => void;
  /** A short press of the right button that turned nothing. `x` and `y` are in the window. */
  onMenu: (at: LivePress, x: number, y: number) => void;
  /** Turns of the wheel while something is held. True when they were used. */
  onWheel: (delta: number, shift: boolean) => boolean;
  children?: ReactNode;
}

const PATIENCE_MS = 20_000;
const TURN_PX = 5;
const TAP_MS = 400;
let known: Promise<void> | undefined;
/**
 * The player asks the browser which videos it can show, and the first answer holds the whole page up for about a second.
 * An offer to nobody finds it out beside the page, so the player hears it at once.
 */
const knowVideos = () =>
  (known ??= (async () => {
    const nobody = new RTCPeerConnection();
    nobody.addTransceiver("video", { direction: "recvonly" });
    await nobody.createOffer().finally(() => nobody.close());
  })().catch(() => undefined)); // the player finds out by itself then

/** False when the page has been out of sight for a while: the editor need not draw for it then. */
function useShown(): boolean {
  const [shown, setShown] = useState(true);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const look = () => {
      clearTimeout(timer);
      if (document.hidden) timer = setTimeout(() => setShown(false), PATIENCE_MS);
      else setShown(true);
    };
    document.addEventListener("visibilitychange", look);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", look);
    };
  }, []);
  return shown;
}

/**
 * The editor's own viewport, live. The left button is the hand of the Studio; the right one turns the
 * camera, and with W A S D it flies: that goes to the editor directly, without a way around.
 */
export function Live(props: LiveProps) {
  const shown = useShown();
  const host = useRef<HTMLDivElement>(null);
  const stream = useRef<{ config: Config; player: PixelStreaming }>(undefined);
  const [seen, setSeen] = useState(false);
  const now = useRef(props);
  now.current = props;
  const held = useRef(false);

  const on = props.on && (shown || props.playing);
  useEffect(() => {
    if (!on) return;
    let stopped = false;
    let again: ReturnType<typeof setTimeout>;
    const retry = (delay: number) => {
      if (!stopped) again = setTimeout(() => void start().catch(() => retry(2000)), delay);
    };
    const start = async () => {
      await knowVideos(); // before the import: the player asks as soon as it is loaded
      if (stopped) return;
      const [{ Config, PixelStreaming, Logger, LogLevel }, { address }] = await Promise.all([import("@epicgames-ps/lib-pixelstreamingfrontend-ue5.8"), worldApi.live()]);
      if (stopped || !host.current) return;
      Logger.InitLogging(LogLevel.Error, false);
      const config = new Config({
        initialSettings: { ss: address, AutoPlayVideo: true, AutoConnect: true, StartVideoMuted: true, HoveringMouse: true, KeyboardInput: false, TouchInput: false, MatchViewportRes: false, WaitForStreamer: true },
      });
      const player = new PixelStreaming(config, { videoElementParent: host.current });
      stream.current = { config, player };
      player.addEventListener("playStream", () => setSeen(true));
      const lost = () => {
        if (stopped || stream.current?.player !== player) return;
        setSeen(false);
        end();
        retry(1000);
      };
      player.addEventListener("webRtcDisconnected", lost);
      player.addEventListener("webRtcFailed", lost);
    };
    const end = () => {
      const old = stream.current;
      stream.current = undefined;
      old?.player.disconnect();
      host.current?.replaceChildren();
    };
    void start().catch(() => retry(2000));
    return () => {
      stopped = true;
      clearTimeout(again);
      setSeen(false);
      end();
    };
  }, [on]);

  // The last picture stays for the time without the editor.
  const { place } = props;
  const cover = useCover(place ?? "", props.on);
  useEffect(() => {
    if (!seen || props.playing || !place) return;
    const keep = () => {
      const video = host.current?.querySelector("video");
      if (video) void keepCover(place, video).catch(() => undefined);
    };
    const timer = setInterval(keep, 8000);
    return () => clearInterval(timer);
  }, [seen, props.playing, place]);

  const flag = (name: string, on: boolean) => stream.current?.config.setFlagEnabled(name as never, on);
  useEffect(() => {
    flag("HoveringMouse", !props.playing);
    flag("KeyboardInput", props.playing);
    if (props.playing) host.current?.focus({ preventScroll: true });
    else if (document.pointerLockElement) document.exitPointerLock();
  }, [props.playing, seen]);

  const at = (event: { clientX: number; clientY: number }): LivePress => {
    const box = host.current!.getBoundingClientRect();
    const share = (n: number) => Math.min(1, Math.max(0, n));
    return { x: share((event.clientX - box.left) / box.width), y: share((event.clientY - box.top) / box.height) };
  };
  /** The left button and the finger are ours, everything else is the editor's. */
  const press = (event: PointerEvent) => {
    if (now.current.playing) return;
    if (event.button === 2) {
      flag("KeyboardInput", true);
      const from = { x: event.clientX, y: event.clientY, at: at(event), time: event.timeStamp, way: 0 };
      const turn = (e: globalThis.PointerEvent) => void (from.way += Math.hypot(e.movementX, e.movementY));
      const end = (e: globalThis.PointerEvent) => {
        if (e.button !== 2) return;
        removeEventListener("pointermove", turn, true);
        removeEventListener("pointerup", end, true);
        if (now.current.playing) return;
        flag("KeyboardInput", false);
        if (seen && from.way < TURN_PX && e.timeStamp - from.time < TAP_MS) now.current.onMenu(from.at, from.x, from.y);
      };
      addEventListener("pointermove", turn, true);
      addEventListener("pointerup", end, true);
      return;
    }
    event.stopPropagation();
    if (event.button !== 0 || !seen || held.current) return;
    event.preventDefault();
    host.current?.focus({ preventScroll: true });
    held.current = true;
    const { pointerId } = event;
    now.current.onDown(at(event));
    const move = (e: globalThis.PointerEvent) => e.pointerId === pointerId && now.current.onMove(at(e));
    const up = (e: globalThis.PointerEvent) => {
      if (e.pointerId !== pointerId || (e.type === "pointerup" && e.button !== 0)) return;
      removeEventListener("pointermove", move, true);
      removeEventListener("pointerup", up, true);
      removeEventListener("pointercancel", up, true);
      held.current = false;
      now.current.onUp(at(e));
    };
    addEventListener("pointermove", move, true);
    addEventListener("pointerup", up, true);
    addEventListener("pointercancel", up, true);
  };
  useEffect(() => {
    const element = host.current?.parentElement;
    if (!element) return;
    // Before the player hears of it, and a wheel listener of React cannot keep the page from scrolling.
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      if (now.current.onWheel(event.deltaY, event.shiftKey)) event.stopPropagation();
    };
    const mine = (event: globalThis.MouseEvent) => {
      if (!now.current.playing && (held.current || event.button === 0)) event.stopPropagation();
    };
    const kinds = ["pointermove", "pointerup", "mousedown", "dblclick"] as const;
    element.addEventListener("wheel", wheel, { passive: false, capture: true });
    for (const kind of kinds) element.addEventListener(kind, mine, true);
    return () => {
      element.removeEventListener("wheel", wheel, true);
      for (const kind of kinds) element.removeEventListener(kind, mine, true);
    };
  }, []);

  return (
    <div className="live" data-seen={seen || undefined} onPointerDownCapture={press} onContextMenu={(e) => e.preventDefault()}>
      {cover && <img className="cover" src={cover} alt="" />}
      <div ref={host} tabIndex={0} role="application" aria-label={props.label} />
      {props.children}
    </div>
  );
}
