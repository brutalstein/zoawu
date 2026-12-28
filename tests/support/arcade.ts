import type { ArcadeDesign } from "@zoawu/contracts";
import type { ArcadeProof } from "../../services/local-daemon/src/arcade/tester.js";

export const design = (more: Partial<ArcadeDesign> = {}): ArcadeDesign => ({
  id: "sky-hop", title: "Sky Hop", tagline: "Up, and never down", kind: "one-tap climber", language: "en", depth: "2d", shape: "portrait",
  controls: "Tap or press Space to jump.", scored: true, pixel: false,
  colors: { back: "#1b2a49", ink: "#ffffff", accent: "#ffc145", onAccent: "#1b2a49", main: "#5bc0eb", second: "#9bc53d", good: "#9bc53d", bad: "#e55934" },
  physics: "simple", art: [], goals: [],
  music: { mood: "happy", bpm: 118, key: 0 },
  words: { play: "Play", again: "Again", go: "Go on", paused: "Paused", won: "You did it", lost: "Oh no", best: "Best", record: "New best", level: "Level", sound: "Sound", levels: "Levels", next: "Next level", restart: "Start over", home: "Menu", back: "Back", settings: "Settings", music: "Music", effects: "Sounds", vibration: "Vibration", calm: "Less shaking", full: "Full screen", look: "Mouse speed", quit: "Quit", press: "Press any key" },
  ...more,
});

/** What a trial says of a game that holds. */
export const PROOF: ArcadeProof = {
  browser: "1.0", runs: true, playedItself: true, hands: 9, devices: {}, idle: { clock: 12, score: 0, played: 3, won: false },
  levels: { of: 0, tried: [], won: [] }, goals: [], playedByPerson: false,
};

/** Through gaps in walls that come nearer, by a tap. */
export const FLAT = `
let bird, walls, next;
Zoawu.game({
  gravity: 1500,
  create(scene, Z) {
    walls = []; next = 0.4;
    Z.picture("bird", 64, 64, (c) => { c.fillStyle = Z.colors.accent; c.beginPath(); c.arc(32, 32, 30, 0, 7); c.fill(); c.fillStyle = "#123"; c.beginPath(); c.arc(42, 24, 6, 0, 7); c.fill(); });
    Z.picture("wall", 110, 900, (c, w, h) => { c.fillStyle = Z.colors.second; c.beginPath(); c.roundRect(0, 0, w, h, 24); c.fill(); });
    bird = Z.body(200, Z.H / 2, "bird");
    const flap = () => { bird.setVelocityY(-560); Z.sound("jump"); };
    Z.on("press", flap); Z.on("key", (k) => k === "action" && flap());
  },
  update(scene, Z, dt) {
    if ((next -= dt) < 0) { next = 1.7; const gap = Z.between(400, Z.H - 400); walls.push({ gap, x: Z.W + 80, done: false, a: Z.image(0, gap - 190 - 450, "wall"), b: Z.image(0, gap + 190 + 450, "wall") }); }
    for (const w of walls) {
      w.x -= 260 * dt; w.a.x = w.b.x = w.x;
      if (!w.done && w.x < bird.x) { w.done = true; Z.add(1); Z.sound("coin"); Z.burst(bird.x, bird.y); Z.popup(bird.x, bird.y - 60, "+1"); }
      if (Math.abs(w.x - bird.x) < 82 && Math.abs(bird.y - w.gap) > 164) { Z.sound("hit"); Z.shake(); return Z.lose(); }
    }
    walls = walls.filter((w) => w.x > -100 || (w.a.destroy(), w.b.destroy(), false));
    if (bird.y > Z.H || bird.y < 0) Z.lose();
  },
  observe() { return { x: bird.x, y: bird.y, vy: bird.body.velocity.y, walls: walls.map((w) => ({ x: w.x, gap: w.gap })) }; },
  bot({ H, seen }) { const w = seen.walls.find((w) => w.x > seen.x - 90); return seen.y > (w ? w.gap : H / 2) + 50 && seen.vy > -100 ? { tap: [300, 600] } : {}; },
});`;

