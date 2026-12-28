/*
 * What every light game of Zoawu shares, and the only side that is trusted: the picture at any size, fingers, mouse and keys,
 * sound, the first screen, score, pause and end. The game itself runs in a closed frame (runtime.js) that has no way to
 * this page but one port. All that comes out of it is checked here. See docs/arcade-isolation.md.
 */
(() => {
  "use strict";
  const D = window.DESIGN, $ = (id) => document.getElementById(id), root = document.documentElement;
  // The Studio says by the name of its frame how the game is shown there: `touch` for a finger, `go` to begin at once.
  const host = parent !== window && window.name.startsWith("zoawu:") ? window.name.slice(6).split(",") : [], coarse = host.includes("touch") || matchMedia("(pointer: coarse)").matches;
  const tall = D.shape === "portrait", FIRST = D.view === "first";
  // Only the Windows app of the game gives its page this. It hears three words: see windows.ts.
  const app = window.chrome?.webview;
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const vw = () => window.visualViewport?.width || innerWidth || (tall ? 412 : 1280);
  const vh = () => window.visualViewport?.height || innerHeight || (tall ? 892 : 720);
  const ratio = vw() / vh();
  // The short side is always 720. The long one follows the screen, within what a game can count on.
  const W = tall ? 720 : Math.round(clamp(720 * ratio, 1080, 1600)), H = tall ? Math.round(clamp(720 / ratio, 1120, 1600)) : 720;
  const fit = () => Math.min(vw() / W, vh() / H);
  const maxK = Math.min(3, Math.floor((4096 / Math.max(W, H)) * 4) / 4);
  const wantK = () => clamp(Math.ceil(fit() * (devicePixelRatio || 1) * 4) / 4, 1, maxK);
  const K = wantK();
  if (D.pixel) root.classList?.add("pixel");
  if (!tall) root.classList?.add("wide");
  const CINEMA = D.front === "cinema", FRONT = Boolean(D.front);
  if (FRONT) root.classList?.add(D.front);
  if (window.COVER) {
    root.style.setProperty("--cover", `url("${window.COVER}")`);
    // A deep game that shows its living world behind the menu needs the cover only before it.
    if (!(D.depth === "3d" && /\bfront\s*\(/.test($("game-code").textContent))) root.classList?.add("covered");
  }
  for (const [name, value] of Object.entries({ back: D.colors.back, ink: D.colors.ink, accent: D.colors.accent, "on-accent": D.colors.onAccent })) root.style.setProperty(`--${name}`, value);
  root.style.setProperty("--type", D.font || "ui-rounded, 'Segoe UI Variable Display', 'Segoe UI', system-ui, sans-serif");
  document.title = D.title;

  let phase = "title", round = 0, lastWon = false, ready = false, faults = [], frames = [];
  const state = { score: 0, level: 0, lives: null, peakScore: 0, peakLevel: 0 };
  const memory = Object.create(null);
  const store = {
    get(key) {
      if (Object.hasOwn(memory, key)) return memory[key];
      try { const raw = localStorage.getItem(`${D.id}.${key}`); return raw === null ? null : JSON.parse(raw); } catch { return null; }
    },
    set(key, value) {
      try { localStorage.setItem(`${D.id}.${key}`, JSON.stringify(value)); delete memory[key]; }
      catch { memory[key] = value; }
    },
  };
  /** What the game keeps for itself. It cannot reach the disk, so it gets everything at the start and tells what changes. */
  const ownKept = () => {
    const all = {}, begin = `${D.id}.own.`;
    try { for (let i = 0; i < localStorage.length; i++) { const key = localStorage.key(i); if (key.startsWith(begin)) all[key.slice(begin.length)] = localStorage.getItem(key); } } catch { /* a closed frame has no disk */ }
    return all;
  };
  const keepOwn = (key, text) => { JSON.parse(text); const at = `${D.id}.own.${key}`; try { if (localStorage.getItem(at) !== null || Object.keys(ownKept()).length < 200) localStorage.setItem(at, text); } catch { /* it lasts as long as the page */ } };
  const fault = (error) => {
    const text = String(error?.stack || error?.message || error).slice(0, 1200);
    started(false);
    if (parent !== window && (phase === "play" || !faults.includes(text))) parent.postMessage({ zoawu: "fault", text }, "*");
    if (faults.length < 8 && !faults.includes(text)) faults.push(text);
    const box = $("fault");
    if (box) { box.textContent = `The game stopped: ${text.split("\n")[0]}`; box.hidden = false; }
    if (phase === "play") {
      phase = "paused"; letMouse(); played += performance.now() - since; letGo(true); order("hold"); music(false);
      card(T.paused, "", D.controls, T.go); show();
    }
  };
  addEventListener("error", (e) => fault(e.error || e.message));
  addEventListener("unhandledrejection", (e) => fault(e.reason));
  const safely = (work) => { try { return work(); } catch (error) { fault(error); } };

  /* ---------- sound ---------- */
  let audio, master, musicBus, tune, heat = 0, quiet = store.get("quiet") === true, fxBus;
  const wishes = { music: 100, effects: 100, look: 100, full: true, vibration: true, calm: matchMedia("(prefers-reduced-motion: reduce)").matches, ...store.get("settings") };
  const MAX_VOICES = 12, voices = [];
  const wake = () => {
    if (document.hidden) return;
    if (!audio) safely(() => { audio = new (window.AudioContext || window.webkitAudioContext)(); master = audio.createDynamicsCompressor(); const out = audio.createGain(); out.gain.value = quiet ? 0 : 0.8; master.connect(out).connect(audio.destination); master.out = out; fxBus = audio.createGain(); fxBus.gain.value = wishes.effects / 100; fxBus.connect(master); });
    if (audio?.state === "suspended") void audio.resume?.().catch(() => {});
    if (audio && phase === "play" && !tune && !quiet) music(true);
  };
  const hushAudio = () => { music(false); if (audio?.state === "running") void audio.suspend?.().catch(() => {}); };
  const note = (at, from, to, long, loud, kind = "sine", into = fxBus) => {
    const o = audio.createOscillator(), g = audio.createGain();
    o.type = kind; o.frequency.setValueAtTime(Math.max(20, from), at); if (to !== from) o.frequency.exponentialRampToValueAtTime(Math.max(20, to), at + long);
    g.gain.setValueAtTime(0.0001, at); g.gain.exponentialRampToValueAtTime(loud, at + 0.008); g.gain.exponentialRampToValueAtTime(0.0001, at + long);
    o.connect(g).connect(into); o.start(at); o.stop(at + long + 0.02);
  };
  let hiss;
  const noise = (at, long, loud, tone, into = fxBus) => {
    if (!hiss) { hiss = audio.createBuffer(1, audio.sampleRate * 2, audio.sampleRate); const d = hiss.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; }
    const s = audio.createBufferSource(), f = audio.createBiquadFilter(), g = audio.createGain();
    s.buffer = hiss; f.type = "bandpass"; f.frequency.setValueAtTime(tone, at); f.frequency.exponentialRampToValueAtTime(Math.max(60, tone / 4), at + long);
    g.gain.setValueAtTime(loud, at); g.gain.exponentialRampToValueAtTime(0.0001, at + long); s.connect(f).connect(g).connect(into); s.start(at, Math.random() * 0.5, long + 0.02);
  };
  // Music and sounds stand in one key and one scale: whatever is struck fits what plays.
  const BRIGHT = [0, 2, 4, 7, 9], DARK = [0, 3, 5, 7, 10], mood = D.music?.mood ?? "happy", scale = mood === "happy" || mood === "calm" ? BRIGHT : DARK;
  const root0 = ((D.music?.key ?? 0) + 5) % 12 - 5;
  /** The n-th tone of the scale, counted from the middle of what ears like; it may go on up without end. */
  const tone = (n) => 523.25 * 2 ** ((root0 + scale[((n % 5) + 5) % 5]) / 12 + Math.floor(n / 5));
  /** A pitch as a number of steps in the scale, so that a rising streak is a melody. */
  const steps = (p) => Math.round(Math.log2(p) * 5);
  const run = (t, tones, gap, long, loud, kind) => tones.forEach((n, i) => note(t + i * gap, tone(n), tone(n), long, loud, kind));
  const SOUNDS = {
    tap: (t, p) => note(t, tone(steps(p)), tone(steps(p) + 1), 0.07, 0.22, "triangle"),
    jump: (t, p) => note(t, 260 * p, 640 * p, 0.18, 0.3, "square"),
    coin: (t, p) => { note(t, tone(steps(p) + 3), tone(steps(p) + 3), 0.08, 0.17, "square"); note(t + 0.07, tone(steps(p) + 5), tone(steps(p) + 5), 0.24, 0.15, "square"); },
    good: (t, p) => run(t, [0, 2, 3].map((n) => n + steps(p)), 0.05, 0.18, 0.24, "triangle"),
    note: (t, p) => { const hz = tone(steps(p)); note(t, hz, hz, 0.35, 0.22, "triangle"); note(t, hz * 2, hz * 2, 0.2, 0.06); },
    pop: (t, p) => { note(t, 420 * p, 900 * p, 0.06, 0.35); noise(t, 0.05, 0.15, 2400 * p); },
    hit: (t, p) => { note(t, 190 * p, 50, 0.16, 0.6, "triangle"); noise(t, 0.12, 0.4, 900 * p); },
    boom: (t, p) => { note(t, 130 * p, 30, 0.5, 0.8); noise(t, 0.5, 0.6, 700 * p); },
    whoosh: (t, p) => noise(t, 0.22, 0.3, 1800 * p),
    shoot: (t, p) => { note(t, 880 * p, 160 * p, 0.12, 0.28, "sawtooth"); noise(t, 0.05, 0.2, 3000); },
    power: (t, p) => run(t, [-2, 0, 2, 3, 5, 7].map((n) => n + steps(p)), 0.055, 0.18, 0.18, "square"),
    step: (t, p) => noise(t, 0.04, 0.09, 700 * p), slide: (t, p) => noise(t, 0.35, 0.16, 1100 * p),
    clink: (t, p) => { note(t, 2100 * p, 2060 * p, 0.12, 0.14); note(t, 3170 * p, 3150 * p, 0.08, 0.07); },
    wobble: (t, p) => [0, 1, 2].forEach((i) => note(t + i * 0.06, (300 - i * 40) * p, (420 - i * 60) * p, 0.07, 0.22, "triangle")),
    bad: (t, p) => { note(t, 220 * p, 150 * p, 0.25, 0.3, "sawtooth"); note(t, 207 * p, 140 * p, 0.25, 0.25, "sawtooth"); },
    win: (t) => run(t, [0, 2, 3, 5, 7, 8], 0.09, 0.45, 0.24, "triangle"),
    lose: (t) => run(t, [-2, -3, -4, -5], 0.14, 0.38, 0.26, "triangle"),
  };
  const own = new Map(D.sounds?.map(({ id, fallback }) => [id, fallback]));
  const longSound = { boom: 0.53, power: 0.47, win: 0.93, lose: 0.83 };
  const takes = new Map(Object.entries(window.TAKES ?? {})), decoded = new Map(), heard = new Map(), pendingTake = new Map();
  const claimVoice = (t, long) => {
    for (let i = voices.length - 1; i >= 0; i--) if (voices[i] <= t) voices.splice(i, 1);
    if (voices.length >= MAX_VOICES) return false;
    voices.push(t + long);
    return true;
  };
  const sound = (name, pitch = 1) => {
    if (!audio || audio.state !== "running" || quiet || document.hidden) return;
    const ready = own.get(name) ?? name, take = own.has(name) && takes.get(name);
    if (!Object.hasOwn(SOUNDS, ready)) return;
    const t = audio.currentTime;
    if (t - (heard.get(name) ?? -1) < 0.03) return; // a hundred at once are one
    heard.set(name, t);
    const rate = clamp(pitch, 0.25, 4);
    if (!take) { if (claimVoice(t, longSound[ready] ?? 0.37)) safely(() => SOUNDS[ready](t, rate)); return; }
    if (!decoded.has(name)) decoded.set(name, Promise.resolve().then(() => audio.decodeAudioData(Uint8Array.from(atob(take.wav), (c) => c.charCodeAt(0)).buffer)).catch(() => null));
    // Coalesce repeated triggers while decoding so a custom sound never fires in a burst.
    const queued = pendingTake.has(name);
    pendingTake.set(name, rate);
    if (queued) return;
    void decoded.get(name).then((buffer) => {
      const playRate = pendingTake.get(name);
      pendingTake.delete(name);
      if (quiet || document.hidden || audio.state !== "running" || playRate === undefined) return;
      const now = audio.currentTime;
      if (!claimVoice(now, buffer?.duration ? buffer.duration / playRate : (longSound[ready] ?? 0.37))) return;
      safely(() => {
        if (!buffer) return SOUNDS[ready](now, playRate);
        const source = audio.createBufferSource();
        source.buffer = buffer; source.playbackRate.value = playRate; source.connect(fxBus); source.start();
      });
    });
  };
  const MOODS = {
    happy: { chords: [[0, 4, 7], [9, 12, 16], [5, 9, 12], [7, 11, 14]], lead: "triangle", swing: 1 },
    calm: { chords: [[0, 4, 11], [5, 9, 16], [9, 12, 19], [7, 11, 14]], lead: "sine", swing: 0 },
    tense: { chords: [[0, 3, 7], [0, 3, 8], [-2, 2, 5], [-4, 0, 3]], lead: "sawtooth", swing: 1 },
    epic: { chords: [[0, 3, 7], [-4, 0, 3], [3, 7, 10], [-2, 2, 5]], lead: "square", swing: 1 },
    spooky: { chords: [[0, 3, 6], [1, 4, 8], [0, 3, 7], [-1, 2, 6]], lead: "sine", swing: 0 },
  };
  function music(on) {
    clearInterval(tune); tune = undefined;
    musicBus?.disconnect?.(); musicBus = undefined; order("beat", { at: 0 });
    if (!on || !audio || !D.music || quiet || document.hidden) return;
    musicBus = audio.createGain();
    musicBus.gain.value = wishes.music / 100;
    musicBus.connect(master);
    const into = musicBus;
    const { chords, lead, swing } = MOODS[D.music.mood] ?? MOODS.happy, beat = 60 / clamp(D.music.bpm, 60, 180) / 2, base = 130.81 * 2 ** (root0 / 12);
    let step = 0, at = audio.currentTime + 0.05; order("beat", { at: (performance.timeOrigin + performance.now()) / 1000 + 0.05 });
    const hz = (s, octave) => base * 2 ** (s / 12 + octave);
    tune = setInterval(() => {
      if (audio.state !== "running" || quiet || document.hidden || musicBus !== into) return;
      if (at < audio.currentTime) at = audio.currentTime + 0.05;
      for (; at < audio.currentTime + 0.25; at += beat, step++) {
        const chord = chords[(step >> 3) % 4], i = step % 8, seed = (step * 7 + (step >> 5) * 3) % 5;
        // It grows with the round: bass and tune at first, then drums, then a second voice.
        if (i % 4 === 0) note(at, hz(chord[0], -1), hz(chord[0], -1), beat * 3, 0.2, "triangle", into);
        if (i === 0) for (const s of chord) note(at, hz(s, 1), hz(s, 1), beat * 7.5, 0.028, "sine", into);
        if (swing && heat > 0.2 && i % 4 === 0) note(at, 120, 40, 0.12, 0.3, "sine", into);
        if (swing && heat > 0.2 && i % 4 === 2) noise(at, 0.09, 0.09, 2600, into);
        if (swing && heat > 0.45) noise(at, 0.03, i % 2 ? 0.025 : 0.045, 7800, into);
        if (heat > 0.7) note(at, hz(chord[(step * 2) % 3], 3), hz(chord[(step * 2) % 3], 3), beat * 0.7, 0.018, "square", into);
        if (i % 2 === 0 || seed < 2) note(at, hz(chord[(i + seed) % 3], seed === 4 ? 3 : 2), hz(chord[(i + seed) % 3], seed === 4 ? 3 : 2), beat * 1.6, 0.045, lead, into);
      }
    }, 60);
  }

  /* ---------- the closed frame of the game ---------- */
  const { port1: port, port2: theirs } = new MessageChannel(), order = (what, more) => port.postMessage({ do: what, ...more });
  const stage = $("stage"), frame = document.createElement("iframe"), part = (id) => { const e = $(id), text = e.textContent; e.remove(); return text; };
  const code = part("game-code"), asked = new Map();
  let questions = 0, heardNow = 0, heardAt = 0, opened = false, left = false;
  /** Asks the game, which may be frozen and never answer. */
  const ask = (what, more) => new Promise((resolve) => { if (left) return resolve({ time: 0, seen: null }); const id = ++questions; asked.set(id, resolve); order(what, { id, ...more }); });
  let started; const starts = new Promise((resolve) => (started = resolve));
  frame.setAttribute("sandbox", "allow-scripts"); frame.setAttribute("aria-hidden", "true"); frame.tabIndex = -1; frame.inert = true;
  frame.srcdoc = `<!doctype html><html><head><meta charset="utf-8"><style>html,body,#stage{margin:0;height:100%;overflow:hidden}canvas{display:block;width:100%!important;height:100%!important}.pixel canvas{image-rendering:pixelated}</style></head><body><div id="stage"></div><script>${part("engine-code")}<\/script><script>${part("runtime-code")}<\/script></body></html>`;
  frame.onload = () => {
    // It loads once. What loads after that is a page that the script went to, and it gets nothing.
    if (opened) { left = true; port.close(); for (const wait of asked.values()) wait({ time: 0, seen: null }); return fault("The game left its place."); }
    opened = true;
    frame.contentWindow.postMessage({ do: "open", v: 1, design: D, art: window.ART ?? {}, own: ownKept(), W, H, tall, code, font: getComputedStyle(root).getPropertyValue("--type"), calm: wishes.calm }, "*", [theirs]);
  };

  const number = (v) => typeof v === "number" && Number.isFinite(v), text = (v, most) => typeof v === "string" && v.length <= most;
  /** What the game may say, each with what it must look like. Everything else is refused and counted. */
  const HEARD = {
    ready: () => { if (ready) return; ready = true; started(true); if (parent !== window) parent.postMessage({ zoawu: "ready" }, "*"); host.includes("go") ? begin() : (FRONT ? risen() : setTimeout(() => phase === "title" && order("hold"), 400)); },
    fault: (m) => text(m.text, 1200) && (fault(m.text), true),
    news(m) {
      if (!Array.isArray(m.frames) || m.frames.length > 1000 || !m.frames.every(number) || !number(m.things) || !number(m.calls) || !number(m.heat)) return false;
      if (frames.length < 4000) frames.push(...m.frames); things = m.things; calls = m.calls; heat = clamp(m.heat, 0, 1);
    },
    save(m) { if (!text(m.key, 100) || !text(m.text, 100_000)) return false; try { keepOwn(m.key, m.text); } catch { return false; } },
    alive: (m) => answer(m.id, { time: number(m.time) ? m.time : 0 }) !== false && number(m.time),
    seen(m) { const good = number(m.time) && (m.seen === null || text(m.seen, MOST_SEEN)); return answer(m.id, good ? { time: m.time, seen: m.seen } : { time: 0, seen: null }) !== false && good; },
    marked(m) { if (!pointed || !number(m.x) || !number(m.y) || !Array.isArray(m.near) || !m.near.every((n) => text(n, 200)) || !text(m.picture, 3_000_000) || !m.picture.startsWith("data:image/jpeg;base64,")) return false; pointed = false; if (parent !== window) parent.postMessage({ zoawu: "mark", x: m.x, y: m.y, near: m.near.slice(0, 3), picture: m.picture }, "*"); },
  };
  /** What it may say about the round that is played, and about no other. */
  const PLAYED = {
    tell(m) {
      if (!number(m.score) || !number(m.level) || !(m.lives === null || number(m.lives))) return false;
      const was = state.score; Object.assign(state, { score: Math.round(m.score), level: Math.round(m.level), lives: m.lives === null ? null : Math.round(m.lives) });
      state.peakScore = Math.max(state.peakScore, state.score); state.peakLevel = Math.max(state.peakLevel, state.level);
      if (state.score > was) again($("score"), "up"); show();
    },
    win: (m) => number(m.stars) && (over(true, m.stars), true), lose: () => over(false),
    line: (m) => text(m.text, 200) && number(m.seconds) && (say(m.text, clamp(m.seconds, 0, 30)), true),
    sound: (m) => text(m.name, 40) && number(m.pitch) && (sound(m.name, m.pitch), true),
    buzz(m) { if (!number(m.ms)) return false; if (wishes.vibration) try { navigator.vibrate?.(clamp(m.ms, 0, 400)); } catch { /* not everywhere */ } },
    streak(m) { if (!number(m.worth)) return false; $("streak").textContent = m.worth > 1 ? `×${Math.round(m.worth)}` : ""; again($("streak"), "up"); },
    count: (m) => text(m.stat, 60) && number(m.n) && (count(m.stat, m.n), true),
    /** Never more than three in a second: quicker light harms some eyes. */
    flash(m) {
      const color = Object.hasOwn(D.colors, m.color) ? D.colors[m.color] : m.color;
      if (!text(color, 60) || !/^(#[\da-f]{3,8}|[a-z]+|(rgb|hsl)a?\([\d\s.,%/a-z]+\))$/i.test(color)) return false;
      if (wishes.calm || performance.now() - flashed < 350) return; flashed = performance.now(); $("flash").style.background = color; again($("flash"), "on");
    },
    pad(m) { if (!Array.isArray(m.names) || !m.names.every((n) => Object.hasOwn(heldBy, n))) return false; pad(m.names); },
  };
  const MOST_SEEN = 20_000, MOST_HEARD = 5_000;
  let things = 0, calls = 0, refused = 0, flashed = -1e9;
  const again = (e, name) => { e.classList.remove(name); void e.offsetWidth; e.classList.add(name); };
  const answer = (id, what) => { const wait = asked.get(id); if (!wait) return false; asked.delete(id); wait(what); };
  port.onmessage = ({ data: m }) => {
    // A game that never stops talking would hold up the page. That it is ready and what it answers still count, or whoever asked would wait for ever.
    const now = performance.now(); if (now - heardAt > 1000) { heardAt = now; heardNow = 0; } if (++heardNow > MOST_HEARD && !(m?.say === "ready" || (asked.size && (m?.say === "alive" || m?.say === "seen")))) return void refused++;
    if (m === null || typeof m !== "object" || typeof m.say !== "string") return void refused++;
    const part = Object.hasOwn(HEARD, m.say) ? HEARD : Object.hasOwn(PLAYED, m.say) ? PLAYED : undefined;
    if (!part) return void refused++;
    if (part === PLAYED && (m.round !== round || (phase === "title" && m.say !== "pad"))) return; // late, or about nothing
    if (safely(() => part[m.say](m)) === false) refused++;
  };

  /* ---------- fingers, mouse and keys ---------- */
  const KEYS = { ArrowLeft: "left", KeyA: "left", ArrowRight: "right", KeyD: "right", ArrowUp: "up", KeyW: "up", ArrowDown: "down", KeyS: "down", Space: "action", Enter: "action", KeyJ: "action", KeyK: "other", ShiftLeft: "other", KeyX: "other",
    // Ctrl with W closes a page in a browser, so there only C ducks.
    ...(FIRST && { ShiftLeft: "run", ShiftRight: "run", KeyE: "use", KeyF: "use", KeyC: "low", ...(app && { ControlLeft: "low" }) }) };
  const keys = { left: false, right: false, up: false, down: false, action: false, other: false, run: false, low: false, use: false };
  const heldBy = { left: new Set(), right: new Set(), up: new Set(), down: new Set(), action: new Set(), other: new Set(), run: new Set(), low: new Set(), use: new Set() };
  let activePointer = null, canvasRect = null;
  const refreshRect = () => { const c = stage.firstElementChild; canvasRect = c?.getBoundingClientRect ? c.getBoundingClientRect() : null; };
  const placeX = (e) => { if (!canvasRect || !canvasRect.width) refreshRect(); return canvasRect && canvasRect.width ? clamp(((e.clientX - canvasRect.left) / canvasRect.width) * W, 0, W) : 0; };
  const placeY = (e) => { if (!canvasRect || !canvasRect.height) refreshRect(); return canvasRect && canvasRect.height ? clamp(((e.clientY - canvasRect.top) / canvasRect.height) * H, 0, H) : 0; };
  // What the hands do goes to the game over the port, and is counted: whoever judges a round knows from it whether anybody played.
  let at = { x: W / 2, y: H / 2, down: false }, hands = 0, from;
  const press = (x, y) => { hands++; at = { x, y, down: true }; order("press", { x, y }); };
  const move = (x, y) => { if (x === at.x && y === at.y) return; hands++; at.x = x; at.y = y; order("move", { x, y }); };
  const release = (x, y, cancel = false) => { if (!at.down) return; at = { x, y, down: false }; activePointer = null; order("release", { x, y, cancel }); };
  /* First person: the mouse is held and turns the head. Where it cannot be held, and for a finger, a stroke over the picture does. */
  const held = () => document.pointerLockElement === stage, letMouse = () => held() && document.exitPointerLock();
  let stroked = 0, pausedAt = 0; // Escape lets go of the mouse, which pauses, and may then come as a key as well
  const holdMouse = (again = true) => {
    if (!FIRST || coarse || held()) return;
    // Right after Escape a browser refuses it for a moment.
    try { stage.requestPointerLock?.()?.catch?.(() => again && setTimeout(() => phase === "play" && holdMouse(false), 1300)); } catch { /* then by strokes */ }
  };
  const turn = (x, y) => { if (!x && !y) return; hands++; order("look", { x: (x * wishes.look) / 100, y: (y * wishes.look) / 100 }); };
  document.addEventListener("pointerlockchange", () => { if (!held() && phase === "play") pause(); });
  const key = (name, down, source = "default") => {
    const set = heldBy[name]; if (!set) return;
    if (down) set.add(source); else set.delete(source);
    const next = set.size > 0;
    if (keys[name] === next) return;
    keys[name] = next; if (next) hands++;
    order("key", { name, down: next });
  };
  stage.addEventListener("pointerdown", (e) => {
    wake();
    if (marking) return mark(e);
    if (phase !== "play" || activePointer !== null || (e.pointerType === "mouse" && e.button !== 0)) return;
    refreshRect();
    activePointer = e.pointerId;
    if (FIRST) { holdMouse(); stroked = 0; press(W / 2, H / 2); from = { x: placeX(e), y: placeY(e) }; return; }
    try { stage.setPointerCapture?.(e.pointerId); } catch { /* ended or synthetic pointer */ }
    press(placeX(e), placeY(e));
  });
  stage.addEventListener("pointermove", (e) => {
    if (phase !== "play") return;
    if (FIRST) {
      if (held()) return turn(clamp(e.movementX, -400, 400) * 0.0022, clamp(e.movementY, -400, 400) * 0.0022);
      if (e.pointerId !== activePointer || !from) return;
      const x = placeX(e), y = placeY(e); stroked += Math.hypot(x - from.x, y - from.y); turn((x - from.x) * 0.005, (y - from.y) * 0.005); from = { x, y }; return;
    }
    if (activePointer !== null ? e.pointerId === activePointer : e.isPrimary) move(placeX(e), placeY(e));
  });
  stage.addEventListener("pointerup", (e) => {
    if (e.pointerId !== activePointer) return;
    if (FIRST) return release(W / 2, H / 2, stroked > 20);
    const x = placeX(e), y = placeY(e);
    release(x, y, !canvasRect || e.clientX < canvasRect.left || e.clientX > canvasRect.left + canvasRect.width || e.clientY < canvasRect.top || e.clientY > canvasRect.top + canvasRect.height);
  });
  for (const end of ["pointercancel", "lostpointercapture"]) stage.addEventListener(end, (e) => e.pointerId === activePointer && release(placeX(e), placeY(e), true));
  addEventListener("contextmenu", (e) => e.preventDefault());
  addEventListener("keydown", (e) => {
    if (e.code === "Escape" && marking) { marking = false; root.classList?.remove("mark"); if (parent !== window) parent.postMessage({ zoawu: "mark", on: false }, "*"); return; }
    wake();
    if (opening) { e.preventDefault(); return void (e.repeat || /^(Alt|Meta|Control|Shift)/.test(e.code) || enter()); }
    if (app && !e.repeat && (e.code === "F11" || (e.code === "Enter" && e.altKey))) { e.preventDefault(); return wish("full", !wishes.full); }
    if (e.code === "Escape" && !$("panel").hidden) return closePanel();
    if (e.code === "Escape" || e.code === "KeyP") return void (e.repeat || (phase === "play" ? pause() : phase === "paused" && performance.now() - pausedAt > 300 && resume()));
    if (e.code === "KeyM" && !e.repeat) return hush();
    const name = KEYS[e.code]; if (!name) return;
    if ((e.code === "Enter" || e.code === "Space") && e.target?.tagName === "BUTTON" && !e.target.dataset.key) return;
    if (phase !== "play") { if (name === "action" && !e.repeat && performance.now() - ended > 450 && !/^(BUTTON|INPUT)$/.test(document.activeElement?.tagName ?? "")) { e.preventDefault(); go(); } return; }
    e.preventDefault(); if (!e.repeat) key(name, true, e.code);
  });
  addEventListener("keyup", (e) => KEYS[e.code] && key(KEYS[e.code], false, e.code));
  const letGo = (cancel = true) => {
    for (const name in heldBy) {
      if (heldBy[name].size) { heldBy[name].clear(); if (keys[name]) { keys[name] = false; order("key", { name, down: false }); } }
    }
    for (const b of $("pad")?.querySelectorAll?.("button.on") ?? []) b.classList.remove("on");
    if (at.down) release(at.x, at.y, cancel);
    activePointer = null;
  };
  addEventListener("blur", () => { letGo(true); $("finger")?.classList?.remove("near", "down"); });

  $("ui").innerHTML = `<div id="bar"><div id="more"></div><div id="score" role="status"></div><div id="tools"><button type="button" id="hush"></button><button type="button" id="stop"></button></div></div><div id="streak"></div><div id="say" role="status"></div><div id="pad"></div><div id="flash"></div><div id="fault" role="alert" hidden></div><i id="finger"></i><section id="card" role="dialog" aria-labelledby="card-title"><div id="crest" aria-hidden="true"></div><h1 id="card-title"></h1><div class="big"></div><div id="stars" role="img" hidden></div><p></p><ul id="aims"></ul><button type="button" id="go"></button><nav id="menu"></nav></section><section id="panel" role="dialog" aria-labelledby="panel-title" hidden><h2 id="panel-title"></h2><div id="inside"></div><button type="button" id="back"></button></section>`;
  if (host.includes("touch")) {
    root.classList.add("touch"); const f = $("finger");
    addEventListener("pointermove", (e) => { f.style.translate = `${e.clientX}px ${e.clientY}px`; f.classList.add("near"); });
    for (const [on, down] of [["pointerdown", true], ["pointerup", false], ["pointercancel", false]]) addEventListener(on, () => f.classList.toggle("down", down));
    root.addEventListener("pointerleave", () => f.classList.remove("near", "down"));
  }

  /* The person points at a place, and the Studio hears where, what stands there, and sees the picture of it. */
  let marking = false, pointed = false;
  const mark = (e) => {
    refreshRect(); marking = false; pointed = true; root.classList.remove("mark"); order("mark", { x: placeX(e), y: placeY(e) });
  };
  if (parent !== window) addEventListener("message", (e) => {
    if (e.source !== parent) return;
    if (e.data?.zoawu === "ping") return void ask("alive").then(() => parent.postMessage({ zoawu: "pong", ready }, "*"));
    if (e.data?.zoawu !== "mark" || !ready) return;
    marking = e.data.on !== false; if (marking && phase === "play") pause(); root.classList.toggle("mark", marking);
  });

  /* ---------- the screens around the game ---------- */
  const T = D.words, ICON = { pause: "M6 4h4v16H6zM14 4h4v16h-4z", loud: "M4 9v6h4l5 5V4L8 9zM16 8.5a5 5 0 010 7l1.4 1.4a7 7 0 000-9.8z", quiet: "M4 9v6h4l5 5V4L8 9zM21 9.4L19.6 8 17.5 10.1 15.4 8 14 9.4l2.1 2.1L14 13.6l1.4 1.4 2.1-2.1 2.1 2.1 1.4-1.4-2.1-2.1z" };
  const icon = (id, name, label) => { $(id).innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${ICON[name]}"/></svg>`; $(id).setAttribute("aria-label", label); $(id).title = label; };
  const hush = () => {
    quiet = !quiet; store.set("quiet", quiet); wake();
    if (master) master.out.gain.value = quiet ? 0 : 0.8;
    if (quiet) music(false); else if (phase === "play") music(true);
    icon("hush", quiet ? "quiet" : "loud", T.sound);
    $("hush").setAttribute("aria-pressed", String(!quiet));
  };
  icon("hush", quiet ? "quiet" : "loud", T.sound); $("hush").setAttribute("aria-pressed", String(!quiet)); icon("stop", "pause", T.paused);
  $("hush").onclick = hush; $("stop").onclick = () => (phase === "play" ? pause() : phase === "paused" && resume());
  const best = () => { const n = Number(store.get("best")); return Number.isFinite(n) && n > 0 ? n : 0; };
  let ended = -1e9, since = 0, played = 0, wonBy = null;
  /* Levels: each has 0 to 3 stars, and one that has a star opens the next. */
  const LEVELS = D.levels ?? 0, savedStars = store.get("stars"), starsOf = Array.isArray(savedStars) ? savedStars.map((n) => clamp(Number(n) || 0, 0, 3)) : [];
  const open = (n) => n === 1 || (starsOf[n - 2] ?? 0) > 0;
  let chosen = 1; while (chosen < LEVELS && open(chosen + 1)) chosen++;
  const el = (tag, more = {}, ...inner) => { const e = Object.assign(document.createElement(tag), more); e.append(...inner); return e; };
  const starred = (n) => "★".repeat(n) + "☆".repeat(3 - n);
  const menu = () => {
    const button = (text, onclick) => el("button", { type: "button", textContent: text, onclick: () => { wake(); sound("tap"); onclick(); } });
    $("menu").replaceChildren(...[
      phase === "paused" && button(T.restart, () => begin()),
      CINEMA && phase === "title" && LEVELS && (chosen > 1 || starsOf[0]) && button(T.restart, () => begin(1)),
      phase !== "title" && button(T.home, home),
      LEVELS && phase !== "paused" && button(T.levels, showLevels),
      phase !== "over" && button(T.settings, showSettings),
      app && button(T.quit, () => app.postMessage("quit")),
    ].filter(Boolean));
  };
  const panel = (title, ...inner) => {
    $("panel-title").textContent = title; $("inside").replaceChildren(...inner); $("back").textContent = T.back;
    $("panel").hidden = false; $("card").inert = true; $("back").focus?.({ preventScroll: true });
  };
  function closePanel() { $("panel").hidden = true; $("card").inert = false; $("go").focus?.({ preventScroll: true }); }
  function showLevels() {
    panel(T.levels, el("div", { className: "levels" }, ...Array.from({ length: LEVELS }, (_, i) => {
      const n = i + 1, b = el("button", { type: "button", disabled: !open(n), onclick: () => { chosen = n; closePanel(); wake(); sound("tap"); begin(n); } }, el("b", { textContent: open(n) ? n : "" }), el("span", { textContent: open(n) ? starred(starsOf[i] ?? 0) : "🔒" }));
      b.setAttribute("aria-label", `${T.level} ${n}, ${starsOf[i] ?? 0}/3`); return b;
    })));
  }
  const wish = (name, value) => {
    wishes[name] = value; store.set("settings", wishes); if (name === "calm") order("calm", { on: value }); if (name === "full") app?.postMessage(value ? "full" : "window");
    if (fxBus) fxBus.gain.value = wishes.effects / 100;
    if (musicBus) musicBus.gain.value = wishes.music / 100;
  };
  function showSettings() {
    const slide = (name, min = 0, max = 100) => el("label", {}, el("span", { textContent: T[name] }), el("input", { type: "range", min, max, step: 5, value: wishes[name], oninput: (e) => wish(name, Number(e.target.value)), onchange: () => name === "effects" && sound("coin") }));
    const tick = (text, on, set) => el("label", {}, el("span", { textContent: text }), el("input", { type: "checkbox", checked: on, onchange: (e) => set(e.target.checked) }));
    panel(T.settings,
      slide("music"), slide("effects"), ...(FIRST ? [slide("look", 20, 300)] : []),
      ...(coarse && navigator.vibrate ? [tick(T.vibration, wishes.vibration, (on) => wish("vibration", on))] : []),
      tick(T.calm, wishes.calm, (on) => wish("calm", on)),
      ...(app ? [tick(T.full, wishes.full, (on) => wish("full", on))] : document.fullscreenEnabled ? [tick(T.full, Boolean(document.fullscreenElement), (on) => void (on ? root.requestFullscreen() : document.exitFullscreen()).catch(() => {}))] : []),
      el("small", { textContent: `${D.depth === "3d" ? "three.js" : "Phaser"}${D.physics === "solid" && !D.engines?.includes("jolt") ? (D.depth === "3d" ? ", cannon-es" : ", Matter.js") : ""}${D.depth === "3d" ? (D.engines ?? []).map((name) => `, ${{ jolt: "Jolt Physics", recast: "Recast Navigation", effekseer: "Effekseer" }[name]}`).join("") : ""}${D.art.length ? ", Fluent Emoji" : ""} · MIT` }));
  }
  const crest = () => {
    const shown = phase === "title" ? Object.values(window.ART ?? {}).slice(0, 3) : [];
    $("crest").replaceChildren(...shown.map((svg) => el("img", { alt: "", src: `data:image/svg+xml,${encodeURIComponent(svg)}` })));
  };
  const front = () => { if (CINEMA) return card(D.title, "", D.tagline, chosen > 1 || starsOf[0] ? T.go : T.play); card(D.title, "", `${D.tagline}\n${D.controls}${best() && D.scored ? `\n${T.best}: ${best()}` : ""}`, T.play); $("card").querySelector("p").style.whiteSpace = "pre-line"; };
  function home() { if (LEVELS && lastWon && phase === "over") chosen = Math.min(chosen + 1, LEVELS); letGo(true); phase = "title"; letMouse(); order(CINEMA ? "front" : "hold"); music(CINEMA); Object.assign(state, { score: 0, level: 0, lives: null }); front(); show(); }
  const card = (title, big, text, button) => {
    const c = $("card");
    c.querySelector("h1").textContent = title; c.querySelector(".big").textContent = big; c.querySelector("p").textContent = text;
    $("go").textContent = button; aim(); menu(); crest(); $("stars").hidden = true; $("panel").hidden = true; c.dataset.of = phase; c.hidden = false; c.inert = false;
    if (document.hasFocus?.()) $("go").focus?.({ preventScroll: true });
  };
  function show() {
    root.classList?.toggle("front", phase === "title");
    $("score").textContent = D.scored && phase !== "title" ? state.score : "";
    $("more").textContent = [state.level ? `${T.level} ${state.level}` : "", state.lives === null ? "" : "♥".repeat(clamp(state.lives, 0, 9))].filter(Boolean).join("  ");
    $("stop").style.visibility = phase === "play" || phase === "paused" ? "" : "hidden";
  }
  /* What outlasts a round: small aims that anybody reaches in time. */
  const savedStats = store.get("stats"), stats = savedStats && typeof savedStats === "object" && !Array.isArray(savedStats) ? savedStats : {}, aims = D.goals ?? [];
  const aim = () => { const open = aims.filter((g) => (stats[g.stat] ?? 0) < g.count).slice(0, 3); $("aims").innerHTML = ""; for (const g of open) { const li = document.createElement("li"), b = document.createElement("b"); li.textContent = g.say; b.textContent = `${stats[g.stat] ?? 0}/${g.count}`; li.style.setProperty("--done", (stats[g.stat] ?? 0) / g.count); li.append(b); $("aims").append(li); } };
  const count = (stat, n) => { const was = stats[stat] ?? 0; stats[stat] = was + n; for (const g of aims) if (g.stat === stat && was < g.count && was + n >= g.count) { say(`★ ${g.say}`, 2.2); sound("power"); } if (phase === "over") store.set("stats", stats); };

  let hushSay;
  const say = (text, seconds = 1.4) => { $("say").textContent = text; $("say").classList.add("on"); clearTimeout(hushSay); hushSay = setTimeout(() => $("say").classList.remove("on"), seconds * 1000); };
  function go() { if (!ready || !$("panel").hidden) return; if (phase === "paused") return resume(); wake(); sound("tap"); begin(); }
  function begin(level) {
    // After a level that was won comes the next one.
    if (LEVELS) chosen = Number.isInteger(level) ? level : lastWon && phase === "over" ? Math.min(chosen + 1, LEVELS) : chosen;
    letGo(true); lastWon = false; heat = hands = 0; wonBy = null; $("streak").textContent = ""; const box = $("fault"); if (box) box.hidden = true; round++; since = performance.now(); played = 0; Object.assign(state, { score: 0, level: LEVELS ? chosen : 0, lives: null, peakScore: 0, peakLevel: LEVELS ? chosen : 0 });
    phase = "play"; $("panel").hidden = true; $("card").hidden = true; $("card").inert = true; $("say").classList.remove("on"); $("go").blur(); show(); order("begin", { round, stage: LEVELS ? chosen : 1, level: LEVELS ? chosen : 0, best: best() }); if (opening) shut(); chapter(); music(true); holdMouse(); if (parent !== window) parent.postMessage({ zoawu: "play" }, "*");
  }
  function pause() { if (phase !== "play") return; letGo(true); played += performance.now() - since; phase = "paused"; pausedAt = performance.now(); letMouse(); order("hold"); music(false); card(T.paused, "", D.controls, T.go); show(); }
  function resume() { if (phase !== "paused" || document.hidden) return; wake(); phase = "play"; since = performance.now(); const box = $("fault"); if (box) box.hidden = true; $("panel").hidden = true; $("card").hidden = true; $("card").inert = true; $("go").blur(); order("go"); music(true); show(); holdMouse(); }
  function over(won, stars = 3) {
    if (phase !== "play" && phase !== "paused") return; // it may have ended just before it heard of the pause
    if (phase === "play") played += performance.now() - since;
    letGo(true); wonBy = hands;
    lastWon = Boolean(won); phase = "over"; letMouse(); ended = performance.now(); music(false); sound(won ? "win" : "lose");
    const old = best(), record = D.scored && state.score > old; if (record) store.set("best", state.score);
    store.set("stats", stats); show(); const at = round, got = won ? clamp(Math.round(stars), 1, 3) : 0;
    if (LEVELS && got > (starsOf[chosen - 1] ?? 0)) { for (let i = 0; i < chosen; i++) starsOf[i] ??= 0; starsOf[chosen - 1] = got; store.set("stars", starsOf); }
    setTimeout(() => phase === "over" && round === at && (order("hold"), card(won ? T.won : T.lost, D.scored ? state.score : "", D.scored ? (record && old ? T.record : `${T.best}: ${best()}`) : "", LEVELS && won && chosen < LEVELS ? T.next : T.again), LEVELS && won && ($("stars").hidden = false, $("stars").textContent = starred(got), $("stars").setAttribute("aria-label", `${got}/3`))), 650);
  }
  $("go").onclick = go; $("back").onclick = closePanel;
  /* As the large games open: dark while the world loads, then its title, and with any key the menu before that world. */
  let opening = null, mayEnter = false;
  if (FRONT) {
    opening = el("div", { id: "opening" }, el("small", { textContent: "Zoawu" }), el("h1", { textContent: D.title }), el("i"), ...(CINEMA ? [el("b", { textContent: T.press })] : []));
    document.body.append(opening); $("card").inert = true;
    opening.addEventListener("pointerdown", () => { wake(); enter(); });
  }
  function risen() { setTimeout(() => { mayEnter = true; opening?.classList.add("ready"); if (!CINEMA) enter(); }, window.COVER ? 3800 : 2600); }
  function enter() { if (!opening || !mayEnter) return; if (CINEMA) { sound("tap"); music(true); } shut(); $("card").inert = false; $("go").focus?.({ preventScroll: true }); }
  function shut() { const old = opening; opening = null; old?.classList.add("gone"); setTimeout(() => old?.remove(), 900); }
  const chapter = () => { if (!CINEMA) return; $("chapter")?.remove(); const e = el("div", { id: "chapter" }, el("b", { textContent: LEVELS ? `${T.level} ${chosen}` : D.title }), el("small", { textContent: D.controls })); document.body.append(e); setTimeout(() => e.remove(), 3400); };
  /* A gamepad is a third pair of hands: it holds the same keys, and walks through the menus. */
  const PADS = { 0: "action", 1: FIRST ? "low" : "other", 2: FIRST ? "use" : "other", ...(FIRST && { 3: "other", 10: "run" }), 12: "up", 13: "down", 14: "left", 15: "right" };
  let gripped = new Set(), padless = false, grippedAt = 0;
  const padsNow = () => { if (!padless) try { return navigator.getGamepads?.() ?? []; } catch { padless = true; } return []; }; // a frame may be forbidden to ask
  const grip = () => {
    const now = new Set();
    for (const pad of padsNow()) {
      if (!pad?.connected) continue;
      pad.buttons.forEach((b, i) => b.pressed && now.add(i === 9 ? "start" : PADS[i]));
      const [x = 0, y = 0] = pad.axes; if (Math.abs(x) > 0.45) now.add(x < 0 ? "left" : "right"); if (Math.abs(y) > 0.45) now.add(y < 0 ? "up" : "down");
    }
    now.delete(undefined);
    const gripAt = performance.now(), dt = Math.min(0.05, (gripAt - grippedAt) / 1000); grippedAt = gripAt;
    if (FIRST && phase === "play") for (const pad of padsNow()) {
      const [, , x = 0, y = 0] = pad?.connected ? pad.axes : [], eased = (v) => (Math.abs(v) < 0.12 ? 0 : v * Math.abs(v) * 3.4 * dt);
      turn(eased(x), eased(y) * 0.7);
    }
    const fresh = [...now].filter((name) => !gripped.has(name)), gone = [...gripped].filter((name) => !now.has(name)); gripped = now;
    for (const name of gone) if (name !== "start") key(name, false, "gamepad");
    if (fresh.length) wake();
    if (opening) return void (fresh.length && enter());
    for (const name of fresh) {
      if (name === "start") { phase === "play" ? pause() : phase === "paused" ? resume() : go(); return; }
      if (phase === "play") { key(name, true, "gamepad"); continue; }
      if (performance.now() - ended < 700) continue;
      const box = $("panel").hidden ? $("card") : $("panel"), all = [...box.querySelectorAll("button:not(:disabled), input")], at = all.indexOf(document.activeElement);
      if (name === "action") (all[at] ?? $("go")).click();
      else if (name === "other" || name === "low") { if (!$("panel").hidden) closePanel(); else if (phase === "paused") resume(); }
      else if (all[at]?.type === "range" && (name === "left" || name === "right")) { all[at].value = Number(all[at].value) + (name === "left" ? -10 : 10); all[at].dispatchEvent(new Event("input")); }
      else all[(at + (name === "up" || name === "left" ? -1 : 1) + all.length) % all.length]?.focus();
    }
  };
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) { pendingTake.clear(); pause(); hushAudio(); }
  });
  const size = () => {
    const w0 = vw(), h0 = vh();
    if (!w0 || !h0) return;
    const s = Math.min(w0 / W, h0 / H), w = Math.round(W * s), h = Math.round(H * s);
    const ui = $("ui").style;
    ui.width = `${w}px`; ui.height = `${h}px`;
    ui.setProperty("--side", `${Math.min(w, h)}px`);
    ui.setProperty("--gap-x", `${Math.max(0, (w0 - w) / 2)}px`);
    ui.setProperty("--gap-y", `${Math.max(0, (h0 - h) / 2)}px`);
    const c = stage.firstElementChild;
    if (c) { c.style.width = `${w}px`; c.style.height = `${h}px`; }
    refreshRect();
    order("size");
  };
  addEventListener("resize", size);
  addEventListener("orientationchange", () => { size(); if (typeof requestAnimationFrame === "function") requestAnimationFrame(size); });
  window.visualViewport?.addEventListener?.("resize", size);
  const watchDpr = () => { matchMedia(`(resolution: ${devicePixelRatio || 1}dppx)`)?.addEventListener?.("change", () => { size(); watchDpr(); }, { once: true }); };
  watchDpr();
  /** Buttons for thumbs, on a device without keys. */
  function pad(names) {
    const pad = $("pad"); if (!coarse) return;
    const face = { left: "◀", right: "▶", up: "▲", down: "▼", action: "A", other: "B", run: "»", low: "▁", use: "✋" }, button = (n) => names.includes(n) ? `<button type="button" class="${n}" data-key="${n}" aria-label="${n}">${face[n]}</button>` : "";
    pad.innerHTML = `<div class="way">${["up", "left", "right", "down"].map(button).join("")}</div><div>${["run", "low", "use", "other", "action"].map(button).join("")}</div>`; pad.classList.add("on");
    for (const b of pad.querySelectorAll("button")) {
      const ids = new Set();
      const drop = (e) => { if (!ids.delete(e.pointerId)) return; if (!ids.size) b.classList.remove("on"); key(b.dataset.key, false, `pad:${e.pointerId}`); };
      b.onpointerdown = (e) => { e.preventDefault(); wake(); ids.add(e.pointerId); try { b.setPointerCapture(e.pointerId); } catch {} b.classList.add("on"); key(b.dataset.key, true, `pad:${e.pointerId}`); };
      b.onpointerup = b.onpointercancel = b.onlostpointercapture = drop;
    }
  }
  const eachFrame = () => { requestAnimationFrame(eachFrame); grip(); };

  /** The back button of a phone. It says whether there was somewhere to go back to. */
  const back = () => {
    if (!$("panel").hidden) closePanel(); else if (phase === "play") pause(); else if (phase === "title") return false; else home();
    return true;
  };
  addEventListener("zoawu:back", (e) => { if (back()) e.preventDefault(); });
  /*
   * Whoever tries the game asks for this with an event of this page. The frame of the game cannot send one: it stands in
   * another origin. There is nothing here that plays or that ends a round.
   */
  const look = () => ({ phase, round, won: lastWon, ...state, stage: LEVELS ? chosen : 0, hands, wonBy, seconds: (played + (phase === "play" ? performance.now() - since : 0)) / 1000, things, calls, refused, faults: [...faults], goals: aims.map((g) => ({ stat: g.stat, count: Math.min(stats[g.stat] ?? 0, g.count), of: g.count })), W, H,
    box: (({ left, top, width, height }) => ({ left, top, width, height }))(frame.getBoundingClientRect()) });
  const control = {
    started: () => starts, begin, look: () => ask("alive").then(({ time }) => ({ ...look(), time })), seed: (n) => order("seed", { n }), frames: () => frames.splice(0),
    async drawn(jpeg) {
      const image = new Image(); image.src = `data:image/jpeg;base64,${jpeg}`; await image.decode();
      const c = document.createElement("canvas"), g = c.getContext("2d"), { left, top, width, height } = frame.getBoundingClientRect(), k = image.width / innerWidth;
      c.width = c.height = 64;
      // A little inside its edges, or the ground of the page would count as a picture.
      g.drawImage(image, (left + 4) * k, (top + 4) * k, (width - 8) * k, (height - 8) * k, 0, 0, 64, 64);
      const all = g.getImageData(0, 0, 64, 64).data;
      return all.some((value, i) => i % 4 !== 3 && Math.abs(value - all[i % 4]) > 14);
    },
    see: () => ask("see").then(({ time, seen }) => ({ ...look(), time, seen, best: best(), keys: { ...keys }, pointer: { ...at } })),
  };
  addEventListener("zoawu:try", (e) => e.detail(control));

  stage.append(frame);
  if (window.COVER) stage.after(el("div", { id: "cover" }));
  if (!wishes.full) app?.postMessage("window");
  front(); show(); size(); requestAnimationFrame(eachFrame);
})();
