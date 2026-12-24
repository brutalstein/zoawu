import { FilePdf, FileText, ImageSquare, Paperclip, X } from "@phosphor-icons/react";
import { useCallback, useEffect, useRef, useState, type ClipboardEvent, type DragEvent } from "react";
import { playApi } from "./api";

/** A file that goes along with a wish: a small picture or plain text, whatever it was before. */
export interface Paper {
  id: string;
  name: string;
  data: Blob;
  /** The picture, to show it. */
  url?: string;
}

const MOST = 8;
const MAX_BYTES = 40 * 1024 * 1024;
/** A mind sees no more in a larger picture, and it would cost more. */
const SIDE = 1024;
const TEXT_CHARS = 60_000;
const SCANNED_PAGES = 4;
const TEXT = /\.(txt|md|markdown|csv|tsv|json|ya?ml|xml|html?|srt|vtt|log|ini|fountain)$/i;
const PICTURE = /\.(png|jpe?g|webp|gif|bmp|avif)$/i;
const ACCEPT = "image/png,image/jpeg,image/webp,image/gif,image/bmp,image/avif,.pdf,.docx,.txt,.md,.csv,.tsv,.json,.yaml,.yml,.xml,.html,.srt,.vtt,.log,.fountain";

type Part = { name: string; data: Blob };
const asText = (name: string, text: string): Part[] => {
  const plain = text.replace(/\r\n?/g, "\n").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  if (!plain) throw new Error(`There are no words in ${name}.`);
  return [{ name, data: new Blob([plain.slice(0, TEXT_CHARS)], { type: "text/plain" }) }];
};
const asJpeg = (canvas: HTMLCanvasElement, name: string) =>
  new Promise<Blob>((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error(`${name} could not be read.`))), "image/jpeg", 0.85));
const sheet = (width: number, height: number) => {
  const canvas = Object.assign(document.createElement("canvas"), { width: Math.max(1, Math.round(width)), height: Math.max(1, Math.round(height)) });
  const paint = canvas.getContext("2d")!;
  paint.fillStyle = "#fff"; // what was clear would turn black
  paint.fillRect(0, 0, canvas.width, canvas.height);
  return { canvas, paint };
};

async function picture(file: File): Promise<Part[]> {
  const image = await createImageBitmap(file).catch(() => {
    throw new Error(`${file.name} is not a picture that can be read.`);
  });
  const by = Math.min(1, SIDE / Math.max(image.width, image.height));
  const { canvas, paint } = sheet(image.width * by, image.height * by);
  paint.drawImage(image, 0, 0, canvas.width, canvas.height);
  image.close();
  return [{ name: file.name, data: await asJpeg(canvas, file.name) }];
}

/** The words of a PDF. One that was scanned has none, so its first pages come as pictures. */
async function pdf(file: File): Promise<Part[]> {
  const [{ getDocument, GlobalWorkerOptions }, worker] = await Promise.all([import("pdfjs-dist"), import("pdfjs-dist/build/pdf.worker.min.mjs?url")]);
  GlobalWorkerOptions.workerSrc = worker.default;
  const opening = getDocument({ data: await file.arrayBuffer() });
  try {
    const book = await opening.promise.catch((error: Error) => {
      throw new Error(error.name === "PasswordException" ? `${file.name} has a password.` : `${file.name} is not a PDF that can be read.`);
    });
    let text = "";
    for (let n = 1; n <= book.numPages && text.length < TEXT_CHARS; n++) {
      const { items } = await (await book.getPage(n)).getTextContent();
      text += `${items.map((item) => ("str" in item ? item.str + (item.hasEOL ? "\n" : "") : "")).join("")}\n\n`;
    }
    if (text.replace(/\s/g, "").length > 40) return asText(file.name, text);
    const pages: Part[] = [];
    for (let n = 1; n <= Math.min(book.numPages, SCANNED_PAGES); n++) {
      const page = await book.getPage(n), size = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: SIDE / Math.max(size.width, size.height) });
      const { canvas } = sheet(viewport.width, viewport.height);
      await page.render({ canvas, viewport }).promise;
      const name = `${file.name.replace(/\.pdf$/i, "")} page ${n}.jpg`;
      pages.push({ name, data: await asJpeg(canvas, name) });
    }
    return pages;
  } finally {
    void opening.destroy();
  }
}

