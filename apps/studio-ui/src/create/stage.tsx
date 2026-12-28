import { ArrowCounterClockwise, ArrowsClockwise, Camera, GridFour } from "@phosphor-icons/react";
import { useRef, useState, type ReactNode } from "react";
import type { ViewerHandle, ViewMode } from "../shared/Viewer";

/** What both ways to make a thing show on their stage. */
export const VIEW_MODES: Array<[ViewMode, string]> = [
  ["textured", "Textured"],
  ["clay", "Clay"],
  ["wire", "Wireframe"],
  ["normals", "Normals"],
];

export function saveAs(bytes: Blob, fileName: string) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(bytes);
  link.download = fileName;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

export function Fact({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}

/** How the model is looked at. */
export function useLook() {
  const [mode, setMode] = useState<ViewMode>("textured");
  const [spin, setSpin] = useState(false);
  const [grid, setGrid] = useState(true);
  const viewer = useRef<ViewerHandle | null>(null);
  return { mode, setMode, spin, setSpin, grid, setGrid, viewer };
}

export function LookTools({ look, name, notify }: { look: ReturnType<typeof useLook>; name: string; notify: (message: string) => void }) {
  const { spin, setSpin, grid, setGrid, viewer } = look;
  return (
    <div className="tools glass">
      <button type="button" aria-label="Rotate model" title="Rotate model" aria-pressed={spin} onClick={() => setSpin(!spin)}>
        <ArrowsClockwise aria-hidden />
      </button>
      <button type="button" aria-label="Show grid" title="Show grid" aria-pressed={grid} onClick={() => setGrid(!grid)}>
        <GridFour aria-hidden />
      </button>
      <button type="button" aria-label="Reset camera" title="Reset camera" onClick={() => viewer.current?.resetCamera()}>
        <ArrowCounterClockwise aria-hidden />
      </button>
      <button
        type="button"
        aria-label="Save image"
        title="Save image"
        onClick={() => {
          void viewer.current?.snapshot().then((b) => b && saveAs(b, `${name}.png`), (e: Error) => notify(e.message));
        }}
      >
        <Camera aria-hidden />
      </button>
    </div>
  );
}

/** Counted from the file itself. */
export function trianglesOf(glb: ArrayBuffer): number {
  const json = JSON.parse(new TextDecoder().decode(new Uint8Array(glb, 20, new DataView(glb).getUint32(12, true)))) as {
    accessors: Array<{ count: number }>;
    meshes: Array<{ primitives: Array<{ indices?: number; attributes: { POSITION: number } }> }>;
  };
  return json.meshes.flatMap((m) => m.primitives).reduce((sum, p) => sum + Math.floor(json.accessors[p.indices ?? p.attributes.POSITION]!.count / 3), 0);
}
