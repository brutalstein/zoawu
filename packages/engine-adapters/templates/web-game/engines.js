/*
 * The three engines that a deep game can ask for, in one world: Jolt moves what has weight, Recast finds the way over
 * whatever stands still in Jolt, and Effekseer draws light and smoke with the same camera. They are WebAssembly, and run
 * where the script of the game runs, in the closed frame. What a script gets is plain: things, numbers and lists, never a pointer.
 */
window.ENGINES = (() => {
  "use strict";
  const { jolt, recast, effekseer } = window.ENGINE_CODE ?? {};
  let J, R, efk;
  const bytes = (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0)).buffer;
  const ready = Promise.all([
    jolt?.().then((module) => { J = module; }),
    recast?.init().then(() => { R = recast; }),
    effekseer && new Promise((good, bad) => { efk = effekseer; efk.initRuntime("wasm", good, () => bad(new Error("Effekseer did not start"))); }),
  ]);

  /** The corners and triangles of a thing. Without `from` they stand where they are in the world, else as seen from that turn and place. */
  const meshOf = (THREE, things, from) => {
    const at = [], tri = [], p = new THREE.Vector3(), m = new THREE.Matrix4(), one = new THREE.Matrix4(), back = from && new THREE.Matrix4().compose(from.position, from.quaternion, new THREE.Vector3(1, 1, 1)).invert();
    for (const thing of things) {
      thing.updateWorldMatrix(true, true);
      thing.traverse((o) => {
        const pos = o.isMesh && !o.userData.air && o.geometry?.attributes.position; if (!pos) return;
        for (let n = 0; n < (o.isInstancedMesh ? o.count : 1); n++) {
          m.copy(o.matrixWorld); if (o.isInstancedMesh) { o.getMatrixAt(n, one); m.multiply(one); } if (back) m.premultiply(back);
          const first = at.length / 3, index = o.geometry.index, turned = m.determinant() < 0;
          for (let i = 0; i < pos.count; i++) { p.fromBufferAttribute(pos, i).applyMatrix4(m); at.push(p.x, p.y, p.z); }
          for (let i = 0, end = index ? index.count : pos.count; i + 2 < end; i += 3) { const [a, b, c] = [0, 1, 2].map((k) => first + (index ? index.getX(i + k) : i + k)); tri.push(a, ...(turned ? [c, b] : [b, c])); }
        }
      });
    }
    return { at, tri };
  };
  const spot = (p) => (Array.isArray(p) ? { x: p[0], y: p[1], z: p[2] } : { x: p.x, y: p.y, z: p.z });
  /** x, y and z that are asked for and set where they truly are. */
  const triple = (get, set) => ({
    get x() { return get().GetX(); }, get y() { return get().GetY(); }, get z() { return get().GetZ(); },
    set x(v) { set(v, this.y, this.z); }, set y(v) { set(this.x, v, this.z); }, set z(v) { set(this.x, this.y, v); },
    set(x, y, z) { set(x, y, z); return this; }, copy(v) { set(v.x, v.y, v.z); return this; },
  });

  /** Everything of one round. `hit` runs what the script wants to hear, when the step is over. */
  function open({ THREE, scene, camera, renderer, gravity, tell }) {
    const Z = {}, own = {}, bodies = new Map(), walkers = new Set(), movers = new Set(), effects = new Set(), told = [];
    let world, system, making, forces, stillLayer = 0, movingLayer = 1;
    const drop = [];

    if (J) {
      const settings = new J.JoltSettings(), pairs = new J.ObjectLayerPairFilterTable(2), layers = new J.BroadPhaseLayerInterfaceTable(2, 2);
      pairs.EnableCollision(0, 1); pairs.EnableCollision(1, 1);
      for (const n of [0, 1]) { const layer = new J.BroadPhaseLayer(n); layers.MapObjectToBroadPhaseLayer(n, layer); J.destroy(layer); }
      settings.mMaxWorkerThreads = 0; settings.mMaxBodies = 2048; settings.mMaxBodyPairs = 8192; settings.mMaxContactConstraints = 4096;
      settings.mObjectLayerPairFilter = pairs; settings.mBroadPhaseLayerInterface = layers; settings.mObjectVsBroadPhaseLayerFilter = new J.ObjectVsBroadPhaseLayerFilterTable(layers, 2, pairs, 2);
      world = new J.JoltInterface(settings); J.destroy(settings);
      system = world.GetPhysicsSystem(); making = system.GetBodyInterface();
      const v = new J.Vec3(0, 0, 0), r = new J.RVec3(0, 0, 0), q = new J.Quat(0, 0, 0, 1), pull = new J.Vec3(0, -gravity, 0);
      system.SetGravity(pull); drop.push(v, r, q, pull);
      const vec = (x, y, z) => (v.Set(x, y, z), v), place = (x, y, z) => (r.Set(x, y, z), r), turn = (t) => (q.Set(t.x, t.y, t.z, t.w), q);
      const byId = new Map(), idOf = (body) => body.GetID().GetIndexAndSequenceNumber();

      const heard = new J.ContactListenerJS();
      heard.OnContactValidate = () => J.ValidateResult_AcceptAllContactsForThisBodyPair;
      heard.OnContactAdded = (one, two, manifold) => {
        const [a, b] = [one, two].map((n) => byId.get(idOf(J.wrapPointer(n, J.Body)))); if (!a || !b || !(a.hit || b.hit)) return;
        const n = J.wrapPointer(manifold, J.ContactManifold).mWorldSpaceNormal, [u, w] = [a, b].map((s) => { const l = s.raw.GetMotionType() === J.EMotionType_Static ? null : s.raw.GetLinearVelocity(); return l ? l.GetX() * n.GetX() + l.GetY() * n.GetY() + l.GetZ() * n.GetZ() : 0; });
        told.push([a, b, Math.abs(u - w)]);
      };
      heard.OnContactPersisted = heard.OnContactRemoved = () => {};
      system.SetContactListener(heard); drop.push(heard);

      const made = (settings) => { const result = settings.Create(); if (result.HasError()) throw new Error(`Z.solid: ${result.GetError().c_str()}`); const shape = result.Get(); shape.AddRef(); J.destroy(result); J.destroy(settings); return shape; };
      const moved = (settings, x, y, z) => { const at = new J.Vec3(x, y, z), way = new J.Quat(0, 0, 0, 1), out = new J.RotatedTranslatedShapeSettings(at, way, settings); J.destroy(at); J.destroy(way); return out; };
      const shapeOf = (thing, kind, still) => {
        const { at, tri } = meshOf(THREE, [thing], thing), box = new THREE.Box3().setFromArray(at); if (box.isEmpty()) throw new Error("Z.solid: there is no mesh in this thing");
        const size = box.getSize(new THREE.Vector3()), mid = box.getCenter(new THREE.Vector3()), h = [size.x, size.y, size.z].map((s) => Math.max(0.005, s / 2));
        kind ??= thing.geometry?.type === "SphereGeometry" || thing.userData.round ? "ball" : thing.userData.model || thing.isInstancedMesh ? (still ? "mesh" : "hull") : "box";
        if (kind === "mesh" && !still) kind = "hull";
        if (kind === "ball") return made(moved(new J.SphereShapeSettings(Math.max(...h)), ...mid));
        if (kind === "capsule") { const wide = Math.max(h[0], h[2]); return made(moved(new J.CapsuleShapeSettings(Math.max(0.01, h[1] - wide), wide), ...mid)); }
        if (kind === "rod") return made(moved(new J.CylinderShapeSettings(h[1], Math.max(h[0], h[2]), Math.min(0.05, ...h) / 2), ...mid));
        if (kind === "hull") {
          const s = new J.ConvexHullShapeSettings(), step = 3 * Math.ceil(at.length / 3 / 1500); s.mMaxConvexRadius = Math.min(0.05, ...h) / 2;
          for (let i = 0; i < at.length; i += step) s.mPoints.push_back(vec(at[i], at[i + 1], at[i + 2]));
          return made(s);
        }
        if (kind === "mesh") {
          const list = new J.TriangleList(); list.resize(tri.length / 3);
          for (let i = 0; i < tri.length; i += 3) { const t = list.at(i / 3); for (let k = 0; k < 3; k++) { const c = t.get_mV(k), n = tri[i + k] * 3; c.x = at[n]; c.y = at[n + 1]; c.z = at[n + 2]; } }
          const none = new J.PhysicsMaterialList(), s = new J.MeshShapeSettings(list, none); J.destroy(list); J.destroy(none); return made(s);
        }
        if (kind !== "box") throw new Error(`Z.solid: there is no shape "${kind}", only box, ball, capsule, rod, hull and mesh`);
        const half = new J.Vec3(...h), s = new J.BoxShapeSettings(half, Math.min(0.05, ...h) / 2); J.destroy(half); return made(moved(s, ...mid));
      };
      const add = (thing, shape, { motion, weight = 1, bounce = 0.25, grip = 0.4, ghost = false, fast = false, hit }) => {
        const still = motion === "still", s = new J.BodyCreationSettings(shape, place(...thing.position), turn(thing.quaternion.clone().normalize()), J[{ still: "EMotionType_Static", led: "EMotionType_Kinematic", free: "EMotionType_Dynamic" }[motion]], still ? stillLayer : movingLayer);
        s.mFriction = grip; s.mRestitution = bounce; s.mIsSensor = ghost; if (fast) s.mMotionQuality = J.EMotionQuality_LinearCast;
        if (motion === "free") { s.mOverrideMassProperties = J.EOverrideMassProperties_CalculateInertia; s.mMassPropertiesOverride.mMass = weight; }
        const raw = making.CreateBody(s); J.destroy(s); shape.Release();
        if (!raw) throw new Error("Z.solid: there are more than 2048 bodies");
        const id = raw.GetID(), wake = () => making.ActivateBody(id);
        making.AddBody(id, still ? J.EActivation_DontActivate : J.EActivation_Activate);
        const one = { thing, raw, id, motion, hit, joints: new Set(), key: idOf(raw) };
        one.body = {
          thing,
          position: triple(() => raw.GetPosition(), (x, y, z) => making.SetPosition(id, place(x, y, z), J.EActivation_Activate)),
          velocity: triple(() => raw.GetLinearVelocity(), (x, y, z) => motion !== "still" && making.SetLinearVelocity(id, vec(x, y, z))),
          angularVelocity: triple(() => raw.GetAngularVelocity(), (x, y, z) => motion !== "still" && making.SetAngularVelocity(id, vec(x, y, z))),
          applyImpulse: (p) => { if (motion === "free") making.AddImpulse(id, vec(p.x, p.y, p.z)); },
          push: (x, y, z) => { if (motion === "free") making.AddImpulse(id, vec(x, y, z)); },
          turn: (x, y, z) => { const t = new THREE.Quaternion().setFromEuler(new THREE.Euler(x, y, z)); making.SetRotation(id, turn(t), J.EActivation_Activate); thing.quaternion.copy(t); },
          wake,
        };
        bodies.set(thing, one); byId.set(one.key, one); return one;
      };
      const need = (thing, what) => bodies.get(thing?.thing ?? thing) ?? (() => { throw new Error(`${what}: give the thing a body with Z.solid first`); })();

      Z.solid = (thing, { still = false, shape, ...rest } = {}) => { own.loose(thing); return add(thing, shapeOf(thing, shape, still), { ...rest, motion: still ? "still" : "free" }).body; };
      own.loose = (thing) => {
        const one = bodies.get(thing); if (!one) return;
        for (const joint of [...one.joints]) joint.end();
        bodies.delete(thing); byId.delete(one.key); making.RemoveBody(one.id); making.DestroyBody(one.id);
      };
      /** Two bodies that hold on to each other: "point" swings freely, "hinge" turns about an axis, "rope" only keeps them near. */
      Z.joint = (first, second, { kind = "point", at, axis = [0, 1, 0], length } = {}) => {
        const [a, b] = [first, second].map((t) => need(t, "Z.joint")), p = spot(at ?? b.thing.position);
        const s = new J[{ point: "PointConstraintSettings", hinge: "HingeConstraintSettings", rope: "DistanceConstraintSettings" }[kind] ?? (() => { throw new Error(`Z.joint: there is no "${kind}", only point, hinge and rope`); })()]();
        if (kind === "rope") { const [m, n] = [a, b].map((o) => o.thing.position); s.mPoint1 = place(...m); s.mPoint2 = place(...n); s.mMinDistance = 0; s.mMaxDistance = length ?? m.distanceTo(n); }
        else { s.mPoint1 = place(p.x, p.y, p.z); s.mPoint2 = place(p.x, p.y, p.z); }
        if (kind === "hinge") { const w = new THREE.Vector3(...axis).normalize(), side = new THREE.Vector3(...(Math.abs(w.y) < 0.9 ? [0, 1, 0] : [1, 0, 0])).cross(w).normalize(); s.mHingeAxis1 = s.mHingeAxis2 = vec(...w); s.mNormalAxis1 = s.mNormalAxis2 = vec(...side); }
        const raw = s.Create(a.raw, b.raw); J.destroy(s); system.AddConstraint(raw);
        const joint = { end: () => { if (!a.joints.delete(joint)) return; b.joints.delete(joint); system.RemoveConstraint(raw); } }; a.joints.add(joint); b.joints.add(joint); a.body.wake(); b.body.wake(); return joint;
      };
      /** The first body on a line, as {thing, at, far}, or null. */
      Z.ray = (from, way, far = 100) => {
        const p = spot(from), d = new THREE.Vector3(...Object.values(spot(way))).setLength(far), ray = new J.RRayCast(place(p.x, p.y, p.z), vec(...d)), how = new J.RayCastSettings(), near = new J.CastRayClosestHitCollisionCollector();
        system.GetNarrowPhaseQuery().CastRay(ray, how, near, broad, layer, anyBody, anyShape);
        const hit = near.HadHit() && { part: near.mHit.mFraction, thing: byId.get(near.mHit.mBodyID.GetIndexAndSequenceNumber())?.thing };
        for (const o of [ray, how, near]) J.destroy(o);
        return hit ? { thing: hit.thing, far: far * hit.part, at: [p.x + d.x * hit.part, p.y + d.y * hit.part, p.z + d.z * hit.part] } : null;
      };
      const broad = new J.DefaultBroadPhaseLayerFilter(world.GetObjectVsBroadPhaseLayerFilter(), movingLayer), layer = new J.DefaultObjectLayerFilter(world.GetObjectLayerPairFilter(), movingLayer), anyBody = new J.BodyFilter(), anyShape = new J.ShapeFilter();
      drop.push(broad, layer, anyBody, anyShape);

      /** Somebody who walks: up steps and slopes, along walls, pushed by what moves. Their foot is the place of the thing. */
      Z.walker = (thing, { height = 1.6, radius = 0.35, slope = 50, step = 0.35, strength = 100, hit } = {}) => {
        const wide = Math.min(radius, height / 2 - 0.01), shape = made(moved(new J.CapsuleShapeSettings(height / 2 - wide, wide), 0, height / 2, 0)), s = new J.CharacterVirtualSettings();
        s.mShape = shape; s.mMass = 70; s.mMaxStrength = strength; s.mMaxSlopeAngle = (slope * Math.PI) / 180;
        const flat = new J.Plane(vec(0, 1, 0), -wide); s.mSupportingVolume = flat; J.destroy(flat);
        const raw = new J.CharacterVirtual(s, place(...thing.position), turn({ x: 0, y: 0, z: 0, w: 1 }), system); J.destroy(s); shape.Release();
        const how = new J.ExtendedUpdateSettings(); how.mWalkStairsStepUp = vec(0, step, 0);
        const want = { x: 0, z: 0, jump: 0 }; let touched = new Set(), left = 0;
        const one = {
          thing, ground: false, velocity: triple(() => raw.GetLinearVelocity(), (x, y, z) => raw.SetLinearVelocity(vec(x, y, z))), position: triple(() => raw.GetPosition(), (x, y, z) => { raw.SetPosition(place(x, y, z)); thing.position.set(x, y, z); }),
          /** So fast along the ground, until it is told otherwise. */
          go: (x, z) => { want.x = x; want.z = z; },
          /** Leaves the ground, also a moment after it was lost. Answers whether it did. */
          jump: (speed = 8) => { if (left <= 0) return false; want.jump = speed; left = 0; return true; },
          end: () => { if (walkers.delete(one)) { J.destroy(raw); J.destroy(how); } },
          step(dt) {
            const now = raw.GetLinearVelocity(), up = now.GetY(), on = raw.GetGroundState() === J.EGroundState_OnGround, g = raw.GetGroundVelocity(), under = on && up - g.GetY() < 0.1, [gx, gy, gz] = [g.GetX(), g.GetY(), g.GetZ()];
            left = under ? 0.12 : left - dt; one.ground = under;
            const rise = want.jump || (under ? gy : up) - gravity * dt; want.jump = 0;
            raw.SetLinearVelocity(vec(want.x + (under ? gx : 0), rise, want.z + (under ? gz : 0)));
            raw.ExtendedUpdate(dt, pull, how, broad, layer, anyBody, anyShape, world.GetTempAllocator());
            const p = raw.GetPosition(); thing.position.set(p.GetX(), p.GetY(), p.GetZ());
            const list = raw.GetActiveContacts(), next = new Set();
            for (let i = 0; i < list.size(); i++) { const c = list.at(i), other = byId.get(c.mBodyB.GetIndexAndSequenceNumber()); if (!other || !(c.mHadCollision || c.mDistance < 0.02)) continue; next.add(other); if (!touched.has(other)) told.push([{ thing, hit }, other, Math.hypot(want.x, want.z)]); }
            touched = next;
          },
        };
        walkers.add(one); return one;
      };
      own.lead = (thing, more) => { own.loose(thing); const one = add(thing, shapeOf(thing, more.shape ?? "capsule", false), { ...more, motion: "led" }); return { to: (dt) => making.MoveKinematic(one.id, place(...thing.position), turn(thing.quaternion), dt), end: () => own.loose(thing) }; };
    }

    if (R) {
      let mesh, find, crowd, wide = 0.4;
      const shut = () => { for (const m of [...movers]) m.end(); crowd?.destroy(); find?.destroy(); mesh?.destroy(); mesh = find = crowd = undefined; };
      const has = (what) => { if (!mesh) throw new Error(`${what}: lay the ways with Z.ways first`); };
      /** Lays the ways over things that stand still: with Jolt over every still body, else over those that are named. Lay them anew when a wall has gone. */
      Z.ways = (things, { radius = 0.4, height = 1.6, step = 0.35, slope = 45, fine = 0.2 } = {}) => {
        const ground = things ? [things].flat() : [...bodies.values()].filter((b) => b.motion === "still").map((b) => b.thing); if (!ground.length) throw new Error("Z.ways: name the ground, or give it a still body first");
        const goals = [...movers].map((m) => [m, m.goal]), { at, tri } = meshOf(THREE, ground);
        const made = R.generateSoloNavMesh(at, tri, { cs: fine, ch: fine / 2, walkableRadius: Math.ceil(radius / fine), walkableHeight: Math.ceil((height * 2) / fine), walkableClimb: Math.floor((step * 2) / fine), walkableSlopeAngle: slope });
        if (!made.success) throw new Error(`Z.ways: ${made.error}`);
        crowd?.destroy(); find?.destroy(); mesh?.destroy();
        mesh = made.navMesh; find = new R.NavMeshQuery(mesh); wide = radius; crowd = new R.Crowd(mesh, { maxAgents: 128, maxAgentRadius: Math.max(radius, 1) });
        for (const [m, goal] of goals) m.enter(goal);
      };
      const reach = { halfExtents: { x: 2, y: 4, z: 2 } };
      /** The corners of the shortest way as [x, y, z], or an empty list when there is none. */
      Z.path = (from, to) => { has("Z.path"); const { success, path } = find.computePath(spot(from), spot(to), reach); return success ? path.map((p) => [p.x, p.y, p.z]) : []; };
      /** A place somewhere on the ways, or near one. */
      Z.somewhere = (near, far = 10) => { has("Z.somewhere"); const { success, randomPoint: p } = near ? find.findRandomPointAroundCircle(spot(near), far, reach) : find.findRandomPoint(); return success ? [p.x, p.y, p.z] : null; };
      /** Somebody who finds the way by themselves and makes room for the others. With Jolt they push, and are bumped into. */
      Z.mover = (thing, { speed = 3, quick = 12, radius = wide, height = 1.6, face = true, ...more } = {}) => {
        has("Z.mover");
        let agent; const body = own.lead?.(thing, more), look = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
        const one = {
          thing, goal: null, there: false,
          enter(goal) { const p = find.findClosestPoint(spot(thing.position), reach); agent = crowd.addAgent(p.success ? p.point : spot(thing.position), { radius, height, maxSpeed: speed, maxAcceleration: quick, collisionQueryRange: radius * 12, pathOptimizationRange: radius * 30, separationWeight: 1.5 }); if (goal) one.go(goal); },
          go(x, y, z) { const p = typeof x === "number" ? { x, y, z } : spot(x), near = find.findClosestPoint(p, reach); one.goal = p; one.there = false; return near.success && agent.requestMoveTarget(near.point); },
          stop() { one.goal = null; agent.resetMoveTarget(); },
          get speed() { return agent.maxSpeed; }, set speed(v) { agent.maxSpeed = v; },
          get velocity() { return agent.velocity(); },
          end() { if (!movers.delete(one)) return; crowd.removeAgent(agent); body?.end(); },
          step(dt) {
            const p = agent.position(), s = agent.velocity(); thing.position.set(p.x, p.y, p.z);
            if (face && Math.hypot(s.x, s.z) > 0.2) thing.quaternion.slerp(look.setFromAxisAngle(up, Math.atan2(s.x, s.z)), Math.min(1, dt * 10));
            if (one.goal) { const g = agent.target(); one.there = Math.hypot(g.x - p.x, g.z - p.z) < Math.max(0.3, radius); }
            body?.to(dt);
          },
        };
        one.enter(); movers.add(one); return one;
      };
      own.crowd = (dt) => { if (!crowd) return; crowd.update(dt); for (const m of [...movers]) m.step(dt); };
      drop.push(shut);
    }

    if (efk) {
      const sky = efk.shared ??= (() => {
        const { effects, files } = window.EFFECTS, context = efk.createContext(), kept = {};
        context.init(renderer.getContext(), { instanceMaxCount: 4000, squareMaxCount: 8000 });
        context.setResourceLoader((path, good, bad) => {
          // The laser wants a sound of its own. Sound belongs to the shell, so it gets a silent one. Nothing may be answered before the question is over.
          if (/\.wav$/i.test(path)) return void Promise.resolve().then(() => good(bytes("UklGRiYAAABXQVZFZm10IBAAAAABAAEARKwAAIhYAQACABAAZGF0YQIAAAAAAA==")));
          const file = files[path]; if (!file) return void Promise.resolve().then(() => bad?.("not there", path));
          if (!/\.png$/i.test(path)) return void Promise.resolve().then(() => good(bytes(file)));
          const image = new Image(); image.onload = () => good(image); image.src = `data:image/png;base64,${file}`;
        });
        for (const [name, one] of Object.entries(effects)) kept[name] = context.loadEffect(bytes(one.data), 1, () => {}, (why, path) => tell(new Error(`Effekseer: ${name} ${path} ${why}`)), (path) => `${one.in}/${path}`);
        return { context, kept };
      })();
      sky.context.stopAll();
      const tint = new THREE.Color(), view = new THREE.Matrix4();
      /** Plays a ready effect at a place, or along with a thing. */
      Z.effect = (name, x, y, z, { size = 1, color, speed = 1, turn, follow } = {}) => {
        const effect = sky.kept[name]; if (!effect) throw new Error(`Z.effect: there is no "${name}", only ${Object.keys(sky.kept).join(", ")}`);
        const run = effects.size < 60 && effect.isLoaded && sky.context.play(effect, x, y, z), one = { stop() { if (run) run.stop(); effects.delete(one); }, move(a, b, c) { if (run) run.setLocation(a, b, c); }, step() { if (!run.exists) effects.delete(one); else if (follow) run.setLocation(...follow.position); } };
        if (!run) return one;
        run.setScale(size, size, size); run.setSpeed(speed); if (turn) run.setRotation(...turn);
        if (color) { tint.set(color).convertLinearToSRGB(); run.setAllColor(tint.r * 255, tint.g * 255, tint.b * 255, 255); }
        effects.add(one); return one;
      };
      own.glow = () => {
        if (!effects.size) return;
        renderer.resetState(); renderer.setRenderTarget(null);
        sky.context.setProjectionMatrix(camera.projectionMatrix.elements); sky.context.setCameraMatrix(view.copy(camera.matrixWorld).invert().elements); sky.context.draw(); renderer.resetState();
      };
      drop.push(() => sky.context.stopAll());
    }

    return {
      Z,
      /** One step of the round, for everything that moves by itself. */
      step(dt) {
        own.crowd?.(dt);
        for (const w of [...walkers]) w.step(dt);
        if (world) {
          world.Step(dt, 2);
          for (const { thing, raw, motion } of bodies.values()) if (motion === "free" && raw.IsActive()) { const p = raw.GetPosition(), t = raw.GetRotation(); thing.position.set(p.GetX(), p.GetY(), p.GetZ()); thing.quaternion.set(t.GetX(), t.GetY(), t.GetZ(), t.GetW()); }
        }
        if (efk) { efk.shared.context.update(dt * 60); for (const e of [...effects]) e.step(); }
        // Only now, when nothing is in the middle of a step, may the script take things away.
        for (const [a, b, speed] of told.splice(0)) { if (a.hit) tell(() => a.hit(b.thing, speed)); if (b.hit) tell(() => b.hit(a.thing, speed)); }
      },
      draw: () => own.glow?.(),
      gone(thing) { for (const m of [...movers, ...walkers]) if (m.thing === thing) m.end(); own.loose?.(thing); },
      end() {
        for (const w of [...walkers]) w.end();
        for (const last of drop.filter((d) => typeof d === "function")) last();
        for (const thing of [...bodies.keys()]) own.loose(thing);
        for (const o of drop.filter((d) => typeof d !== "function")) if (J) J.destroy(o);
        if (world) J.destroy(world);
      },
    };
  }
  return { ready, open };
})();
