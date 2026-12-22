/** The last picture of a place, kept in the browser: it is there while the editor is not. */
const SHELF = "zoawu-covers";
const address = (place: string) => `/cover/${encodeURIComponent(place)}`;

export async function keepCover(place: string, video: HTMLVideoElement): Promise<void> {
  if (video.videoWidth === 0) return;
  const canvas = new OffscreenCanvas(1280, 720);
  canvas.getContext("2d")!.drawImage(video, 0, 0, 1280, 720);
  const picture = await canvas.convertToBlob({ type: "image/webp", quality: 0.8 });
  await (await caches.open(SHELF)).put(address(place), new Response(picture));
}

export async function coverOf(place: string): Promise<Blob | undefined> {
  return (await (await caches.open(SHELF)).match(address(place)))?.blob();
}