/** The words of a Word document. It is a zip, and one file in it holds them. */
async function word(file: File): Promise<Part[]> {
  const unreadable = new Error(`${file.name} is not a Word document that can be read.`);
  const bytes = new DataView(await file.arrayBuffer());
  const has = (at: number, sign: number) => at >= 0 && at + 4 <= bytes.byteLength && bytes.getUint32(at, true) === sign;
  try {
    let end = bytes.byteLength - 22;
    while (end >= 0 && !has(end, 0x06054b50)) end--;
    for (let at = bytes.getUint32(end + 16, true); has(at, 0x02014b50); ) {
      const [method, packed, name, extra, note, head] = [bytes.getUint16(at + 10, true), bytes.getUint32(at + 20, true), bytes.getUint16(at + 28, true), bytes.getUint16(at + 30, true), bytes.getUint16(at + 32, true), bytes.getUint32(at + 42, true)];
      if (new TextDecoder().decode(new Uint8Array(bytes.buffer, at + 46, name)) === "word/document.xml") {
        const from = head + 30 + bytes.getUint16(head + 26, true) + bytes.getUint16(head + 28, true);
        const raw = new Blob([new Uint8Array(bytes.buffer, from, packed)]);
        const xml = await new Response(method === 8 ? raw.stream().pipeThrough(new DecompressionStream("deflate-raw")) : raw).text();
        const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
        const lines = [...new DOMParser().parseFromString(xml, "application/xml").getElementsByTagNameNS(W, "p")];
        return asText(file.name, lines.map((p) => [...p.getElementsByTagNameNS(W, "*")].map((x) => (x.localName === "t" ? x.textContent : x.localName === "tab" || x.localName === "br" ? " " : "")).join("")).join("\n"));
      }
      at += 46 + name + extra + note;
    }
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("There are no words")) throw error;
  }
  throw unreadable;
}

async function open(file: File): Promise<Part[]> {
  if (file.size > MAX_BYTES) throw new Error(`${file.name} is larger than 40 MB.`);
  if (file.type.startsWith("image/") && file.type !== "image/svg+xml" ? true : PICTURE.test(file.name)) return picture(file);
  if (file.type === "application/pdf" || /\.pdf$/i.test(file.name)) return pdf(file);
  if (/\.docx$/i.test(file.name)) return word(file);
  if (file.type.startsWith("text/") || TEXT.test(file.name)) return asText(file.name, await file.text());
  throw new Error(`${file.name} cannot be read here. Pictures, PDF, Word (.docx) and text files can.`);
}

