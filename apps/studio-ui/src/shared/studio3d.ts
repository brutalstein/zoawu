/** The page's side of the worker that reads and draws models. Reading one takes long, and nobody should wait for it with a hand on the mouse. */
export type ViewMode = "textured" | "clay" | "wire" | "normals";

export type ModelAsk =
  | { is: "enter"; canvas: OffscreenCanvas }
  | { is: "size"; width: number; height: number; sharp: number }
  | { is: "look"; mode: ViewMode; spin: boolean; grid: boolean; stretch: [number, number, number]; move?: string | undefined }
  /** What a hand does on the canvas, as the event has it. */
  | { is: "hand"; type: string; at: Record<string, unknown> }
  /** Radians around the model and over it, and how many times as far away. */
  | { is: "turn"; around: number; over: number; nearer: number }
  | { is: "reset" }
  | { is: "leave" }
  | { is: "load"; glb: ArrayBuffer }
  | { is: "snapshot" }
  | { is: "picture"; glb: ArrayBuffer };
export type ModelAnswer = { is: "done"; n: number; blob?: Blob; problem?: string } | { is: "lost" };

let worker: Worker | undefined;
let canvas: HTMLCanvasElement | undefined;
let count = 0;
const waiting = new Map<number, { resolve: (blob: Blob | undefined) => void; reject: (error: Error) => void }>();
/** The graphics card gave the picture up: whoever shows the canvas asks for a new one. */
let onLost: (() => void) | undefined;

function drop(why: string) {
  worker?.terminate();
  worker = canvas = undefined;
  for (const { reject } of waiting.values()) reject(new Error(why));
  waiting.clear();
  onLost?.();
}

function hire(): Worker {
  if (worker) return worker;
  worker = new Worker(new URL("./studio3d.worker.ts", import.meta.url), { type: "module" });
  worker.onmessage = ({ data }: MessageEvent<ModelAnswer>) => {
    if (data.is === "lost") return drop("The graphics card took the picture back.");
    const one = waiting.get(data.n);
    waiting.delete(data.n);
    if (data.problem === undefined) one?.resolve(data.blob);
    else one?.reject(new Error(data.problem));
  };
  return worker;
}

export const tellModels = (ask: ModelAsk, hand: Transferable[] = []) => hire().postMessage({ n: 0, ask }, hand);

export function askModels(ask: ModelAsk): Promise<Blob | undefined> {
  const n = ++count;
  return new Promise((resolve, reject) => {
    waiting.set(n, { resolve, reject });
    hire().postMessage({ n, ask });
  });
}

/** The one canvas that models are shown on. It is kept between visits, with the light of its studio. */
export function modelCanvas(lost: () => void): HTMLCanvasElement {
  onLost = lost;
  if (canvas) return canvas;
  canvas = document.createElement("canvas");
  const away = canvas.transferControlToOffscreen();
  tellModels({ is: "enter", canvas: away }, [away]);
  return canvas;
}

/** Empties the stage for the next visit. A canvas that was lost has nobody left who would. */
export function leaveModels(shown: HTMLCanvasElement) {
  onLost = undefined;
  shown.remove();
  if (shown === canvas) tellModels({ is: "leave" });
}

/** A small picture of a model, as the shelf shows it. */
export async function modelPicture(glb: ArrayBuffer): Promise<Blob> {
  const blob = await askModels({ is: "picture", glb });
  if (!blob) throw new Error("No picture came.");
  return blob;
}
