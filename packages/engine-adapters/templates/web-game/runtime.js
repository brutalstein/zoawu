/*
 * The side of a light game where its own script runs: a closed frame of its own, with the engine, the clock of a round and
 * everything that the script gets as Z. Nothing here is trusted. What happens outside, the shell decides: this frame hears
 * hands and orders through one port, and what it says there is a claim that the shell checks. See docs/arcade-isolation.md.
 */
addEventListener("message", function open(first) {
  "use strict";
  if (first.source !== parent || first.data?.do !== "open" || first.data.v !== 1 || !first.ports[0]) return;
  // The script comes with this message, so nothing of it could have stood here before to take the port.
  removeEventListener("message", open); first.stopImmediatePropagation();
  const { design: D, art: ART_OF, own, W, H, tall, code, font } = first.data, port = first.ports[0], post = port.postMessage.bind(port);
  let { calm } = first.data;
  const root = document.documentElement, stage = document.getElementById("stage");
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  // The frame is as large as the picture.
  const fit = () => Math.min((innerWidth || W) / W, (innerHeight || H) / H);
  const maxK = Math.min(3, Math.floor((4096 / Math.max(W, H)) * 4) / 4);
  const wantK = () => clamp(Math.ceil(fit() * (devicePixelRatio || 1) * 4) / 4, 1, maxK);
  const K = wantK();
  if (D.pixel) root.classList?.add("pixel");

  const STEP = 1 / 60, ROUNDING = 1e-9;
  let phase = "title", made, def, round = 0, playStage = 1, best = 0, lastFrame, acc = 0, frames = [], toldAt = 0, lastFault;
  const say = (kind, more) => post({ say: kind, round, ...more });
  const resetClock = () => { acc = 0; lastFrame = undefined; };
  const state = { score: 0, level: 0, lives: null };
  const fault = (error) => {
    const text = String(error?.stack || error?.message || error).slice(0, 1200);
    if (phase === "play" || text !== lastFault) say("fault", { text });
    lastFault = text;
    if (phase === "play") { phase = "paused"; letGo(); resetClock(); made?.hold(true); }
  };
  addEventListener("error", (e) => fault(e.error || e.message));
  addEventListener("unhandledrejection", (e) => fault(e.reason));
  const safely = (work) => { try { return work(); } catch (error) { fault(error); } };

  /* ---------- what the hands do, as the shell tells it ---------- */
  const keys = { left: false, right: false, up: false, down: false, action: false, other: false, run: false, low: false, use: false };
  const pointer = { x: W / 2, y: H / 2, down: false };
  let ears = [], from;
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
  const press = (x, y) => { from = { x, y, at: performance.now(), swiped: false }; pointer.x = x; pointer.y = y; pointer.down = true; call("press", x, y); };
  const move = (x, y) => {
    const dx = x - pointer.x, dy = y - pointer.y; pointer.x = x; pointer.y = y; call("move", x, y);
    if (!pointer.down || !from) return;
    call("drag", dx, dy, x, y);
    if (!from || phase !== "play") return;
    const sx = x - from.x, sy = y - from.y;
    if (!from.swiped && Math.hypot(sx, sy) > 46) { from.swiped = true; call("swipe", Math.abs(sx) > Math.abs(sy) ? (sx > 0 ? "right" : "left") : sy > 0 ? "down" : "up"); }
  };
  const release = (x, y, cancel = false) => { if (!pointer.down) return; pointer.x = x; pointer.y = y; pointer.down = false; call("release", x, y); if (!cancel && from && !from.swiped && Math.hypot(x - from.x, y - from.y) <= 46 && performance.now() - from.at < 600) call("tap", x, y); from = undefined; };
  const key = (name, down) => { if (keys[name] === down) return; keys[name] = down; call(down ? "key" : "keyup", name); };
  const letGo = () => { for (const name in keys) key(name, false); release(pointer.x, pointer.y, true); };

  /* The clock of a round. A blow can hold it for a moment, and it stands while the game does. */
  let clock = 0, flow = 1, flowFor = 0, still = 0, jobs = [], streak = 0, heat = 0, began;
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
  const pulse = () => { const beat = 60 / clamp(D.music?.bpm ?? 110, 60, 180), at = began ? (performance.timeOrigin + performance.now()) / 1000 - began : clock; return Math.exp(-5 * (((at / beat) % 1 + 1) % 1)); };
  const end = (won, stars) => {
    if (phase !== "play") return;
    letGo();
    if (phase !== "play") return;
    phase = "over"; resetClock(); if (D.scored) best = Math.max(best, state.score); say(won ? "win" : "lose", { stars });
  };
  const sound = (name, pitch = 1) => say("sound", { name, pitch });

  /* ---------- what the game gets ---------- */
  let seed = 1;
  const Z = {
    W, H, state, keys, pointer, colors: D.colors, font,
    color: (name) => parseInt((D.colors[name] ?? name).replace("#", ""), 16),
    on: (kind, hear) => void ears.push([kind, hear]),
    tell(news) {
      for (const name of ["score", "level", "lives"]) if (news[name] !== undefined && news[name] !== null) { if (!Number.isFinite(news[name])) throw new Error(`Z.tell: ${name} is not a number`); state[name] = Math.round(news[name]); }
      say("tell", state);
    },
    add: (points) => Z.tell({ score: state.score + points }),
    /** The level that is played, from 1, in a game with levels. */
    get stage() { return playStage; },
    win: (stars) => end(true, Number.isFinite(stars) ? stars : 3), lose: () => end(false), say: (text, seconds = 1.4) => say("line", { text: String(text).slice(0, 200), seconds }), sound,
    buzz: (ms = 20) => say("buzz", { ms }),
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
    streak(more = 1) { streak = more ? streak + more : 0; const worth = 1 + Math.min(9, Math.floor(streak / 5)); say("streak", { worth }); if (more) sound("coin", 2 ** (Math.min(streak - 1, 12) / 5)); return worth; },
    count: (stat, n = 1) => { if (!Number.isFinite(n)) throw new Error("Z.count: not a number"); say("count", { stat, n }); },
    /** Never more than three in a second: quicker light harms some eyes. */
    flash: (color = "#ffffff") => say("flash", { color }),
    save(key, value) { const text = JSON.stringify(value) ?? "null"; if (text.length > 100_000 || String(key).length > 100) throw new Error("Z.save: too much at once"); own[key] = text; say("save", { key: String(key), text }); }, load: (key) => (Object.hasOwn(own, key) ? JSON.parse(own[key]) : null),
    get best() { return best; }, get playing() { return phase === "play"; },
    /** Buttons for thumbs, on a device without keys. */
    pad: (names) => say("pad", { names: [...names] }),
  };
  const tick = (now) => {
    const ms = lastFrame === undefined ? 0 : now - lastFrame;
    lastFrame = now;
    if (phase === "play" && ms > 0 && frames.length < 1000) frames.push(ms);
    if (now - toldAt > 250) { toldAt = now; news(); }
    return clamp(ms, 0, 50) / 1000;
  };
  const news = () => { if (made) say("news", { frames, heat, things: safely(() => made.things()) ?? 0, calls: made.calls?.() ?? 0 }); frames = []; };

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
        Z.shake = (strength = 1) => calm || cam.shake(180, 0.006 * strength);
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
    const game2 = new Phaser.Game({ type: Phaser.AUTO, parent: stage, width: Math.round(W * drawK), height: Math.round(H * drawK), backgroundColor: D.colors.back, scene: Play, banner: false, autoFocus: false, audio: { noAudio: true }, input: { keyboard: false }, scale: { mode: Phaser.Scale.NONE }, render: { antialias: !D.pixel, pixelArt: Boolean(D.pixel), roundPixels: Boolean(D.pixel), powerPreference: "high-performance" }, physics: solid ? { default: "matter", matter: { gravity: { x: 0, y: (def.gravity ?? 1000) / 1000 }, enableSleeping: true, autoUpdate: false } } : { default: "arcade", arcade: { gravity: { x: 0, y: def.gravity ?? 0 }, fps: 120, customUpdate: true } }, callbacks: { postBoot: () => say("ready") } });
    const scene = () => game2.scene.getScene("play");
    addEventListener("resize", () => {
      const nk = wantK(); if (nk === drawK) return;
      drawK = nk; game2.scale.resize(Math.round(W * drawK), Math.round(H * drawK));
      const sc = scene(); if (sc?.cameras?.main) sc.cameras.main.setZoom(drawK);
    });
    made = { again: () => { pose.clear(); game2.scene.resume("play"); scene().scene.restart(); }, hold: (s) => { pose.clear(); if (s) game2.scene.pause("play"); else game2.scene.resume("play"); }, things: () => scene()?.children.length ?? 0,
      shot: (take) => game2.renderer.snapshot(take),
      at: (x, y) => { const s = scene(), cam = s.cameras.main; return [...s.children.list].reverse().filter((o) => { if (!o.visible || o.depth < -50 || !o.getBounds) return false; const b = o.getBounds(), f = o.scrollFactorX ?? 1; return b.contains(x + cam.scrollX * f, y + cam.scrollY * (o.scrollFactorY ?? 1)); }).map((o) => (o.text ? `the words "${o.text}"` : o.texture?.key)).filter((n) => n && !n.startsWith("__") && !n.startsWith("zw-")); } };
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
  const drawn = Promise.all(Object.entries(ART_OF).map(async ([name, svg]) => {
    const image = new Image(); image.src = `data:image/svg+xml,${encodeURIComponent(svg)}`; await image.decode();
    const c = document.createElement("canvas"), side = Math.ceil(ART * K * (D.depth === "3d" ? 2 : 1)); c.width = c.height = side; c.getContext("2d").drawImage(image, 0, 0, side, side); art.set(name, c);
  })).catch(fault);

  /* ---------- deep games: three.js ---------- */
  function deep(game) {
    def = game;
    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
    renderer.setPixelRatio(1); renderer.setSize(W * K, H * K, false); renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap; renderer.toneMapping = THREE.ACESFilmicToneMapping;
    stage.append(renderer.domElement);
    const engines = D.engines ?? [], jolt = engines.includes("jolt"), solid = D.physics === "solid" && !jolt, geos = new Map(), mats = new Map(), once = (map, key, make) => map.get(key) ?? (map.set(key, make()), map.get(key));
    let world, own, makes, stands = false, bits = [], pairs = [], soft = [], fine = K, slowFor = 0;
    const pose = motion(4);
    const mark = (o) => {
      pose.mark(o.position, xyz); pose.mark(o.scale, xyz);
      if (o.rotation) pose.mark(o.rotation, xyz, true);
    };
    const free = (scene) => scene.traverse((o) => { if (!o.geometry?.userData.stays) o.geometry?.dispose(); for (const m of [o.material].flat()) if (!m?.userData.stays) { m?.map?.dispose(); m?.dispose(); } if (o.isInstancedMesh) o.dispose(); });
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
      own?.end(); makes?.end(); makes = window.OWN_MODELS?.open({ THREE, camera });
      for (const what of ["model", "scatter", "surface", "block", "land"]) Z[what] = (...given) => { if (!makes) throw new Error(`Z.${what}: name what it shows in "models" or "assets" of the design`); return makes[what](...given); };
      const sunny = makes?.sky(world) ?? [8, 16, 8]; sun.position.set(...sunny);
      const at = round; own = window.ENGINES?.open({ THREE, scene, camera, renderer, gravity: def.gravity ?? 20, tell: (what) => (typeof what === "function" ? phase === "play" && round === at && safely(what) : fault(what)) });
      if (solid) { const p = (world.physics = new CANNON.World({ gravity: new CANNON.Vec3(0, -(def.gravity ?? 20), 0), allowSleep: true })); p.broadphase = new CANNON.SAPBroadphase(p); p.defaultContactMaterial.contactEquationStiffness = 1e8; }
      /** Gives a thing weight. What it is made of says its shape: a ball rolls, everything else is a box around it. */
      Z.solid = (thing, { weight = 1, still = false, bounce = 0.25, grip = 0.4, hit } = {}) => {
        if (!solid) throw new Error('Z.solid needs "physics": "solid" or the engine "jolt" in the design');
        const turned = thing.quaternion.clone(); thing.quaternion.identity(); thing.updateWorldMatrix(true, true); const box = new THREE.Box3().setFromObject(thing), size = box.getSize(new THREE.Vector3()), mid = box.getCenter(new THREE.Vector3()).sub(thing.position); thing.quaternion.copy(turned);
        const round = thing.geometry?.type === "SphereGeometry" || thing.userData.round, body = new CANNON.Body({ mass: still ? 0 : weight, material: new CANNON.Material({ friction: grip, restitution: bounce }), position: new CANNON.Vec3(...thing.position), quaternion: new CANNON.Quaternion(...turned) });
        body.addShape(round ? new CANNON.Sphere(size.x / 2) : new CANNON.Box(new CANNON.Vec3(size.x / 2, size.y / 2, size.z / 2)), new CANNON.Vec3(...mid)); body.allowSleep = true; body.thing = thing;
        if (hit) body.addEventListener("collide", (e) => { const at = round, other = e.body.thing, speed = Math.abs(e.contact.getImpactVelocityAlongNormal()); setTimeout(() => phase === "play" && round === at && safely(() => hit(other, speed))); });
        world.physics.addBody(body); pairs.push([thing, body]); return body;
      };
      Z.gone = (thing) => { scene.remove(thing); own?.gone(thing); soft = soft.filter((s) => s.what !== thing); pairs = pairs.filter(([t, b]) => t !== thing || (world.physics.removeBody(b), false)); };
      Z.mat = (color, shine = 0) => once(mats, `${color}${shine}`, () => new THREE.MeshStandardMaterial({ color: D.colors[color] ?? color, roughness: 0.75 - shine * 0.6, metalness: shine * 0.5 }));
      Z.toy = (kind, color = "main", size = 1) => toy(kind, color, size);
      Z.sprite = (name, size = 1) => { const s = new THREE.Sprite(once(mats, `art-${name}`, () => { if (!art.has(name)) throw new Error(`Z.sprite: "${name}" is not in the art of the design`); const map = new THREE.CanvasTexture(art.get(name)); map.colorSpace = THREE.SRGBColorSpace; return new THREE.SpriteMaterial({ map, alphaTest: 0.05 }); })); s.userData.kind = name; s.scale.setScalar(size); return s; };
      Z.squash = (what, much = 0.25) => { const old = soft.find((s) => s.what === what), size = old?.size ?? what.scale.clone(); soft = soft.filter((s) => s !== old); soft.push({ what, size, much, t: 0 }); };
      /** Light and its shadow go along with whoever is followed. */
      Z.light = (x, y, z) => { sun.target.position.set(x, y, z); sun.position.set(x + sunny[0], y + sunny[1], z + sunny[2]); };
      Z.burst = (x, y, z, color = D.colors.accent, count = 14) => { const m = new THREE.InstancedMesh(once(geos, "zw-bit", () => new THREE.BoxGeometry(0.18, 0.18, 0.18)), once(mats, `bit-${color}`, () => new THREE.MeshBasicMaterial({ color })), clamp(count, 1, 60)); m.frustumCulled = false; scene.add(m); bits.push({ m, t: 0, v: Array.from({ length: m.count }, () => [(Math.random() - 0.5) * 9, Math.random() * 8 + 2, (Math.random() - 0.5) * 9]), at: [x, y, z] }); };
      let shook = 0; Z.shake = (strength = 1) => (shook = calm ? 0 : 0.22 * strength); world.shook = (dt = STEP) => (shook *= 0.86 ** (dt / STEP));
      const proj = new THREE.Vector3();
      if (own) Object.assign(Z, own.Z);
      Z.screen = (x, y, z) => { camera.updateWorldMatrix(true, false); proj.set(x, y, z).project(camera); return [(proj.x + 1) / 2 * W, (1 - proj.y) / 2 * H]; };
      Z.popup = (x, y, z, words) => Z.say(words, 0.7);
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
          if (go && phase === "play") own?.step(go);
          if (go && phase === "play") def.update?.(world, Z, go);
          if (go && phase === "play") makes?.step(go);
          for (let i = soft.length - 1; i >= 0; i--) {
            const s = soft[i]; s.t += STEP;
            if (s.t < 0.7) { const w = s.much * Math.exp(-7 * s.t) * Math.cos(24 * s.t); s.what.scale.set(s.size.x * (1 + w), s.size.y * (1 - w), s.size.z * (1 + w)); }
            else { s.what.scale.copy(s.size); soft.splice(i, 1); }
          }
          pose.finish();
        }
        if (phase === "title" && raw > 0) { def.front?.(world, Z, raw); makes?.step(raw); }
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
      try { renderer.render(world.scene, world.camera); own?.draw(); }
      catch (error) { fault(error); }
      finally { c.x = x; c.y = y; if (mixed) pose.restore(); }
    };
    addEventListener("resize", () => { const nk = wantK(); if (nk > fine) { fine = nk; slowFor = 0; renderer.setSize(Math.round(W * fine), Math.round(H * fine), false); } });
    made = { again: () => { pose.clear(); stands = false; build(); }, hold: (yes) => { stands = yes; if (!yes) pose.clear(); }, things: () => { let n = 0; world.scene.traverse(() => n++); return n; }, calls: () => renderer.info.render.calls,
      shot: (take) => { renderer.render(world.scene, world.camera); own?.draw(); take(renderer.domElement); },
      at: (x, y) => { const ray = new THREE.Raycaster(); ray.setFromCamera(new THREE.Vector2((x / W) * 2 - 1, 1 - (y / H) * 2), world.camera); return ray.intersectObjects(world.scene.children, true).slice(0, 4).map(({ object }) => { for (let o = object; o; o = o.parent) if (o.userData.kind || o.name) return o.userData.kind || o.name; return object.geometry?.type.replace("Geometry", "").toLowerCase(); }).filter(Boolean); } };
    build(); requestAnimationFrame(loop); say("ready");
  }

  /* ---------- what the shell orders ---------- */
  const ORDERS = {
    begin(m) {
      round = m.round; playStage = m.stage; best = m.best;
      for (const name in keys) keys[name] = false;
      pointer.down = false; from = undefined; resetClock(); ears = []; jobs = []; clock = flowFor = still = heat = streak = 0; flow = 1; Object.assign(state, { score: 0, level: m.level, lives: null });
      phase = "play"; made?.again();
    },
    /** Back before the first screen, with the world as it stands at the beginning. */
    front() { letGo(); phase = "title"; resetClock(); ears = []; jobs = []; made?.again(); },
    hold() { if (phase === "play") { letGo(); phase = "paused"; } resetClock(); made?.hold(true); },
    go() { if (phase === "paused") { resetClock(); phase = "play"; made?.hold(false); } },
    press: (m) => phase === "play" && press(m.x, m.y),
    move: (m) => phase === "play" && move(m.x, m.y),
    look: (m) => call("look", m.x, m.y),
    release: (m) => release(m.x, m.y, m.cancel),
    key: (m) => key(m.name, m.down),
    seed(m) { seed = m.n; },
    calm(m) { calm = m.on; },
    beat(m) { began = m.at; },
    size: () => void dispatchEvent(new Event("resize")),
    alive: (m) => { news(); say("alive", { id: m.id, time: clock }); },
    /** What the player of the game may know: only what the script itself lays open, as plain text. */
    see(m) {
      let seen = null;
      // While its models still load there is no round to look at, and that is no fault of the script.
      if (made && typeof def?.observe === "function") seen = safely(() => { const all = JSON.stringify(def.observe(Z) ?? null); if (all.length > 20_000) throw new Error("observe(Z) lays open more than 20000 letters. A player needs what is near, not everything."); return all; }) ?? null;
      say("seen", { id: m.id, time: clock, seen });
    },
    mark({ x, y }) {
      made.shot((image) => {
        const c = document.createElement("canvas"), g = c.getContext("2d"), near = safely(() => made.at(x, y)) ?? [];
        c.width = 720; c.height = Math.round((720 * H) / W); g.drawImage(image, 0, 0, c.width, c.height);
        const [px, py] = [(x / W) * 720, (y / H) * c.height]; for (const [color, wide] of [["#000", 12], ["#ff2d6f", 7]]) { g.strokeStyle = color; g.lineWidth = wide; g.beginPath(); g.arc(px, py, 44, 0, 7); g.stroke(); }
        say("marked", { x: x / W, y: y / H, near: [...new Set(near)].slice(0, 3), picture: c.toDataURL("image/jpeg", 0.82) });
      });
    },
  };
  port.onmessage = ({ data }) => safely(() => ORDERS[data.do]?.(data));

  window.Zoawu = { game: (what) => safely(() => { if (typeof what?.create !== "function") throw new Error("Zoawu.game needs create"); def = what; void Promise.all([drawn, window.ENGINES?.ready, window.OWN_MODELS?.ready]).then(() => safely(() => (D.depth === "3d" ? deep : flat)(what)), fault); }) };
  document.body.append(Object.assign(document.createElement("script"), { textContent: `"use strict";(()=>{\n${code}\n})();` }));
  if (!def) fault("The game script did not start.");
});
