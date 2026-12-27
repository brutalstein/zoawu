import type { CSSProperties } from "react";
import { designApi, type DesignWork } from "../shared/api";
import { usePicture } from "../shared/useRecipe";

const PARTS: Record<NonNullable<DesignWork["part"]>, string> = {
  loads: "Wakes up your graphics card",
  draws: "Draws the picture",
  saves: "Finishes the picture",
  cuts: "Cuts it out of the picture",
  rough: "Finds the rough shape",
  fine: "Works out the fine shape",
  solid: "Turns it into a solid surface",
  paints: "Paints the surface",
  joins: "Puts the model together",
};
const WAITS = { waits: "Waits until your computer is free", words: "Finds the best words", picture: "Begins the picture", shape: "Begins the model" };

const leftIn = (seconds: number) => (seconds < 50 ? "Less than a minute left" : `About ${Math.round(seconds / 60) || 1} ${Math.round(seconds / 60) > 1 ? "minutes" : "minute"} left`);

/** What is being made, while it is made: the colour rises in the picture as far as the program has come. */
export function Making(props: { projectId: string; design: string; n: number | undefined; work: DesignWork; stop: () => void }) {
  const { work, n } = props;
  const picture = usePicture((name) => designApi.picture(props.projectId, props.design, Number(name)), `${props.projectId}/${props.design}`, n === undefined ? undefined : String(n));
  const percent = work.done === undefined ? undefined : Math.floor(work.done * 100);
  const says = work.part ? PARTS[work.part] : WAITS[work.now];
  return (
    <div className="design-picture making-now" data-now={work.now} style={{ "--percent": percent ?? 0 } as CSSProperties}>
      <div>
        {picture && <img src={picture.url} alt="" />}
        {picture && work.now === "shape" && <img className="made" src={picture.url} alt="" />}
        <span className="dots" aria-hidden />
        {work.now === "shape" && percent !== undefined && <span className="edge" aria-hidden />}
        <div className="making-card">
          <div className="making-head">
            {percent !== undefined && <strong aria-hidden />}
            <p key={says} role="status">
              {says}
              {work.turn && <small>{work.turn.join(" of ")}</small>}
            </p>
          </div>
          <div className="making-bar" role="progressbar" aria-label="How far it is" aria-valuenow={percent} aria-valuetext={percent === undefined ? says : `${percent} percent`}>
            <span data-open={percent === undefined || undefined} />
          </div>
          <div className="making-foot">
            <small>{work.left !== undefined && leftIn(work.left)}</small>
            <button type="button" className="btn" onClick={props.stop}>
              Stop
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
