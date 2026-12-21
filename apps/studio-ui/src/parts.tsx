import type { AssetRevision } from "@zoawu/contracts";
import { Cube } from "@phosphor-icons/react";
import { useEffect, useState } from "react";
import { loadArtifact } from "./api";

export function latestRevisions(assets: AssetRevision[]): AssetRevision[] {
  const latest = new Map<string, AssetRevision>();
  for (const asset of assets) {
    const current = latest.get(asset.asset_id);
    if (!current || asset.revision > current.revision) latest.set(asset.asset_id, asset);
  }
  return [...latest.values()].sort((a, b) => b.created_at.localeCompare(a.created_at));
}

export function formatBytes(bytes: number): string {
  return bytes >= 1_000_000 ? `${(bytes / 1_000_000).toFixed(1)} MB` : `${Math.round(bytes / 1000)} KB`;
}

/** Object URL for a stored file, or undefined until it has loaded. */
function useArtifactUrl(hash: string | undefined, type: string): string | undefined {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    if (!hash) return;
    let objectUrl: string | undefined;
    let stale = false;
    loadArtifact(hash)
      .then((bytes) => {
        if (stale) return;
        objectUrl = URL.createObjectURL(new Blob([bytes], { type }));
        setUrl(objectUrl);
      })
      .catch(() => undefined); // the placeholder stays
    return () => {
      stale = true;
      setUrl(undefined);
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [hash, type]);
  return url;
}

export function Recording({ hash }: { hash: string }) {
  const url = useArtifactUrl(hash, "audio/wav");
  return url ? <audio controls src={url} aria-label="Sound of the playthrough" /> : null;
}

export function Frame({ hash, alt }: { hash: string; alt: string }) {
  const url = useArtifactUrl(hash, "image/png");
  return url ? <img src={url} alt={alt} width={1600} height={900} /> : <span className="thumb-empty" />;
}

export function Thumb({ asset, size }: { asset: AssetRevision; size: number }) {
  const url = useArtifactUrl(asset.preview_hash, "image/webp");
  return url ? (
    <img src={url} alt="" width={size} height={size} />
  ) : (
    <span className="thumb-empty" style={{ width: size, height: size }}>
      <Cube aria-hidden />
    </span>
  );
}

/** Native radios, so arrow keys and focus work without extra code. */
export function Segments<T extends string | number>(props: {
  label?: string;
  labelledBy?: string;
  options: ReadonlyArray<readonly [T, string]>;
  value: T;
  onChange: (value: T) => void;
}) {
  const group = props.label ?? props.labelledBy;
  return (
    <div className="segments" role="radiogroup" aria-label={props.label} aria-labelledby={props.labelledBy}>
      {props.options.map(([id, label]) => (
        <label key={id}>
          <input type="radio" name={group} checked={props.value === id} onChange={() => props.onChange(id)} />
          <span>{label}</span>
        </label>
      ))}
    </div>
  );
}

export function Slider(props: {
  label: string;
  min: number;
  max: number;
  step: number;
  value: number;
  shown: string;
  onChange: (value: number) => void;
}) {
  const fill = ((props.value - props.min) / (props.max - props.min)) * 100;
  return (
    <label className="slider">
      <span>{props.label}</span>
      <output>{props.shown}</output>
      <input
        type="range"
        name={props.label.toLowerCase()}
        min={props.min}
        max={props.max}
        step={props.step}
        value={props.value}
        aria-valuetext={props.shown}
        style={{ ["--fill" as string]: `${fill}%` }}
        onChange={(e) => props.onChange(Number(e.target.value))}
      />
    </label>
  );
}