/** The files that the person puts beside their words, by the button, by dropping them or from the clipboard. */
export function usePapers() {
  const [papers, setPapers] = useState<Paper[]>([]);
  const [reading, setReading] = useState(0);
  const [problem, setProblem] = useState<string>();
  const now = useRef(papers);
  now.current = papers;
  useEffect(() => () => now.current.forEach((p) => p.url && URL.revokeObjectURL(p.url)), []);

  const add = useCallback(async (files: Iterable<File>) => {
    const all = [...files];
    if (!all.length) return;
    setProblem(undefined);
    setReading((n) => n + 1);
    const wrong: string[] = [];
    for (const file of all) {
      try {
        const parts = (await open(file)).map((part): Paper => ({ ...part, id: crypto.randomUUID(), ...(part.data.type === "image/jpeg" && { url: URL.createObjectURL(part.data) }) }));
        const room = Math.max(0, MOST - now.current.length);
        parts.slice(room).forEach((p) => p.url && URL.revokeObjectURL(p.url));
        if (parts.length > room) wrong.push(`At most ${MOST} files go along.`);
        now.current = [...now.current, ...parts.slice(0, room)];
        setPapers(now.current);
      } catch (error) {
        wrong.push(error instanceof Error ? error.message : String(error));
      }
    }
    setReading((n) => n - 1);
    if (wrong.length) setProblem([...new Set(wrong)].join(" "));
  }, []);
  const remove = (id: string) => {
    const gone = now.current.find((p) => p.id === id);
    if (gone?.url) URL.revokeObjectURL(gone.url);
    now.current = now.current.filter((p) => p.id !== id);
    setPapers(now.current);
    setProblem(undefined);
  };
  const clear = () => now.current.forEach((p) => remove(p.id));

  const [over, setOver] = useState(false);
  /** For the field that takes files: they can be dropped on it, and pasted into it. */
  const takes = {
    "data-over": over || undefined,
    onDragOver: (e: DragEvent) => {
      if (!e.dataTransfer.types.includes("Files")) return;
      e.preventDefault();
      setOver(true);
    },
    onDragLeave: (e: DragEvent) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setOver(false),
    onDrop: (e: DragEvent) => {
      if (!e.dataTransfer.types.includes("Files")) return;
      e.preventDefault();
      setOver(false);
      void add(e.dataTransfer.files);
    },
    onPaste: (e: ClipboardEvent) => {
      if (!e.clipboardData.files.length || e.clipboardData.types.includes("text/plain")) return;
      e.preventDefault();
      void add(e.clipboardData.files);
    },
  };
  return { papers, reading: reading > 0, problem, add, remove, clear, takes };
}
export type Papers = ReturnType<typeof usePapers>;

/** Brings the files to the mission. The answer is what they are called there. */
export const handOver = (projectId: string, id: string, papers: readonly Paper[]) =>
  papers.reduce(async (before, p) => (await before).add((await playApi.bring(projectId, id, p.name, p.data)).name), Promise.resolve(new Set<string>())).then((names) => [...names]);

export function AttachButton({ from, disabled }: { from: Papers; disabled?: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <button type="button" className="btn icon attach" aria-label="Attach pictures or documents" title="Attach pictures or documents" disabled={disabled} onClick={() => input.current?.click()}>
        <Paperclip aria-hidden />
      </button>
      <input
        ref={input}
        type="file"
        name="papers"
        hidden
        multiple
        accept={ACCEPT}
        onChange={(e) => {
          const files = [...(e.target.files ?? [])];
          e.target.value = ""; // the same file can be taken again
          void from.add(files);
        }}
      />
    </>
  );
}

const iconOf = (name: string) => (/\.jpe?g$|\.png$|\.webp$/i.test(name) ? ImageSquare : /\.pdf$/i.test(name) ? FilePdf : FileText);

export function PaperShelf({ from }: { from: Papers }) {
  if (!from.papers.length && !from.reading && !from.problem) return null;
  return (
    <div className="papers">
      {from.papers.length > 0 && (
        <ul aria-label="Attached files">
          {from.papers.map((p) => {
            const Icon = iconOf(p.name);
            return (
              <li key={p.id} data-picture={p.url ? true : undefined}>
                {p.url ? <img src={p.url} alt="" /> : <Icon aria-hidden />}
                <span title={p.name}>{p.name}</span>
                <button type="button" aria-label={`Take out ${p.name}`} title="Take out" onClick={() => from.remove(p.id)}>
                  <X aria-hidden weight="bold" />
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {from.reading && <small role="status">Reads the file…</small>}
      {from.problem && (
        <small className="bad" role="alert">
          {from.problem}
        </small>
      )}
    </div>
  );
}

/** Files under words that were said already. */
export function PaperNames({ names }: { names: readonly string[] }) {
  return (
    <span className="paper-names">
      {names.map((name) => {
        const Icon = iconOf(name);
        return (
          <span key={name}>
            <Icon aria-hidden /> {name}
          </span>
        );
      })}
    </span>
  );
}
