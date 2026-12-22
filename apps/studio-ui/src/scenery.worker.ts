import { Scenery, type Cue } from "./scenery";

let scenery: Scenery | undefined;
addEventListener("message", ({ data }: MessageEvent<Cue>) => {
  if (data.is === "begin") scenery = new Scenery(data);
  else scenery?.hear(data);
});