/** Three lanes, coins and blocks. */
export const DEEP = `
let me, lane, things, next;
Zoawu.game({
  create(world, Z) {
    const { THREE, scene, camera } = world; lane = 0; next = 0; things = [];
    camera.position.set(0, 6, 9); camera.lookAt(0, 0, -6);
    const road = new THREE.Mesh(new THREE.BoxGeometry(9, 0.4, 120), new THREE.MeshStandardMaterial({ color: Z.colors.main })); road.position.set(0, -0.7, -40); road.receiveShadow = true; scene.add(road);
    me = new THREE.Mesh(new THREE.SphereGeometry(0.5, 24, 16), new THREE.MeshStandardMaterial({ color: Z.colors.accent })); me.castShadow = true; scene.add(me);
    const go = (d) => { if (d === "left") lane = Math.max(-1, lane - 1); if (d === "right") lane = Math.min(1, lane + 1); Z.sound("whoosh"); };
    Z.on("swipe", go); Z.on("key", go);
  },
  update(world, Z, dt) {
    const { THREE, scene } = world; me.position.x += (lane * 2.6 - me.position.x) * Math.min(1, dt * 14); me.rotation.x -= dt * 9;
    if ((next -= dt) < 0) { next = 0.7; const bad = Z.random() < 0.5, at = Math.floor(Z.random() * 3) - 1; const m = new THREE.Mesh(bad ? new THREE.BoxGeometry(1.8, 1.4, 1) : new THREE.TorusGeometry(0.4, 0.14, 8, 20), new THREE.MeshStandardMaterial({ color: bad ? Z.colors.bad : Z.colors.second })); m.position.set(at * 2.6, 0.1, -50); m.castShadow = true; scene.add(m); things.push({ m, bad, at }); }
    things = things.filter((t) => { t.m.position.z += 17 * dt; const near = Math.abs(t.m.position.z) < 0.7 && Math.abs(t.m.position.x - me.position.x) < 1.2; if (near && t.bad) { Z.shake(); Z.lose(); } if (near && !t.bad) { Z.add(1); Z.sound("coin"); Z.burst(me.position.x, 0.4, 0); } if (t.m.position.z > 8 || (near && !t.bad)) { scene.remove(t.m); t.m.geometry.dispose(); t.m.material.dispose(); return false; } return true; });
  },
  observe() { return { lane, things: things.map((t) => ({ z: t.m.position.z, at: t.at, bad: t.bad })) }; },
  bot({ seen: { lane, things } }) { const t = things.find((t) => t.z < 0 && t.z > -14); if (!t) return {}; const want = t.bad ? (t.at === lane ? (lane === 1 ? 0 : lane + 1) : lane) : t.at; return want === lane ? {} : { swipe: want > lane ? "right" : "left" }; },
});`;

/** Balls thrown at a wall of crates. */
export const TUMBLE = `
Zoawu.game({ gravity: 22,
  create({ scene, camera }, Z) {
    camera.position.set(0, 9, 13); camera.lookAt(0, 0, -1);
    const ground = Z.toy("box", "main"); ground.scale.set(16, 1, 24); ground.position.y = -1; scene.add(ground); Z.solid(ground, { still: true });
    ["tree", "pine", "rock", "house", "tower", "car", "coin", "gem", "ring", "spike", "person", "cloud", "flag", "barrel"].forEach((kind, i) => { const t = Z.toy(kind, "accent"); t.position.set(-6 + (i % 7) * 2, 0, -4 - Math.floor(i / 7) * 3); scene.add(t); });
    const fox = Z.sprite("fox", 1.6); fox.position.set(5, 0.8, 2); scene.add(fox);
    const crates = [0, 1, 2, 3].flatMap((y) => [0, 1, 2].map((x) => { const c = Z.toy("crate"); c.position.set(-1.1 + x * 1.1, y * 1.05, 0); scene.add(c); Z.solid(c, { weight: 0.4 }); return c; }));
    const balls = [];
    const go = () => { const b = Z.toy("ball", "accent"); b.position.set(0, 1, 7); scene.add(b); Z.solid(b, { weight: 3, hit: (other, speed) => { if (crates.includes(other) && speed > 3) { Z.add(Z.streak()); Z.freeze(20); Z.squash(b); } } }).velocity.set(0, 4, -18); balls.push(b); if (balls.length > 6) Z.gone(balls.shift()); };
    let last = -1; const now = () => { if (Z.time - last > 0.5) { last = Z.time; go(); } };
    Z.on("tap", now); Z.on("key", (k) => k === "action" && now());
  },
  update() {},
  observe() { return {}; },
  bot() { return { tap: [300, 500] }; },
});`;

