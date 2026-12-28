import os from "node:os"; import path from "node:path"; import { mkdtempSync, appendFileSync } from "node:fs";
import { webGame } from "@zoawu/engine-adapters"; import { chromium } from "playwright-core"; import { it } from "vitest";
import { tryArcade } from "../../services/local-daemon/src/arcade/tester.js"; import { design, FLAT } from "../support/arcade.js";
const cache = mkdtempSync(path.join(os.tmpdir(), "zz-")), out = process.env.ZZ!;
it("hangs", async () => {
  const html = await webGame(design(), FLAT, cache), T = Date.now();
  for (let i = 0; Date.now() - T < 240_000; i++) {
    const t0 = Date.now(), open = new Map<number, string>(); let n = 0; const stop = new AbortController(); let told = 0;
    const wrap = (o: any, name: string, tag: string) => { const f = o[name].bind(o); o[name] = (...a: any[]) => { const id = n++; open.set(id, `${tag}.${name}(${String(a[0]).slice(0, 70)}) @${Date.now() - t0}`); return f(...a).finally(() => open.delete(id)); }; };
    const end = setTimeout(() => { appendFileSync(out, `#${i} STUCK 30s told=${told}: ${JSON.stringify([...open.values()])}\n`); stop.abort(new Error("x")); }, 30_000);
    await tryArcade({ html, code: FLAT }, design(), stop.signal, () => { if (++told === 3) stop.abort(new Error("ok")); }, { plays: 20_000, idles: 5000 }, async () => {
      const b = await chromium.launch({ channel: "chrome", args: [] }); let c = 0; const nc = b.newContext.bind(b);
      (b as any).newContext = async (o: any) => { const x = await nc(o), k = `ctx${c++}`; const np = x.newPage.bind(x); (x as any).newPage = async () => { const p = await np(); for (const w of ["screenshot", "evaluate", "evaluateHandle", "goto"]) wrap(p, w, k); const eh = p.evaluateHandle; (p as any).evaluateHandle = async (...a: any[]) => { const h = await (eh as any)(...a); wrap(h, "evaluate", k + ".h"); return h; }; return p; }; return x; };
      return b;
    }).catch(() => undefined);
    clearTimeout(end); appendFileSync(out, `#${i} ${Date.now() - t0}ms told=${told}\n`);
  }
}, 400_000);
