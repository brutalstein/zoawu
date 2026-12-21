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

export function Thumb({ asset, size }: { asset: AssetRevision; size: number }) {
  const [url, setUrl] = useState<string>();
  const hash = asset.preview_hash;
  useEffect(() => {
    if (!hash) return;
    let objectUrl: string | undefined;
    let stale = false;
    loadArtifact(hash)
      .then((bytes) => {
        if (stale) return;
        objectUrl = URL.createObjectURL(new Blob([bytes], { type: "image/webp" }));
        setUrl(objectUrl);
      })
      .catch(() => undefined); // the placeholder stays
    return () => {
      stale = true;
      setUrl(undefined);
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [hash]);
  return url ? (
    <img src={url} alt="" width={size} height={size} />
  ) : (
    <span className="thumb-empty" style={{ width: size, height: size }}>
      <Cube aria-hidden />
    </span>
  );
}