/** All three engines in one world: a walker, crates, a wall to walk around, somebody who follows, and an effect on every bump. */
export const ENGINES = `
let hero, chaser, crate, ball, bumps, seen, door;
Zoawu.game({
  gravity: 20,
  create(world, Z) {
    const { THREE, scene, camera } = world; bumps = []; seen = {};
    camera.position.set(0, 13, 13); camera.lookAt(0, 0, 0);
    const slab = (w, h, d, x, y, z, color) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), Z.mat(color)); m.position.set(x, y, z); m.receiveShadow = m.castShadow = true; scene.add(m); Z.solid(m, { still: true }); return m; };
    slab(20, 1, 20, 0, -0.5, 0, "second"); slab(10, 2, 0.6, 0, 1, 0, "main"); slab(3, 0.3, 3, 6, 0.15, 4, "accent");
    const arch = new THREE.Mesh(new THREE.TorusGeometry(1.5, 0.3, 8, 24), Z.mat("bad")); arch.position.set(-7, 1.2, -5); scene.add(arch); Z.solid(arch, { still: true, shape: "mesh" });
    const person = (x, z, color) => { const p = Z.toy("person", color); p.position.set(x, 0, z); scene.add(p); return p; };
    hero = Z.walker(person(0, 5, "accent"), { hit: (other) => bumps.push(other.userData.kind || "ground") });
    crate = Z.toy("crate"); crate.position.set(3, 0.01, 5); scene.add(crate); Z.solid(crate, { weight: 20, hit: (o, speed) => { seen.landed = speed; } });
    ball = Z.toy("ball", "bad"); ball.position.set(-3, 6, 4); scene.add(ball); Z.solid(ball, { weight: 2, bounce: 0.6, hit: () => { Z.effect("shockwave", ...ball.position, { size: 0.5, color: Z.colors.bad }); } });
    const post = Z.toy("box"), swing = Z.toy("gem"); post.position.set(-6, 4, 3); swing.position.set(-4, 4, 3); scene.add(post, swing); Z.solid(post, { still: true }); Z.solid(swing); Z.joint(post, swing, { kind: "point", at: [-6, 4.5, 3] }); seen.swing = swing;
    Z.ways();
    seen.path = Z.path([0, 0, -5], [0, 0, 5]); seen.ray = Z.ray([0, 5, 0], [0, -1, 0]); seen.place = Z.somewhere();
    chaser = Z.mover(person(0, -5, "bad"), { speed: 5, hit: (other) => bumps.push("chaser:" + (other.userData.kind || "ground")) });
    Z.effect("fire", 0, 1, 3, { size: 0.8 }); Z.effect("laser", 5, 1, -4, { size: 0.5 });
    Z.on("key", (k) => { if (k === "action") seen.jumped = hero.jump(8); });
  },
  update(world, Z) {
    hero.go(Z.keys.right ? 4 : Z.keys.left ? -4 : 0, 0); chaser.go(...hero.thing.position);
    if (Z.time > 1 && !seen.fire) { seen.fire = true; Z.effect("bolt", 0, 1, 5, { size: 0.4, follow: hero.thing }); }
    seen.top = Math.max(seen.top || 0, hero.position.y);
  },
  observe() { const p = (t) => [t.position.x, t.position.y, t.position.z]; return { hero: p(hero.thing), ground: hero.ground, chaser: p(chaser.thing), there: chaser.there, crate: p(crate), ball: p(ball), swing: p(seen.swing), bumps, top: seen.top, jumped: seen.jumped, landed: seen.landed, path: seen.path, place: seen.place, ray: seen.ray && { at: seen.ray.at, far: seen.ray.far, thing: !!seen.ray.thing } }; },
  bot() { return {}; },
});`;
