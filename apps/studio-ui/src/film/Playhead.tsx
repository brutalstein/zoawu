import { Pause, Play } from "@phosphor-icons/react";
import { Slider } from "../shared/parts";

export function Playhead(props: { playing: boolean; onPlay: () => void; time: number; seconds: number; onSeek: (time: number) => void }) {
  return (
    <div className="playhead">
      <button type="button" className="btn icon" aria-label={props.playing ? "Pause" : "Play"} onClick={props.onPlay}>
        {props.playing ? <Pause aria-hidden weight="fill" /> : <Play aria-hidden weight="fill" />}
      </button>
      <Slider label="Moment" min={0} max={Math.max(0.1, props.seconds)} step={0.02} value={Math.min(props.time, props.seconds)} shown={`${props.time.toFixed(1)} s`} onChange={props.onSeek} />
    </div>
  );
}
