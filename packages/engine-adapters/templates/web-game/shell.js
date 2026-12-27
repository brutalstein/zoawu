/*
 * What every light game of Zoawu shares: the picture at any size, fingers, mouse and keys, sound,
 * the first screen, score, pause and end, and a way to let the game play itself. The game itself comes after it.
 */
(() => {
  "use strict";
  const D = window.DESIGN, $ = (id) => document.getElementById(id), root = document.documentElement;
  // The Studio says by the name of its frame how the game is shown there: `touch` for a finger, `go` to begin at once.
  const host = parent !== window && window.name.startsWith("zoawu:") ? window.name.slice(6).split(",") : [], coarse = host.includes("touch") || matchMedia("(pointer: coarse)").matches;
  const tall = D.shape === "portrait";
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
  for (const [name, value] of Object.entries({ back: D.colors.back, ink: D.colors.ink, accent: D.colors.accent, "on-accent": D.colors.onAccent })) root.style.setProperty(`--${name}`, value);
  root.style.setProperty("--type", D.font || "ui-rounded, 'Segoe UI Variable Display', 'Segoe UI', system-ui, sans-serif");
  document.title = D.title;

  const STEP = 1 / 60, ROUNDING = 1e-9, FRAME_CAP = 1024, frameRing = new Float64Array(FRAME_CAP);
  let phase = "title", made, def, round = 0, lastWon = false, bot = false, faults = [], frameHead = 0, frameCount = 0, lastFrame, acc = 0;
  const pushFrame = (ms) => { frameRing[(frameHead + frameCount) % FRAME_CAP] = ms; if (frameCount < FRAME_CAP) frameCount++; else frameHead = (frameHead + 1) % FRAME_CAP; };
  const takeFrames = () => { const out = new Array(frameCount); for (let i = 0; i < frameCount; i++) out[i] = frameRing[(frameHead + i) % FRAME_CAP]; frameHead = frameCount = 0; return out; };
  const resetClock = () => { acc = 0; lastFrame = undefined; };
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
  const fault = (error) => {
    const text = String(error?.stack || error?.message || error).slice(0, 1200);
    if (parent !== window && (phase === "play" || !faults.includes(text))) parent.postMessage({ zoawu: "fault", text }, "*");
    if (faults.length < 8 && !faults.includes(text)) faults.push(text);
    const box = $("fault");
    if (box) { box.textContent = `The game stopped: ${text.split("\n")[0]}`; box.hidden = false; }
    if (phase === "play") {
      phase = "paused"; resetClock(); letGo(true); made?.hold(true); music(false);
      card(T.paused, "", D.controls, T.go); show();
    }
  };
  addEventListener("error", (e) => fault(e.error || e.message));
  addEventListener("unhandledrejection", (e) => fault(e.reason));
  addEventListener("load", () => { if (!def && !faults.length) fault("The game script did not start."); });
  const safely = (work) => { try { return work(); } catch (error) { fault(error); } };

  /* ---------- sound ---------- */
  let audio, master, musicBus, tune, heat = 0, began = 0, quiet = store.get("quiet") === true, fxBus;
  const wishes = { music: 100, effects: 100, vibration: true, calm: matchMedia("(prefers-reduced-motion: reduce)").matches, ...store.get("settings") };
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
    musicBus?.disconnect?.(); musicBus = undefined;
    if (!on || !audio || !D.music || quiet || document.hidden) return;
    musicBus = audio.createGain();
    musicBus.gain.value = wishes.music / 100;
    musicBus.connect(master);
    const into = musicBus;
    const { chords, lead, swing } = MOODS[D.music.mood] ?? MOODS.happy, beat = 60 / clamp(D.music.bpm, 60, 180) / 2, base = 130.81 * 2 ** (root0 / 12);
    let step = 0, at = audio.currentTime + 0.05; began = at;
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

  /* ---------- fingers, mouse and keys ---------- */
  const KEYS = { ArrowLeft: "left", KeyA: "left", ArrowRight: "right", KeyD: "right", ArrowUp: "up", KeyW: "up", ArrowDown: "down", KeyS: "down", Space: "action", Enter: "action", KeyJ: "action", KeyK: "other", ShiftLeft: "other", KeyX: "other" };
  const keys = { left: false, right: false, up: false, down: false, action: false, other: false };
  const heldBy = { left: new Set(), right: new Set(), up: new Set(), down: new Set(), action: new Set(), other: new Set() };
  const pointer = { x: W / 2, y: H / 2, down: false };
  let ears = [], from, activePointer = null, botKeyTimer, canvasRect = null, thinks = 0, held = [];
  const call = (kind, a, b, c, d) => {
    for (let i = 0, end = ears.length; i < end && phase === "play"; i++) {
      if (ears[i]?.[0] !== kind) continue;
      const hear = ears[i][1];
      try {
        if (kind === "drag") hear(a, b, c, d);
        else if (typeof b === "number") hear(a, b);
        else hear(a);
      } catch (error) { fault(error); }
    }
  };
  const stage = $("stage");
  const refreshRect = () => { const c = stage.firstElementChild; canvasRect = c?.getBoundingClientRect ? c.getBoundingClientRect() : null; };
  const placeX = (e) => { if (!canvasRect || !canvasRect.width) refreshRect(); return canvasRect && canvasRect.width ? clamp(((e.clientX - canvasRect.left) / canvasRect.width) * W, 0, W) : 0; };
  const placeY = (e) => { if (!canvasRect || !canvasRect.height) refreshRect(); return canvasRect && canvasRect.height ? clamp(((e.clientY - canvasRect.top) / canvasRect.height) * H, 0, H) : 0; };
  const press = (x, y) => { from = { x, y, at: performance.now(), swiped: false }; pointer.x = x; pointer.y = y; pointer.down = true; call("press", x, y); };
  const move = (x, y) => {
    const dx = x - pointer.x, dy = y - pointer.y; pointer.x = x; pointer.y = y; call("move", x, y);
    if (!pointer.down || !from) return;
    call("drag", dx, dy, x, y);
    if (!from || phase !== "play") return;
    const sx = x - from.x, sy = y - from.y;
    if (!from.swiped && Math.hypot(sx, sy) > 46) { from.swiped = true; call("swipe", Math.abs(sx) > Math.abs(sy) ? (sx > 0 ? "right" : "left") : sy > 0 ? "down" : "up"); }
  };
  const release = (x, y, cancel = false) => { if (!pointer.down) return; pointer.x = x; pointer.y = y; pointer.down = false; activePointer = null; call("release", x, y); if (!cancel && from && !from.swiped && Math.hypot(x - from.x, y - from.y) <= 46 && performance.now() - from.at < 600) call("tap", x, y); from = undefined; };
  const key = (name, down, source = "default") => {
    const set = heldBy[name]; if (!set) return;
    if (down) set.add(source); else set.delete(source);
    const next = set.size > 0;
    if (keys[name] === next) return;
    keys[name] = next;
    call(next ? "key" : "keyup", name);
  };
  stage.addEventListener("pointerdown", (e) => {
    wake();
    if (marking) return mark(e);
    if (phase !== "play" || activePointer !== null || (e.pointerType === "mouse" && e.button !== 0)) return;
    refreshRect();
    activePointer = e.pointerId;
    try { stage.setPointerCapture?.(e.pointerId); } catch { /* ended or synthetic pointer */ }
    press(placeX(e), placeY(e));
  });
  stage.addEventListener("pointermove", (e) => {
    if (phase !== "play") return;
    if (activePointer !== null ? e.pointerId === activePointer : e.isPrimary) move(placeX(e), placeY(e));
  });
  stage.addEventListener("pointerup", (e) => {
    if (e.pointerId !== activePointer) return;
    const x = placeX(e), y = placeY(e);
    release(x, y, !canvasRect || e.clientX < canvasRect.left || e.clientX > canvasRect.left + canvasRect.width || e.clientY < canvasRect.top || e.clientY > canvasRect.top + canvasRect.height);
  });
  for (const end of ["pointercancel", "lostpointercapture"]) stage.addEventListener(end, (e) => e.pointerId === activePointer && release(placeX(e), placeY(e), true));
  addEventListener("contextmenu", (e) => e.preventDefault());
  addEventListener("keydown", (e) => {
    if (e.code === "Escape" && marking) { marking = false; root.classList?.remove("mark"); if (parent !== window) parent.postMessage({ zoawu: "mark", on: false }, "*"); return; }
    wake();
    if (e.code === "Escape" && !$("panel").hidden) return closePanel();
    if (e.code === "Escape" || e.code === "KeyP") return void (e.repeat || (phase === "play" ? pause() : phase === "paused" && resume()));
    if (e.code === "KeyM" && !e.repeat) return hush();
    const name = KEYS[e.code]; if (!name) return;
    if ((e.code === "Enter" || e.code === "Space") && e.target?.tagName === "BUTTON" && !e.target.dataset.key) return;
    if (phase !== "play") { if (name === "action" && !e.repeat && performance.now() - ended > 450 && !/^(BUTTON|INPUT)$/.test(document.activeElement?.tagName ?? "")) { e.preventDefault(); go(); } return; }
    e.preventDefault(); if (!e.repeat) key(name, true, e.code);
  });
  addEventListener("keyup", (e) => KEYS[e.code] && key(KEYS[e.code], false, e.code));
  const letGo = (cancel = true) => {
    clearTimeout(botKeyTimer); botKeyTimer = undefined; held = [];
    for (const name in heldBy) {
      if (heldBy[name].size) { heldBy[name].clear(); if (keys[name]) { keys[name] = false; call("keyup", name); } }
    }
    for (const b of $("pad")?.querySelectorAll?.("button.on") ?? []) b.classList.remove("on");
    if (pointer.down) release(pointer.x, pointer.y, cancel);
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
  let marking = false;
  const mark = (e) => {
    refreshRect();
    const x = placeX(e), y = placeY(e); marking = false; root.classList.remove("mark");
    made.shot((image) => {
      const c = document.createElement("canvas"), g = c.getContext("2d"), near = safely(() => made.at(x, y)) ?? [];
      c.width = 720; c.height = Math.round((720 * H) / W); g.drawImage(image, 0, 0, c.width, c.height);
      const [px, py] = [(x / W) * 720, (y / H) * c.height]; for (const [color, wide] of [["#000", 12], ["#ff2d6f", 7]]) { g.strokeStyle = color; g.lineWidth = wide; g.beginPath(); g.arc(px, py, 44, 0, 7); g.stroke(); }
      parent.postMessage({ zoawu: "mark", x: x / W, y: y / H, near: [...new Set(near)].slice(0, 3), picture: c.toDataURL("image/jpeg", 0.82) }, "*");
    });
  };
  if (parent !== window) addEventListener("message", (e) => {
    if (e.source !== parent) return;
    if (e.data?.zoawu === "ping") return parent.postMessage({ zoawu: "pong", ready: window.__zw.ready }, "*");
    if (e.data?.zoawu !== "mark" || !made) return;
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
  let ended = -1e9;
  /* Levels: each has 0 to 3 stars, and one that has a star opens the next. */
  const LEVELS = D.levels ?? 0, savedStars = store.get("stars"), starsOf = Array.isArray(savedStars) ? savedStars.map((n) => clamp(Number(n) || 0, 0, 3)) : [];
  const open = (n) => n === 1 || (starsOf[n - 2] ?? 0) > 0;
  let chosen = 1; while (chosen < LEVELS && open(chosen + 1)) chosen++;
  const el = (tag, more = {}, ...inner) => { const e = Object.assign(document.createElement(tag), more); e.append(...inner); return e; };
  const starred = (n) => "★".repeat(n) + "☆".repeat(3 - n);
  const menu = () => {
    const button = (text, onclick) => el("button", { type: "button", textContent: text, onclick: () => { wake(); sound("tap"); onclick(); } });
    $("menu").replaceChildren(...[
      phase === "paused" && button(T.restart, begin),
      phase !== "title" && button(T.home, home),
      LEVELS && phase !== "paused" && button(T.levels, showLevels),
      phase !== "over" && button(T.settings, showSettings),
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
    wishes[name] = value; store.set("settings", wishes);
    if (fxBus) fxBus.gain.value = wishes.effects / 100;
    if (musicBus) musicBus.gain.value = wishes.music / 100;
  };
  function showSettings() {
    const slide = (name) => el("label", {}, el("span", { textContent: T[name] }), el("input", { type: "range", min: 0, max: 100, step: 5, value: wishes[name], oninput: (e) => wish(name, Number(e.target.value)), onchange: () => name === "effects" && sound("coin") }));
    const tick = (text, on, set) => el("label", {}, el("span", { textContent: text }), el("input", { type: "checkbox", checked: on, onchange: (e) => set(e.target.checked) }));
    panel(T.settings,
      slide("music"), slide("effects"),
      ...(coarse && navigator.vibrate ? [tick(T.vibration, wishes.vibration, (on) => wish("vibration", on))] : []),
      tick(T.calm, wishes.calm, (on) => wish("calm", on)),
      ...(document.fullscreenEnabled ? [tick(T.full, Boolean(document.fullscreenElement), (on) => void (on ? root.requestFullscreen() : document.exitFullscreen()).catch(() => {}))] : []),
      el("small", { textContent: `${D.depth === "3d" ? "three.js" : "Phaser"}${D.physics === "solid" ? (D.depth === "3d" ? ", cannon-es" : ", Matter.js") : ""}${D.art.length ? ", Fluent Emoji" : ""} · MIT` }));
  }
  const crest = () => {
    const shown = phase === "title" ? Object.values(window.ART ?? {}).slice(0, 3) : [];
    $("crest").replaceChildren(...shown.map((svg) => el("img", { alt: "", src: `data:image/svg+xml,${encodeURIComponent(svg)}` })));
  };
  const front = () => { card(D.title, "", `${D.tagline}\n${D.controls}${best() && D.scored ? `\n${T.best}: ${best()}` : ""}`, T.play); $("card").querySelector("p").style.whiteSpace = "pre-line"; };
  function home() { if (LEVELS && lastWon && phase === "over") chosen = Math.min(chosen + 1, LEVELS); letGo(true); resetClock(); phase = "title"; made?.hold(true); music(false); Object.assign(state, { score: 0, level: 0, lives: null }); front(); show(); }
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
  const count = (stat, n = 1) => { if (!Number.isFinite(n)) throw new Error("Z.count: not a number"); const was = stats[stat] ?? 0; stats[stat] = was + n; for (const g of aims) if (g.stat === stat && was < g.count && was + n >= g.count) { say(`★ ${g.say}`, 2.2); sound("power"); } };

  const drawnNow = () => new Promise((resolve) => {
    if (!made?.shot) return resolve(true);
    try {
      made.shot((image) => {
        try {
          const c = document.createElement("canvas"); c.width = c.height = 64;
          const g = c.getContext("2d"); g.drawImage(image, 0, 0, 64, 64);
          const d = g.getImageData(0, 0, 64, 64).data, r = d[0], gr = d[1], b = d[2];
          for (let i = 4; i < d.length; i += 4) if (Math.abs(d[i] - r) > 10 || Math.abs(d[i + 1] - gr) > 10 || Math.abs(d[i + 2] - b) > 10) return resolve(true);
          resolve(false);
        } catch { resolve(true); }
      });
    } catch { resolve(true); }
  });

  /* The clock of a round. A blow can hold it for a moment, and it stands while the game does. */
  let clock = 0, flow = 1, flowFor = 0, still = 0, jobs = [], streak = 0, flashed = 0;
  const advance = (real) => {
    if (still > 0) { still -= real; return 0; }
    if (flowFor > 0 && (flowFor -= real) <= 0) flow = 1;
    const dt = real * flow; clock += dt; heat = Math.max(heat - dt * 0.02, ramp(0.1, 0.85, 50));
    for (let i = 0, end = jobs.length; i < end; i++) {
      const job = jobs[i]; if (job.dead) continue;
      job.left -= dt; if (job.left > 0) continue;
      if (job.every) { const next = typeof job.every === "function" ? job.every() : job.every; job.left += Math.max(0.03, Number.isFinite(next) ? next : 0.03); }
      else job.dead = true;
      safely(job.work);
      if (phase !== "play") break;
    }
    for (let i = jobs.length - 1; i >= 0; i--) if (jobs[i].dead) jobs.splice(i, 1);
    return dt;
  };
  const ramp = (from, to, seconds = 60) => from + (to - from) * (1 - Math.exp((-2.3 * clock) / seconds));
  const pulse = () => { const beat = 60 / clamp(D.music?.bpm ?? 110, 60, 180), at = audio?.state === "running" && tune ? audio.currentTime - began : clock; return Math.exp(-5 * (((at / beat) % 1 + 1) % 1)); };
  let hushSay;
  const say = (text, seconds = 1.4) => { $("say").textContent = text; $("say").classList.add("on"); clearTimeout(hushSay); hushSay = setTimeout(() => $("say").classList.remove("on"), seconds * 1000); };
  function go() { if (!made || !window.__zw.ready || !$("panel").hidden) return; if (phase === "paused") return resume(); wake(); sound("tap"); begin(); }
  function begin(level) {
    // After a level that was won comes the next one.
    if (LEVELS) chosen = Number.isInteger(level) ? level : lastWon && phase === "over" ? Math.min(chosen + 1, LEVELS) : chosen;
    letGo(true); resetClock(); lastWon = false; ears = []; jobs = []; clock = flowFor = still = heat = streak = 0; flow = 1; $("streak").textContent = ""; const box = $("fault"); if (box) box.hidden = true; round++; Object.assign(state, { score: 0, level: LEVELS ? chosen : 0, lives: null, peakScore: 0, peakLevel: LEVELS ? chosen : 0 });
    phase = "play"; $("panel").hidden = true; $("card").hidden = true; $("card").inert = true; $("say").classList.remove("on"); $("go").blur(); show(); music(true); made?.again(); if (parent !== window) parent.postMessage({ zoawu: "play" }, "*");
  }
  function pause() { if (phase !== "play") return; letGo(true); resetClock(); phase = "paused"; made?.hold(true); music(false); card(T.paused, "", D.controls, T.go); show(); }
  function resume() { if (phase !== "paused" || document.hidden) return; wake(); resetClock(); phase = "play"; const box = $("fault"); if (box) box.hidden = true; $("panel").hidden = true; $("card").hidden = true; $("card").inert = true; $("go").blur(); made?.hold(false); music(true); show(); }
  function over(won, stars = 3) {
    if (phase !== "play") return;
    letGo(true);
    if (phase !== "play") return;
    resetClock(); lastWon = Boolean(won); phase = "over"; ended = performance.now(); music(false); sound(won ? "win" : "lose");
    const old = best(), record = D.scored && state.score > old; if (record) store.set("best", state.score);
    store.set("stats", stats); show(); const at = round, got = won ? clamp(Math.round(stars), 1, 3) : 0;
    if (LEVELS && got > (starsOf[chosen - 1] ?? 0)) { for (let i = 0; i < chosen; i++) starsOf[i] ??= 0; starsOf[chosen - 1] = got; store.set("stars", starsOf); }
    setTimeout(() => phase === "over" && round === at && (made?.hold(true), card(won ? T.won : T.lost, D.scored ? state.score : "", D.scored ? (record && old ? T.record : `${T.best}: ${best()}`) : "", LEVELS && won && chosen < LEVELS ? T.next : T.again), LEVELS && won && ($("stars").hidden = false, $("stars").textContent = starred(got), $("stars").setAttribute("aria-label", `${got}/3`))), 650);
  }
  $("go").onclick = go; $("back").onclick = closePanel;
  /* A gamepad is a third pair of hands: it holds the same keys, and walks through the menus. */
  const PADS = { 0: "action", 1: "other", 2: "other", 12: "up", 13: "down", 14: "left", 15: "right" };
  let gripped = new Set(), padless = false;
  const padsNow = () => { if (!padless) try { return navigator.getGamepads?.() ?? []; } catch { padless = true; } return []; }; // a frame may be forbidden to ask
  const grip = () => {
    const now = new Set();
    for (const pad of padsNow()) {
      if (!pad?.connected) continue;
      pad.buttons.forEach((b, i) => b.pressed && now.add(i === 9 ? "start" : PADS[i]));
      const [x = 0, y = 0] = pad.axes; if (Math.abs(x) > 0.45) now.add(x < 0 ? "left" : "right"); if (Math.abs(y) > 0.45) now.add(y < 0 ? "up" : "down");
    }
    now.delete(undefined);
    const fresh = [...now].filter((name) => !gripped.has(name)), gone = [...gripped].filter((name) => !now.has(name)); gripped = now;
    for (const name of gone) if (name !== "start") key(name, false, "gamepad");
    if (fresh.length) wake();
    for (const name of fresh) {
      if (name === "start") { phase === "play" ? pause() : phase === "paused" ? resume() : go(); return; }
      if (phase === "play") { key(name, true, "gamepad"); continue; }
      if (performance.now() - ended < 700) continue;
      const box = $("panel").hidden ? $("card") : $("panel"), all = [...box.querySelectorAll("button:not(:disabled), input")], at = all.indexOf(document.activeElement);
      if (name === "action") (all[at] ?? $("go")).click();
      else if (name === "other") { if (!$("panel").hidden) closePanel(); else if (phase === "paused") resume(); }
      else if (all[at]?.type === "range" && (name === "left" || name === "right")) { all[at].value = Number(all[at].value) + (name === "left" ? -10 : 10); all[at].dispatchEvent(new Event("input")); }
      else all[(at + (name === "up" || name === "left" ? -1 : 1) + all.length) % all.length]?.focus();
    }
  };
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) { pendingTake.clear(); pause(); hushAudio(); resetClock(); }
    else resetClock();
  });
  let onResize;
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
    onResize?.();
  };
  addEventListener("resize", size);
  addEventListener("orientationchange", () => { size(); if (typeof requestAnimationFrame === "function") requestAnimationFrame(size); });
  window.visualViewport?.addEventListener?.("resize", size);
  const watchDpr = () => { matchMedia(`(resolution: ${devicePixelRatio || 1}dppx)`)?.addEventListener?.("change", () => { size(); watchDpr(); }, { once: true }); };
  watchDpr();

  /* ---------- what the game gets ---------- */
  let seed = 1;
  const Z = {
    W, H, state, keys, pointer, colors: D.colors, font: getComputedStyle(root).getPropertyValue("--type"),
    color: (name) => parseInt((D.colors[name] ?? name).replace("#", ""), 16),
    on: (kind, hear) => void ears.push([kind, hear]),
    tell(news) {
      const was = state.score; for (const name of ["score", "level", "lives"]) if (news[name] !== undefined && news[name] !== null) { if (!Number.isFinite(news[name])) throw new Error(`Z.tell: ${name} is not a number`); state[name] = Math.round(news[name]); }
      state.peakScore = Math.max(state.peakScore, state.score); state.peakLevel = Math.max(state.peakLevel, state.level);
      if (state.score > was) { const s = $("score"); s.classList.remove("up"); void s.offsetWidth; s.classList.add("up"); } show();
    },
    add: (points) => Z.tell({ score: state.score + points }),
    /** The level that is played, from 1, in a game with levels. */
    get stage() { return LEVELS ? chosen : 1; },
    win: (stars) => over(true, Number.isFinite(stars) ? stars : 3), lose: () => over(false), say, sound,
    buzz: (ms = 20) => { if (!wishes.vibration) return; try { navigator.vibrate?.(ms); } catch { /* not everywhere */ } },
    random: () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; },
    between: (a, b) => a + (b - a) * Z.random(), pick: (list) => list[Math.floor(Z.random() * list.length)],
    get time() { return clock; }, get pulse() { return pulse(); }, ramp, tone: (n) => sound("note", 2 ** (n / 5)),
    every: (seconds, work) => { const job = { every: seconds, left: typeof seconds === "function" ? seconds() : seconds, work, dead: false }; jobs.push(job); return () => void (job.dead = true); },
    after: (seconds, work) => void jobs.push({ left: seconds, work, dead: false }),
    /** How much comes at the player now, 0 to 1: it swells for fifteen seconds, then lets them breathe for five, and each wave is higher. */
    get tide() { const at = clock % 20; return ramp(0.35, 1, 90) * (at < 15 ? 0.45 + 0.55 * (at / 15) : 0.25); },
    heat: (value) => void (heat = clamp(value, 0, 1)),
    freeze: (ms = 60) => void (still = Math.max(still, clamp(ms, 0, 250) / 1000)),
    slow: (to = 0.35, seconds = 0.6) => { flow = clamp(to, 0.05, 1); flowFor = seconds; },
    /** One more in a row, or 0 when it breaks. The answer is what a point is worth now. */
    streak(more = 1) { streak = more ? streak + more : 0; const worth = 1 + Math.min(9, Math.floor(streak / 5)); const s = $("streak"); s.textContent = worth > 1 ? `×${worth}` : ""; s.classList.remove("up"); void s.offsetWidth; s.classList.add("up"); if (more) sound("coin", 2 ** (Math.min(streak - 1, 12) / 5)); return worth; },
    count,
    /** Never more than three in a second: quicker light harms some eyes. */
    flash: (color = "#ffffff") => { if (wishes.calm || performance.now() - flashed < 350) return; flashed = performance.now(); const f = $("flash"); f.style.background = D.colors[color] ?? color; f.classList.remove("on"); void f.offsetWidth; f.classList.add("on"); },
    save: (key, value) => store.set(`own.${key}`, value), load: (key) => store.get(`own.${key}`),
    get best() { return best(); }, get playing() { return phase === "play"; },
    /** Buttons for thumbs, on a device without keys. */
    pad(names) {
      const pad = $("pad"); if (!coarse) return;
      const face = { left: "◀", right: "▶", up: "▲", down: "▼", action: "A", other: "B" }, button = (n) => names.includes(n) ? `<button type="button" class="${n}" data-key="${n}" aria-label="${n}">${face[n]}</button>` : "";
      pad.innerHTML = `<div class="way">${["up", "left", "right", "down"].map(button).join("")}</div><div>${button("other")}${button("action")}</div>`; pad.classList.add("on");
      for (const b of pad.querySelectorAll("button")) {
        const ids = new Set();
        const drop = (e) => { if (!ids.delete(e.pointerId)) return; if (!ids.size) b.classList.remove("on"); key(b.dataset.key, false, `pad:${e.pointerId}`); };
        b.onpointerdown = (e) => { e.preventDefault(); wake(); ids.add(e.pointerId); try { b.setPointerCapture(e.pointerId); } catch {} b.classList.add("on"); key(b.dataset.key, true, `pad:${e.pointerId}`); };
        b.onpointerup = b.onpointercancel = b.onlostpointercapture = drop;
      }
    },
  };

  /** The game plays itself through the same ears that a person's hands reach. */
  function play(now) {
    if (!bot || phase !== "play" || !def.bot || now - thinks < 80) return;
    thinks = now; const act = safely(() => def.bot(Z)) ?? {};
    const hold = Array.isArray(act.hold) ? act.hold : []; for (const name of held) if (!hold.includes(name)) key(name, false, "bot"); for (const name of hold) if (name in keys) key(name, true, "bot"); held = hold;
    if (act.key in keys) { key(act.key, true, "bot-tap"); clearTimeout(botKeyTimer); botKeyTimer = setTimeout(() => key(act.key, false, "bot-tap"), 60); }
    if (act.move) move(...act.move);
    if (act.tap) { press(...act.tap); release(...act.tap); }
    if (act.press) { if (!pointer.down) press(...act.press); else move(...act.press); } else if (act.press === false && pointer.down) release(pointer.x, pointer.y);
    if (act.swipe) { const [x, y] = [W / 2, H / 2], [dx, dy] = { left: [-90, 0], right: [90, 0], up: [0, -90], down: [0, 90] }[act.swipe] ?? [0, 0]; press(x, y); move(x + dx, y + dy); release(x + dx, y + dy); }
    if (act.drag) { const [a, b, c, d] = act.drag; press(a, b); for (let i = 1; i <= 6; i++) move(a + (c - a) * i / 6, b + (d - b) * i / 6); release(c, d); }
  }
  const tick = (now) => {
    const ms = lastFrame === undefined ? 0 : now - lastFrame;
    lastFrame = now;
    if (phase === "play" && ms > 0) pushFrame(ms);
    grip();
    play(now);
    return clamp(ms, 0, 50) / 1000;
  };

  // Draw between steps, then put the simulation's values back before the game can read them.
  const xy = ["x", "y"], xyz = ["x", "y", "z"], flatPose = ["x", "y", "rotation", "scaleX", "scaleY"], scroll = ["scrollX", "scrollY"], tile = ["tilePositionX", "tilePositionY"], angle = ["angle"], matterScale = ["_scaleX", "_scaleY"];
  // What jumps further than `leap` in one step was put there, and did not fly there.
  function motion(leap) {
    const targets = [], names = [], before = [], after = [], change = [], angles = [];
    let count = 0;
    return {
      clear() { targets.fill(undefined, 0, count); count = 0; },
      mark(target, fields, turn = false) {
        for (let i = 0; i < fields.length; i++) {
          const name = fields[i], value = target[name];
          if (!Number.isFinite(value)) continue;
          targets[count] = target; names[count] = name; before[count] = value; angles[count++] = turn || name === "rotation";
        }
      },
      finish() {
        let moved = 0;
        for (let i = 0; i < count; i++) {
          const target = targets[i], name = names[i], value = target[name];
          if (!Number.isFinite(value) || value === before[i]) continue;
          let delta = value - before[i];
          if (angles[i] && Math.abs(delta) > Math.PI) delta -= Math.round(delta / (2 * Math.PI)) * 2 * Math.PI;
          else if (Math.abs(delta) > leap) continue;
          targets[moved] = target; names[moved] = name; change[moved++] = delta;
        }
        targets.fill(undefined, moved, count);
        count = moved;
      },
      mix() {
        const lag = 1 - acc / STEP;
        for (let i = 0; i < count; i++) {
          const target = targets[i], name = names[i];
          after[i] = target[name];
          target[name] = after[i] - change[i] * lag;
        }
      },
      restore() { for (let i = 0; i < count; i++) if (targets[i][names[i]] !== after[i]) targets[i][names[i]] = after[i]; },
    };
  }

  /* ---------- flat games: Phaser ---------- */
  function flat(game) {
    def = game;
    const solid = D.physics === "solid";
    let drawK = K;
    const pose = motion(120);
    const mark = (list) => {
      for (let i = 0; i < list.length; i++) {
        const o = list[i];
        if (solid && o.body?.type === "body") {
          // Matter's setters move the collision shape as well as the picture.
          pose.mark(o.body.position, xy); pose.mark(o.body, angle, true); pose.mark(o, matterScale);
        } else pose.mark(o, flatPose);
        if (o.tilePositionX !== undefined) pose.mark(o, tile);
        if (Array.isArray(o.list)) mark(o.list);
      }
    };
    class Play extends Phaser.Scene {
      constructor() { super("play"); }
      create() {
        const cam = this.cameras.main, scene = this;
        let mixed = false;
        const mix = () => { mixed = phase === "play"; if (mixed) pose.mix(); };
        const restore = () => { if (mixed) pose.restore(); };
        this.events.on("prerender", mix);
        this.events.on("render", restore);
        this.events.once("shutdown", () => { this.events.off("prerender", mix); this.events.off("render", restore); });
        // The canvas is drawn finer than the game counts. These keep the camera's own words true for the game.
        cam.setOrigin(0, 0).setZoom(drawK); cam.setBackgroundColor(D.colors.back);
        cam.clampX = (x) => clamp(x, cam._bounds.x, Math.max(cam._bounds.x, cam._bounds.right - W)); cam.clampY = (y) => clamp(y, cam._bounds.y, Math.max(cam._bounds.y, cam._bounds.bottom - H));
        const draw = cam.preRender.bind(cam); cam.preRender = () => { draw(); cam.worldView.setTo(cam.scrollX, cam.scrollY, W, H); };
        let after; cam.startFollow = (who, _, lx = 1, ly = lx, ox = 0, oy = 0) => { after = { who, lx, ly, ox, oy }; cam.centerOn(who.x - ox, who.y - oy); return cam; }; cam.stopFollow = () => ((after = undefined), cam);
        cam.centerOn = (x, y) => { cam.scrollX = x - W / 2; cam.scrollY = y - H / 2; if (cam.useBounds) { cam.scrollX = cam.clampX(cam.scrollX); cam.scrollY = cam.clampY(cam.scrollY); } return cam; };
        this.follow = () => { if (after) { const x = cam.scrollX + W / 2, y = cam.scrollY + H / 2; cam.centerOn(x + (after.who.x - after.ox - x) * after.lx, y + (after.who.y - after.oy - y) * after.ly); } };
        const text = this.add.text.bind(this.add); this.add.text = (x, y, words, style = {}) => text(x, y, words, { fontFamily: Z.font, color: D.colors.ink, ...style }).setResolution(drawK);
        this.physics?.world.setBounds(0, 0, W, H);
        Z.scene = this;
        Z.picture = (name, w, h, paint) => { if (!scene.textures.exists(name)) { const t = scene.textures.createCanvas(name, Math.ceil(w * K), Math.ceil(h * K)), c = t.getContext(); c.scale(K, K); paint(c, w, h); t.refresh(); } return name; };
        /** Pictures are painted finer than they count, so they come in at their own size. */
        Z.image = (x, y, name) => this.add.image(x, y, name).setScale(1 / K);
        Z.body = (x, y, name, { round = false, still = false, bounce = 0.2, grip = 0.3, weight } = {}) => {
          if (!solid) { const b = this.physics.add.image(x, y, name).setScale(1 / K); if (round) b.setCircle(b.width / 2); if (still) b.setImmovable(true).body.setAllowGravity(false); return b; }
          const b = this.matter.add.image(x, y, name, undefined, { isStatic: still, restitution: bounce, friction: grip, ...(weight && { density: weight * 0.001 }) }); if (round) b.setCircle(b.width / 2, { isStatic: still, restitution: bounce, friction: grip, ...(weight && { density: weight * 0.001 }) }); return b.setScale(1 / K);
        };
        Z.k = 1 / K;
        for (const [name, drawn] of art) if (!this.textures.exists(name)) this.textures.addCanvas(name, drawn);
        Z.squash = (what, much = 0.25) => { what.zwScale ??= [what.scaleX, what.scaleY]; const [sx, sy] = what.zwScale; this.tweens.killTweensOf(what, ["scaleX", "scaleY"]); what.setScale(sx * (1 + much), sy * (1 - much)); this.tweens.add({ targets: what, scaleX: sx, scaleY: sy, duration: 420, ease: "Elastic.out" }); };
        Z.trail = (what, color = D.colors.accent) => { dot(); return this.add.particles(0, 0, "zw-dot", { follow: what, speed: { min: 0, max: 30 }, scale: { start: 1 / K, end: 0 }, alpha: { start: 0.5, end: 0 }, lifespan: 380, frequency: 28, tint: Z.color(color) }).setDepth((what.depth ?? 0) - 1); };
        Z.backdrop = (kind) => backdrop(this, kind);
        const dot = () => Z.picture("zw-dot", 16, 16, (c) => { c.fillStyle = "#fff"; c.beginPath(); c.arc(8, 8, 8, 0, 7); c.fill(); });
        Z.burst = (x, y, color = D.colors.accent, count = 14) => { dot(); const p = this.add.particles(x, y, "zw-dot", { speed: { min: 80, max: 420 }, angle: { min: 0, max: 360 }, scale: { start: 1 / K, end: 0 }, lifespan: { min: 250, max: 600 }, gravityY: 500, tint: typeof color === "number" ? color : Z.color(color), emitting: false }).setDepth(900); p.explode(clamp(count, 1, 60)); this.time.delayedCall(700, () => p.destroy()); };
        Z.popup = (x, y, words, color = D.colors.ink) => { const t = this.add.text(x, y, words, { fontSize: "42px", fontStyle: "800", color, stroke: "#0008", strokeThickness: 6 }).setOrigin(0.5).setDepth(901); this.tweens.add({ targets: t, y: y - 90, alpha: 0, duration: 800, ease: "Cubic.out", onComplete: () => t.destroy() }); };
        Z.shake = (strength = 1) => wishes.calm || cam.shake(180, 0.006 * strength);
        safely(() => def.create(this, Z));
      }
      update(now) {
        const real = tick(now);
        if (phase !== "play") return;
        acc = Math.min(acc + real, STEP * 4);
        try {
          while (acc + ROUNDING >= STEP && phase === "play") {
            acc = Math.max(0, acc - STEP);
            pose.clear(); mark(this.children.list); pose.mark(this.cameras.main, scroll);
            const go = advance(STEP);
            this.tweens.timeScale = go ? flow : 0.001;
            if (go && phase === "play") {
              if (solid) {
                this.matter.world.engine.timing.timeScale = flow;
                this.matter.world.step(STEP * 1000);
              } else {
                this.physics.world.timeScale = 1 / flow;
                this.physics.world.update(now, STEP * 1000);
                this.physics.world.postUpdate();
              }
              if (phase === "play") def.update?.(this, Z, go);
              this.follow?.();
            }
            pose.finish();
          }
        } catch (error) { fault(error); }
      }
    }
    const game2 = new Phaser.Game({ type: Phaser.AUTO, parent: stage, width: Math.round(W * drawK), height: Math.round(H * drawK), backgroundColor: D.colors.back, scene: Play, banner: false, autoFocus: false, audio: { noAudio: true }, input: { keyboard: false }, scale: { mode: Phaser.Scale.NONE }, render: { antialias: !D.pixel, pixelArt: Boolean(D.pixel), roundPixels: Boolean(D.pixel), powerPreference: "high-performance" }, physics: solid ? { default: "matter", matter: { gravity: { x: 0, y: (def.gravity ?? 1000) / 1000 }, enableSleeping: true, autoUpdate: false } } : { default: "arcade", arcade: { gravity: { x: 0, y: def.gravity ?? 0 }, fps: 120, customUpdate: true } }, callbacks: { postBoot: () => { size(); window.__zw.ready = true; if (parent !== window) parent.postMessage({ zoawu: "ready" }, "*"); } } });
    const scene = () => game2.scene.getScene("play");
    onResize = () => {
      const nk = wantK(); if (nk === drawK) return;
      drawK = nk; game2.scale.resize(Math.round(W * drawK), Math.round(H * drawK));
      const sc = scene(); if (sc?.cameras?.main) sc.cameras.main.setZoom(drawK);
    };
    made = { again: () => { pose.clear(); game2.scene.resume("play"); scene().scene.restart(); }, hold: (s) => { pose.clear(); if (s) game2.scene.pause("play"); else game2.scene.resume("play"); }, things: () => scene()?.children.length ?? 0,
      shot: (take) => game2.renderer.snapshot(take),
      at: (x, y) => { const s = scene(), cam = s.cameras.main; return [...s.children.list].reverse().filter((o) => { if (!o.visible || o.depth < -50 || !o.getBounds) return false; const b = o.getBounds(), f = o.scrollFactorX ?? 1; return b.contains(x + cam.scrollX * f, y + cam.scrollY * (o.scrollFactorY ?? 1)); }).map((o) => (o.text ? `the words "${o.text}"` : o.texture?.key)).filter((n) => n && !n.startsWith("__") && !n.startsWith("zw-")); } };
    waits(() => game2.scene.pause("play"));
  }
  /** Scenery in three depths, painted once in the colours of the game. It joins at its sides, so it can go on for ever. */
  function backdrop(scene, kind = "hills") {
    const mix = (a, b, t) => { const [x, y] = [Z.color(a), Z.color(b)]; return `#${[16, 8, 0].map((s) => Math.round(((x >> s) & 255) * (1 - t) + ((y >> s) & 255) * t).toString(16).padStart(2, "0")).join("")}`; };
    const { back, main, second, ink } = D.colors, of = (n) => { const x = Math.sin(n * 127.1) * 43758.5; return x - Math.floor(x); };
    const wrap = (w, x, r, paint) => { for (const at of [x - w, x, x + w]) if (at > -r && at < w + r) paint(at); };
    const ridge = (c, w, h, base, tall, waves, color) => { c.fillStyle = color; c.beginPath(); c.moveTo(0, h); for (let x = 0; x <= w; x += 6) { const a = (x / w) * Math.PI * 2; c.lineTo(x, h * base - tall * (Math.sin(a * waves) * 0.6 + Math.sin(a * (waves * 2 + 1) + 1) * 0.3)); } c.lineTo(w, h); c.fill(); };
    const cloud = (c, w, h, i, color) => { const x = of(i) * w, y = h * (0.12 + 0.4 * of(i + 9)), r = 26 + 30 * of(i + 5); c.fillStyle = color; wrap(w, x, r * 4, (at) => { c.beginPath(); for (const [dx, dy, s] of [[-1.5, 0.2, 0.7], [-0.5, -0.3, 1], [0.6, -0.1, 0.85], [1.5, 0.25, 0.6]]) { c.moveTo(at + dx * r + s * r, y + dy * r); c.arc(at + dx * r, y + dy * r, s * r, 0, 7); } c.fill(); }); };
    const tree = (c, x, y, s, color) => { c.fillStyle = color; for (const [dy, r] of [[0, 1], [-0.7, 0.78], [-1.35, 0.52]]) { c.beginPath(); c.moveTo(x - r * s, y + dy * s); c.lineTo(x, y + (dy - 1.3) * s); c.lineTo(x + r * s, y + dy * s); c.fill(); } c.fillRect(x - s * 0.12, y, s * 0.24, s * 0.5); };
    const stars = (c, w, h, n, seed, size) => { for (let i = 0; i < n; i++) { c.globalAlpha = 0.25 + 0.7 * of(i + seed); c.fillStyle = ink; c.beginPath(); c.arc(of(i * 3 + seed) * w, of(i * 7 + seed) * h, size * (0.5 + of(i + seed * 2)), 0, 7); c.fill(); } c.globalAlpha = 1; };
    const blocks = (c, w, h, n, tall, color, lit) => { for (let i = 0; i < n; i++) { const bw = w / n, x = i * bw, bh = h * tall * (0.55 + 0.6 * of(i + tall * 50)); c.fillStyle = color; c.fillRect(x, h - bh, bw - 4, bh); if (lit) { c.fillStyle = lit; for (let wx = x + 10; wx < x + bw - 18; wx += 20) for (let wy = h - bh + 14; wy < h; wy += 26) if (of(wx * 1.3 + wy * 7.7) > 0.62) c.fillRect(wx, wy, 8, 12); } } };
    const PAINT = {
      sky: [(c, w, h) => [1, 2, 3].forEach((i) => cloud(c, w, h, i, mix(back, ink, 0.16))), (c, w, h) => [4, 5].forEach((i) => cloud(c, w, h, i, mix(back, ink, 0.3)))],
      hills: [(c, w, h) => { [1, 2].forEach((i) => cloud(c, w, h, i, mix(back, ink, 0.18))); ridge(c, w, h, 0.62, 60, 1, mix(back, second, 0.2)); }, (c, w, h) => ridge(c, w, h, 0.74, 44, 2, mix(back, second, 0.38)), (c, w, h) => ridge(c, w, h, 0.88, 26, 3, mix(back, second, 0.6))],
      forest: [(c, w, h) => { ridge(c, w, h, 0.6, 40, 1, mix(back, second, 0.15)); }, (c, w, h) => { for (let i = 0; i < 11; i++) wrap(w, (i + of(i)) * w / 11, 90, (x) => tree(c, x, h * 0.81, 54 + 26 * of(i + 3), mix(back, second, 0.3))); ridge(c, w, h, 0.84, 6, 2, mix(back, second, 0.3)); }, (c, w, h) => { for (let i = 0; i < 6; i++) wrap(w, (i + of(i + 20)) * w / 6, 140, (x) => tree(c, x, h * 0.92, 86 + 30 * of(i + 8), mix(back, second, 0.5))); ridge(c, w, h, 0.95, 8, 3, mix(back, second, 0.5)); }],
      desert: [(c, w, h) => { c.fillStyle = mix(back, D.colors.accent, 0.5); c.beginPath(); c.arc(w * 0.7, h * 0.3, 64, 0, 7); c.fill(); ridge(c, w, h, 0.68, 36, 1, mix(back, main, 0.22)); }, (c, w, h) => ridge(c, w, h, 0.8, 30, 2, mix(back, main, 0.4))],
      city: [(c, w, h) => { stars(c, w, h * 0.5, 40, 3, 1.4); blocks(c, w, h, 9, 0.52, mix(back, main, 0.14)); }, (c, w, h) => blocks(c, w, h, 7, 0.36, mix(back, main, 0.28), mix(back, D.colors.accent, 0.55))],
      space: [(c, w, h) => stars(c, w, h, 120, 1, 1.3), (c, w, h) => { stars(c, w, h, 34, 6, 2.6); const g = c.createRadialGradient(w * 0.68, h * 0.24, 10, w * 0.72, h * 0.28, 92); g.addColorStop(0, mix(main, ink, 0.35)); g.addColorStop(1, mix(main, back, 0.55)); c.fillStyle = g; c.beginPath(); c.arc(w * 0.72, h * 0.28, 80, 0, 7); c.fill(); }],
      sea: [(c, w, h) => { [1, 2].forEach((i) => cloud(c, w, h, i, mix(back, ink, 0.2))); ridge(c, w, h, 0.66, 8, 4, mix(back, main, 0.3)); }, (c, w, h) => ridge(c, w, h, 0.78, 12, 3, mix(back, main, 0.5)), (c, w, h) => ridge(c, w, h, 0.9, 14, 2, mix(back, main, 0.7))],
      cave: [(c, w, h) => { ridge(c, w, h, 0.76, 60, 3, mix(back, main, 0.12)); c.save(); c.scale(1, -1); c.translate(0, -h); ridge(c, w, h, 0.8, 60, 2, mix(back, main, 0.12)); c.restore(); }, (c, w, h) => { ridge(c, w, h, 0.88, 40, 4, mix(back, main, 0.24)); c.save(); c.scale(1, -1); c.translate(0, -h); ridge(c, w, h, 0.9, 40, 5, mix(back, main, 0.24)); c.restore(); }],
      grid: [(c, w, h) => { c.strokeStyle = mix(back, main, 0.22); c.lineWidth = 2; c.beginPath(); for (let x = 0; x < w; x += w / 12) { c.moveTo(x, 0); c.lineTo(x, h); } for (let y = 0; y < h; y += w / 12) { c.moveTo(0, y); c.lineTo(w, y); } c.stroke(); }],
    };
    const layers = (PAINT[kind] ?? PAINT.hills).map((paint, i) => scene.add.tileSprite(0, 0, W * K, H * K, Z.picture(`zw-${kind}-${i}`, W, H, paint)).setOrigin(0).setScale(1 / K).setDepth(-100 + i).setScrollFactor(0));
    const light = Z.picture("zw-light", 8, H, (c, w, h) => { const g = c.createLinearGradient(0, 0, 0, h); g.addColorStop(0, "#ffffff22"); g.addColorStop(0.5, "#ffffff00"); g.addColorStop(1, "#00000033"); c.fillStyle = g; c.fillRect(0, 0, w, h); });
    scene.add.image(0, 0, light).setOrigin(0).setDisplaySize(W, H).setDepth(-101).setScrollFactor(0);
    /** Goes along by so many points; what is far goes less. */
    return { move: (dx, dy = 0) => { for (let i = 0; i < layers.length; i++) { const l = layers[i], far = 0.15 * (i + 1); l.tilePositionX += dx * far * K; l.tilePositionY += dy * far * K; } } };
  }

  /** Ready pictures, drawn as fine as the screen shows them. Both kinds of games begin when they are there. */
  const art = new Map(), ART = 96;
  const drawn = Promise.all(Object.entries(window.ART ?? {}).map(async ([name, svg]) => {
    const image = new Image(); image.src = `data:image/svg+xml,${encodeURIComponent(svg)}`; await image.decode();
    const c = document.createElement("canvas"), side = Math.ceil(ART * K * (D.depth === "3d" ? 2 : 1)); c.width = c.height = side; c.getContext("2d").drawImage(image, 0, 0, side, side); art.set(name, c);
  })).catch(fault);

  const waits = (hold) => { const t = setInterval(() => { if (!window.__zw.ready) return; clearInterval(t); host.includes("go") ? begin() : setTimeout(() => phase === "title" && hold(), 400); }, 50); };

  /* ---------- deep games: three.js ---------- */
  function deep(game) {
    def = game;
    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
    renderer.setPixelRatio(1); renderer.setSize(W * K, H * K, false); renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap; renderer.toneMapping = THREE.ACESFilmicToneMapping;
    stage.append(renderer.domElement);
    const solid = D.physics === "solid", geos = new Map(), mats = new Map(), once = (map, key, make) => map.get(key) ?? (map.set(key, make()), map.get(key));
    let world, stands = false, bits = [], pairs = [], soft = [], fine = K, slowFor = 0;
    const pose = motion(4);
    const mark = (o) => {
      pose.mark(o.position, xyz); pose.mark(o.scale, xyz);
      if (o.rotation) pose.mark(o.rotation, xyz, true);
    };
    const free = (scene) => scene.traverse((o) => { o.geometry?.dispose(); for (const m of [o.material].flat()) { m?.map?.dispose(); m?.dispose(); } if (o.isInstancedMesh) o.dispose(); });
    /** What shines shows a sky. Without one, metal is black. */
    const heaven = () => {
      const ball = new THREE.SphereGeometry(10, 16, 12), at = ball.attributes.position, hues = [], high = new THREE.Color(0xffffff), back = new THREE.Color(D.colors.back).lerp(high, 0.75), low = back.clone().multiplyScalar(0.4);
      for (let i = 0; i < at.count; i++) { const y = at.getY(i) / 10; hues.push(...back.clone().lerp(y < 0 ? low : high, Math.min(1, Math.abs(y) * 2))); }
      ball.setAttribute("color", new THREE.Float32BufferAttribute(hues, 3));
      const scene = new THREE.Scene(), maker = new THREE.PMREMGenerator(renderer), paint = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide });
      scene.add(new THREE.Mesh(ball, paint)); const { texture } = maker.fromScene(scene, 0.03);
      ball.dispose(); paint.dispose(); maker.dispose(); return texture;
    };
    const shine = safely(heaven);
    const build = () => {
      if (world) {
        free(world.scene);
        for (const g of geos.values()) g.dispose();
        for (const m of mats.values()) { m.map?.dispose(); m.dispose(); }
        geos.clear(); mats.clear();
      }
      const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(tall ? 60 : 48, W / H, 0.1, 400), back = new THREE.Color(D.colors.back);
      scene.environment = shine ?? null; scene.environmentIntensity = 0.8;
      scene.background = back; scene.fog = new THREE.Fog(back, 40, 140); camera.position.set(0, 8, 12); camera.lookAt(0, 0, 0);
      const sky = new THREE.HemisphereLight(0xffffff, back, 1), sun = new THREE.DirectionalLight(0xffffff, 2.6);
      sun.position.set(8, 16, 8); sun.castShadow = true; sun.shadow.mapSize.set(1024, 1024); Object.assign(sun.shadow.camera, { left: -18, right: 18, top: 18, bottom: -18, far: 60 }); sun.shadow.bias = -0.0005; sun.shadow.normalBias = 0.03;
      scene.add(sky, sun, sun.target); world = { scene, camera, sun, sky, renderer, THREE }; bits = []; pairs = []; soft = [];
      if (solid) { const p = (world.physics = new CANNON.World({ gravity: new CANNON.Vec3(0, -(def.gravity ?? 20), 0), allowSleep: true })); p.broadphase = new CANNON.SAPBroadphase(p); p.defaultContactMaterial.contactEquationStiffness = 1e8; }
      /** Gives a thing weight. What it is made of says its shape: a ball rolls, everything else is a box around it. */
      Z.solid = (thing, { weight = 1, still = false, bounce = 0.25, grip = 0.4, hit } = {}) => {
        if (!solid) throw new Error('Z.solid needs "physics": "solid" in the design');
        const turned = thing.quaternion.clone(); thing.quaternion.identity(); thing.updateWorldMatrix(true, true); const box = new THREE.Box3().setFromObject(thing), size = box.getSize(new THREE.Vector3()), mid = box.getCenter(new THREE.Vector3()).sub(thing.position); thing.quaternion.copy(turned);
        const round = thing.geometry?.type === "SphereGeometry" || thing.userData.round, body = new CANNON.Body({ mass: still ? 0 : weight, material: new CANNON.Material({ friction: grip, restitution: bounce }), position: new CANNON.Vec3(...thing.position), quaternion: new CANNON.Quaternion(...turned) });
        body.addShape(round ? new CANNON.Sphere(size.x / 2) : new CANNON.Box(new CANNON.Vec3(size.x / 2, size.y / 2, size.z / 2)), new CANNON.Vec3(...mid)); body.allowSleep = true; body.thing = thing;
        if (hit) body.addEventListener("collide", (e) => { const at = round, other = e.body.thing, speed = Math.abs(e.contact.getImpactVelocityAlongNormal()); setTimeout(() => phase === "play" && round === at && safely(() => hit(other, speed))); });
        world.physics.addBody(body); pairs.push([thing, body]); return body;
      };
      Z.gone = (thing) => { scene.remove(thing); soft = soft.filter((s) => s.what !== thing); pairs = pairs.filter(([t, b]) => t !== thing || (world.physics.removeBody(b), false)); };
      Z.mat = (color, shine = 0) => once(mats, `${color}${shine}`, () => new THREE.MeshStandardMaterial({ color: D.colors[color] ?? color, roughness: 0.75 - shine * 0.6, metalness: shine * 0.5 }));
      Z.toy = (kind, color = "main", size = 1) => toy(kind, color, size);
      Z.sprite = (name, size = 1) => { const s = new THREE.Sprite(once(mats, `art-${name}`, () => { if (!art.has(name)) throw new Error(`Z.sprite: "${name}" is not in the art of the design`); const map = new THREE.CanvasTexture(art.get(name)); map.colorSpace = THREE.SRGBColorSpace; return new THREE.SpriteMaterial({ map, alphaTest: 0.05 }); })); s.userData.kind = name; s.scale.setScalar(size); return s; };
      Z.squash = (what, much = 0.25) => { const old = soft.find((s) => s.what === what), size = old?.size ?? what.scale.clone(); soft = soft.filter((s) => s !== old); soft.push({ what, size, much, t: 0 }); };
      /** Light and its shadow go along with whoever is followed. */
      Z.light = (x, y, z) => { sun.target.position.set(x, y, z); sun.position.set(x + 8, y + 16, z + 8); };
      Z.burst = (x, y, z, color = D.colors.accent, count = 14) => { const m = new THREE.InstancedMesh(once(geos, "zw-bit", () => new THREE.BoxGeometry(0.18, 0.18, 0.18)), once(mats, `bit-${color}`, () => new THREE.MeshBasicMaterial({ color })), clamp(count, 1, 60)); m.frustumCulled = false; scene.add(m); bits.push({ m, t: 0, v: Array.from({ length: m.count }, () => [(Math.random() - 0.5) * 9, Math.random() * 8 + 2, (Math.random() - 0.5) * 9]), at: [x, y, z] }); };
      let shook = 0; Z.shake = (strength = 1) => (shook = wishes.calm ? 0 : 0.22 * strength); world.shook = (dt = STEP) => (shook *= 0.86 ** (dt / STEP));
      const proj = new THREE.Vector3();
      Z.screen = (x, y, z) => { camera.updateWorldMatrix(true, false); proj.set(x, y, z).project(camera); return [(proj.x + 1) / 2 * W, (1 - proj.y) / 2 * H]; };
      Z.popup = (x, y, z, words) => say(words, 0.7);
      safely(() => def.create(world, Z));
    };
    const part = (name, make, color, shine, [x, y, z], [sx, sy, sz] = [1, 1, 1]) => { const m = new THREE.Mesh(once(geos, name, make), Z.mat(color, shine)); m.position.set(x, y, z); m.scale.set(sx, sy, sz); m.castShadow = m.receiveShadow = true; return m; };
    const box = [ "box", () => new THREE.RoundedBoxGeometry(1, 1, 1, 3, 0.12) ], ball = ["ball", () => new THREE.SphereGeometry(0.5, 24, 16)], rod = ["rod", () => new THREE.CylinderGeometry(0.5, 0.5, 1, 20)], cone = ["cone", () => new THREE.ConeGeometry(0.5, 1, 18)], gem = ["gem", () => new THREE.OctahedronGeometry(0.5)], ring = ["ring", () => new THREE.TorusGeometry(0.4, 0.12, 10, 28)], stone = ["stone", () => new THREE.IcosahedronGeometry(0.5, 0)];
    const WOOD = "#8a5a3c", DARKER = "#2b2f3a", GLASS = "#bfe6f5";
    /** Ready things, about one unit wide, standing on the ground: y 0 is their foot. */
    const TOYS = {
      box: (c) => [part(...box, c, 0, [0, 0.5, 0])], ball: (c) => [part(...ball, c, 0.2, [0, 0.5, 0])],
      crate: () => [part(...box, WOOD, 0, [0, 0.5, 0]), part(...box, "#a9744f", 0, [0, 0.5, 0], [1.04, 0.16, 1.04]), part(...box, "#a9744f", 0, [0, 0.5, 0], [0.16, 1.02, 1.04])],
      barrel: (c) => [part(...rod, c, 0.2, [0, 0.55, 0], [0.8, 1.1, 0.8]), part(...rod, DARKER, 0.4, [0, 0.3, 0], [0.84, 0.08, 0.84]), part(...rod, DARKER, 0.4, [0, 0.8, 0], [0.84, 0.08, 0.84])],
      tree: (c) => [part(...rod, WOOD, 0, [0, 0.4, 0], [0.22, 0.8, 0.22]), part(...ball, c, 0, [0, 1.2, 0], [1.1, 1, 1.1]), part(...ball, c, 0, [0.35, 1.55, 0.1], [0.7, 0.7, 0.7])],
      pine: (c) => [part(...rod, WOOD, 0, [0, 0.25, 0], [0.2, 0.5, 0.2]), part(...cone, c, 0, [0, 0.85, 0], [1.1, 0.9, 1.1]), part(...cone, c, 0, [0, 1.35, 0], [0.85, 0.8, 0.85]), part(...cone, c, 0, [0, 1.8, 0], [0.55, 0.7, 0.55])],
      rock: () => [part(...stone, "#8b90a0", 0, [0, 0.35, 0], [1, 0.75, 0.9]), part(...stone, "#767b8c", 0, [0.4, 0.2, 0.2], [0.5, 0.45, 0.5])],
      house: (c) => [part(...box, c, 0, [0, 0.6, 0], [1.4, 1.2, 1.2]), part(...cone, "#b4493c", 0, [0, 1.55, 0], [2.1, 0.8, 1.9]), part(...box, WOOD, 0, [0, 0.35, 0.6], [0.32, 0.7, 0.08]), part(...box, GLASS, 0.6, [0.42, 0.7, 0.6], [0.26, 0.26, 0.06])],
      tower: (c) => [part(...box, c, 0, [0, 1.6, 0], [1.2, 3.2, 1.2]), ...[0.8, 1.6, 2.4].map((y) => part(...box, GLASS, 0.6, [0, y, 0], [1.24, 0.34, 0.9]))],
      car: (c) => [part(...box, c, 0.4, [0, 0.42, 0], [0.9, 0.42, 1.8]), part(...box, GLASS, 0.7, [0, 0.76, 0.05], [0.72, 0.38, 0.9]), ...[[-0.45, 0.55], [0.45, 0.55], [-0.45, -0.55], [0.45, -0.55]].map(([x, z]) => { const w = part(...rod, DARKER, 0, [x, 0.22, z], [0.42, 0.18, 0.42]); w.rotation.z = Math.PI / 2; return w; })],
      coin: (c) => { const m = part(...rod, c, 0.8, [0, 0.5, 0], [0.8, 0.12, 0.8]), r = part(...ring, c, 0.8, [0, 0.5, 0], [0.85, 0.85, 0.7]); m.rotation.x = Math.PI / 2; return [m, r]; },
      gem: (c) => [part(...gem, c, 0.9, [0, 0.55, 0], [0.8, 1.05, 0.8])], ring: (c) => [part(...ring, c, 0.7, [0, 0.55, 0])],
      spike: (c) => [part(...cone, c, 0.5, [0, 0.5, 0], [0.7, 1, 0.7]), part(...rod, DARKER, 0.2, [0, 0.05, 0], [0.9, 0.1, 0.9])],
      person: (c) => [part(...ball, c, 0, [0, 0.55, 0], [0.62, 0.9, 0.5]), part(...ball, "#e9b48f", 0, [0, 1.2, 0], [0.5, 0.5, 0.5]), part(...ball, DARKER, 0, [0, 1.32, -0.04], [0.54, 0.36, 0.52]), ...[-1, 1].flatMap((s) => [part(...ball, c, 0, [s * 0.38, 0.62, 0], [0.2, 0.55, 0.22]), part(...ball, DARKER, 0, [s * 0.15, 0.14, 0.03], [0.22, 0.32, 0.3]), part(...ball, "#1b1d25", 0, [s * 0.1, 1.2, 0.235], [0.06, 0.08, 0.04])])],
      cloud: () => [part(...ball, "#ffffff", 0, [0, 0.4, 0], [1.2, 0.8, 0.8]), part(...ball, "#ffffff", 0, [0.6, 0.3, 0], [0.8, 0.55, 0.6]), part(...ball, "#ffffff", 0, [-0.6, 0.3, 0], [0.8, 0.55, 0.6])],
      flag: (c) => [part(...rod, "#d9dde6", 0.5, [0, 1, 0], [0.08, 2, 0.08]), part(...box, c, 0, [0.42, 1.7, 0], [0.8, 0.5, 0.05])],
    };
    function toy(kind, color, size) { const make = TOYS[kind]; if (!make) throw new Error(`Z.toy: there is no "${kind}", only ${Object.keys(TOYS).join(", ")}`); const g = new THREE.Group(); g.add(...make(color)); g.scale.setScalar(size); g.userData.round = kind === "ball"; g.userData.kind = kind; return g; }
    const at = new THREE.Matrix4();
    const loop = (now) => {
      requestAnimationFrame(loop);
      const raw = tick(now);
      if (stands) return;
      acc = Math.min(acc + raw, STEP * 4);
      try {
        while (acc + ROUNDING >= STEP && phase === "play") {
          acc = Math.max(0, acc - STEP);
          pose.clear(); world.scene.traverse(mark);
          // A camera that carries something stands in the scene already. Marked twice it would drift away.
          let top = world.camera; while (top.parent) top = top.parent;
          if (top !== world.scene) mark(world.camera);
          const go = advance(STEP);
          if (go && phase === "play" && world.physics) { world.physics.step(1 / 90, go, 6); for (let i = 0; i < pairs.length; i++) { const p = pairs[i]; p[0].position.copy(p[1].interpolatedPosition); p[0].quaternion.copy(p[1].interpolatedQuaternion); } }
          if (go && phase === "play") def.update?.(world, Z, go);
          for (let i = soft.length - 1; i >= 0; i--) {
            const s = soft[i]; s.t += STEP;
            if (s.t < 0.7) { const w = s.much * Math.exp(-7 * s.t) * Math.cos(24 * s.t); s.what.scale.set(s.size.x * (1 + w), s.size.y * (1 - w), s.size.z * (1 + w)); }
            else { s.what.scale.copy(s.size); soft.splice(i, 1); }
          }
          pose.finish();
        }
      } catch (error) { fault(error); }
      if (stands) return;
      for (let i = bits.length - 1; i >= 0; i--) { const b = bits[i]; b.t += raw; if (b.t < 0.7) { const s = Math.max(0.001, 1 - b.t / 0.7), t = b.t, tt = 9 * t * t; for (let j = 0; j < b.v.length; j++) { const v = b.v[j]; at.makeScale(s, s, s).setPosition(b.at[0] + v[0] * t, b.at[1] + v[1] * t - tt, b.at[2] + v[2] * t); b.m.setMatrixAt(j, at); } b.m.instanceMatrix.needsUpdate = true; } else { world.scene.remove(b.m); b.m.dispose(); bits.splice(i, 1); } }
      // A device that does not keep up draws coarser instead of slower.
      if (phase === "play" && raw > 0) {
        slowFor = raw > 0.021 ? slowFor + 1 : Math.max(0, slowFor - 2);
        if (slowFor > 45 && fine > 0.75) { fine -= 0.25; slowFor = 0; renderer.setSize(Math.round(W * fine), Math.round(H * fine), false); }
      }
      const mixed = phase === "play";
      if (mixed) pose.mix();
      const s = world.shook(raw), c = world.camera.position, x = c.x, y = c.y;
      if (s) { c.x += (Math.random() - 0.5) * s; c.y += (Math.random() - 0.5) * s; }
      try { renderer.render(world.scene, world.camera); }
      catch (error) { fault(error); }
      finally { c.x = x; c.y = y; if (mixed) pose.restore(); }
    };
    onResize = () => { const nk = wantK(); if (nk > fine) { fine = nk; slowFor = 0; renderer.setSize(Math.round(W * fine), Math.round(H * fine), false); } };
    made = { again: () => { pose.clear(); stands = false; build(); }, hold: (yes) => { stands = yes; if (!yes) pose.clear(); }, things: () => { let n = 0; world.scene.traverse(() => n++); return n; }, calls: () => renderer.info.render.calls,
      shot: (take) => { renderer.render(world.scene, world.camera); take(renderer.domElement); },
      at: (x, y) => { const ray = new THREE.Raycaster(); ray.setFromCamera(new THREE.Vector2((x / W) * 2 - 1, 1 - (y / H) * 2), world.camera); return ray.intersectObjects(world.scene.children, true).slice(0, 4).map(({ object }) => { for (let o = object; o; o = o.parent) if (o.userData.kind || o.name) return o.userData.kind || o.name; return object.geometry?.type.replace("Geometry", "").toLowerCase(); }).filter(Boolean); } };
    build(); size(); requestAnimationFrame(loop); window.__zw.ready = true; if (parent !== window) parent.postMessage({ zoawu: "ready" }, "*"); waits(() => (stands = true));
  }

  window.Zoawu = { game: (what) => safely(() => { if (typeof what?.create !== "function") throw new Error("Zoawu.game needs create"); def = what; void drawn.then(() => safely(() => (D.depth === "3d" ? deep : flat)(what))); }) };
  /** The back button of a phone. It says whether there was somewhere to go back to. */
  const back = () => {
    if (!$("panel").hidden) closePanel(); else if (phase === "play") pause(); else if (phase === "title") return false; else home();
    return true;
  };
  window.__zw = { ready: false, faults, back, begin, bot: (on) => (bot = on), seed: (n) => (seed = n), over: () => over(false), drawn: drawnNow, look: () => ({ phase, round, won: lastWon, ...state, things: made ? safely(() => made.things()) : 0, calls: made?.calls?.() ?? 0, W, H, K }), frames: takeFrames };
  front(); show(); size();
})();
