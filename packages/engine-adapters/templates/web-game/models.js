/*
 * What a deep game is built of: the models that the owner made in Create, and ready scans of true things, of ground and of
 * the sky. One with a skeleton moves by itself: how fast it goes is read from where the script puts it, so that whoever
 * walks, whether by hand, by Jolt or by Recast, truly walks. What it does beyond that, the script asks for: `model.play("attack")`.
 * What stands far away is drawn with fewer triangles, what stands there a hundred times is drawn at once, and what is out of
 * sight not at all: so a large place stays quick.
 */
window.OWN_MODELS = (() => {
  "use strict";
  const bytes = (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0)).buffer;
  const { models: MODELS, surfaces: SURFACES, sky: SKY } = window.GOODS;
  // A phone has a small picture and little room for pictures: there each is half as wide.
  const small = matchMedia("(pointer: coarse)").matches, pictures = new Map(), load = async (from) => {
    if (!from || pictures.has(from)) return;
    const image = new Image(); image.src = from; await image.decode();
    if (!small || image.width <= 512 || from === SKY?.picture) { pictures.set(from, image); return; }
    const half = Object.assign(document.createElement("canvas"), { width: image.width / 2, height: image.height / 2 }); half.getContext("2d").drawImage(image, 0, 0, half.width, half.height); pictures.set(from, half);
  };
  const ready = Promise.all([...Object.values(MODELS).flatMap(({ parts }) => parts.flatMap(({ picture, bumps, shine }) => [picture, bumps, shine])), ...Object.values(SURFACES).flatMap(({ picture, bumps, shine }) => [picture, bumps, shine]), SKY?.picture].map(load));
  // They stay from round to round: a graphics card takes its time to take them in.
  const kept = new Map(), clips = new Map(), stays = (what) => { what.userData.stays = true; return what; };

  function open({ THREE, camera }) {
    const alive = new Set(), tiers = new Set(), once = (key, make) => kept.get(key) ?? (kept.set(key, make()), kept.get(key));
    const texture = (from, color, flip) => once(`${from.length}${from.slice(-60)}${flip}`, () => {
      const map = new THREE.Texture(pictures.get(from)); map.flipY = flip; if (color) map.colorSpace = THREE.SRGBColorSpace; map.wrapS = map.wrapT = THREE.RepeatWrapping; map.anisotropy = 4; map.needsUpdate = true; return map;
    });
    const shapeOf = (part) => {
      const g = new THREE.BufferGeometry(), give = (as, list, wide, norm) => g.setAttribute(as, new THREE.BufferAttribute(list, wide, norm));
      give("position", new Float32Array(bytes(part.points)), 3); give("normal", new Int8Array(bytes(part.normals)), 3, true);
      if (part.spots) give("uv", new Float32Array(bytes(part.spots)), 2);
      if (part.tints) give("color", new Uint8Array(bytes(part.tints)), 3, true);
      if (part.joints) { give("skinIndex", new Uint8Array(bytes(part.joints)), 4); give("skinWeight", new Float32Array(bytes(part.weights)), 4); }
      g.setIndex(new THREE.BufferAttribute(new Uint32Array(bytes(part.index)), 1)); return stays(g);
    };
    /** For each part its shape near and far, and its material. */
    const made = (name) => once(name, () => MODELS[name].parts.map((part) => {
      const m = new THREE.MeshStandardMaterial({ map: part.picture ? texture(part.picture, true, false) : null, color: new THREE.Color(...part.color), metalness: part.metal, roughness: part.rough, vertexColors: Boolean(part.tints), side: part.both === false ? THREE.FrontSide : THREE.DoubleSide });
      if (part.bumps) m.normalMap = texture(part.bumps, false, false);
      if (part.shine) m.aoMap = m.roughnessMap = m.metalnessMap = texture(part.shine, false, false);
      if (part.holes) {
        m.alphaTest = 0.4; m.alphaToCoverage = true; m.customProgramCacheKey = () => "leaves";
        // A picture made smaller for the distance averages a leaf with the air around it: without this a crown goes bare when it is far.
        m.onBeforeCompile = (s) => { s.fragmentShader = s.fragmentShader.replace("#include <alphatest_fragment>", "vec2 dots = vMapUv * vec2(textureSize(map, 0)); diffuseColor.a *= 1.0 + 0.4 * max(0.0, 0.5 * log2(max(dot(dFdx(dots), dFdx(dots)), dot(dFdy(dots), dFdy(dots)))));\n#include <alphatest_fragment>")
          // A crown is lit as one round thing: the back of a leaf looks the same way as its front.
          .replace("#include <normal_fragment_begin>", THREE.ShaderChunk.normal_fragment_begin.replace("gl_FrontFacing ? 1.0 : - 1.0", "1.0")); };
      }
      return { near: shapeOf(part), far: part.far && shapeOf(part.far), m: stays(m), holes: part.holes };
    }));

    // Bones rest unturned, so a clip fits every copy of its model.
    const moves = (name) => clips.get(name) ?? (clips.set(name, new Map(MODELS[name].clips.map((c) => {
      const of = MODELS[name], many = of.bones.length, turns = new Int16Array(bytes(c.turns)), way = new Float32Array(bytes(c.moves)), times = Float32Array.from({ length: c.count }, (_, f) => f / c.rate);
      const tracks = of.bones.map((_, b) => new THREE.QuaternionKeyframeTrack(`b${b}.quaternion`, times, Float32Array.from({ length: c.count * 4 }, (_, i) => turns[((i >> 2) * many + b) * 4 + (i & 3)] / 32767)));
      return [c.name, { pace: c.pace, clip: new THREE.AnimationClip(c.name, times.at(-1), [...tracks, new THREE.VectorKeyframeTrack("b0.position", times, Float32Array.from(way, (v, i) => v + of.bones[0].at[i % 3]))]) }];
    }))), clips.get(name));

    /** What bodies and ways are made of: the simplest shape there is, and no leaves. `air` is passed through. */
    const dress = (mesh, { far, holes }, tier) => { mesh.castShadow = tier === 0; mesh.receiveShadow = true; mesh.userData.air = Boolean(holes || (far && tier === 0)); return mesh; };

    /** A model with its foot at the place of the group, `height` units high. */
    function model(name, height) {
      const of = MODELS[name]; if (!of) throw new Error(`Z.model: "${name}" is neither in the models nor in the things of the design`);
      const group = new THREE.Group(), body = new THREE.Group(), scale = height ? height / of.size[1] : 1;
      group.userData.kind = of.name; group.userData.model = true; group.add(body); body.scale.setScalar(scale);
      let bones = [];
      if (of.bones) {
        bones = of.bones.map(({ up, at }) => { const b = new THREE.Bone(), from = up < 0 ? [0, 0, 0] : of.bones[up].at; b.position.set(at[0] - from[0], at[1] - from[1], at[2] - from[2]); return b; });
        of.bones.forEach(({ up }, i) => { bones[i].name = `b${i}`; (up < 0 ? body : bones[up]).add(bones[i]); });
      }
      const hold = of.bones && new THREE.Skeleton(bones, of.bones.map(({ at }) => new THREE.Matrix4().makeTranslation(-at[0], -at[1], -at[2])));
      for (const part of made(name)) {
        const mesh = hold && part.near.attributes.skinIndex ? new THREE.SkinnedMesh(part.near, part.m) : new THREE.Mesh(part.near, part.m);
        if (mesh.isSkinnedMesh) { mesh.bind(hold, new THREE.Matrix4()); mesh.frustumCulled = false; }
        body.add(dress(mesh, part, 0));
        if (part.far) { const far = dress(new THREE.Mesh(part.far, part.m), part, 1); far.visible = false; body.add(far); tiers.add({ group, near: [mesh], far: [far], size: Math.max(...of.size) * scale }); }
      }
      if (hold && of.clips.length) {
        const mixer = new THREE.AnimationMixer(body), acts = new Map([...moves(name)].map(([as, { clip, pace }]) => { const act = mixer.clipAction(clip); act.setEffectiveWeight(0).play(); act.time = Math.random() * clip.duration; return [as, { act, pace }]; }));
        const one = { group, mixer, acts, scale, tall: of.size[1] * scale, was: undefined, speed: 0, rise: 0, doing: undefined };
        alive.add(one);
        group.moves = [...acts.keys()];
        /** Does it once, or with `hold` until the next one. `null` lets it go on by itself. */
        group.play = (as, { hold = false } = {}) => {
          if (as === null) { one.doing = undefined; return false; }
          const next = acts.get(as)?.act; if (!next) return false;
          next.reset().setLoop(hold && as !== "death" ? THREE.LoopRepeat : THREE.LoopOnce); next.clampWhenFinished = true; next.setEffectiveWeight(one.doing?.as === as ? 1 : 0).play();
          one.doing = { as, left: hold || as === "death" ? Infinity : next.getClip().duration };
          return true;
        };
      }
      return group;
    }

    /** Many of one kind at once: [x, y, z, turn, scale] each. They stand in fields of 16 units, and each field is drawn as its distance asks. */
    function scatter(name, spots, { height, until } = {}) {
      const of = MODELS[name]; if (!of) throw new Error(`Z.scatter: "${name}" is neither in the models nor in the things of the design`);
      if (of.bones) throw new Error(`Z.scatter: "${name}" moves by itself. Take Z.model for each`);
      const group = new THREE.Group(), base = height ? height / of.size[1] : 1, fields = new Map(), one = new THREE.Object3D();
      group.userData.kind = of.name; group.userData.model = true;
      for (const spot of spots) { const key = `${Math.floor(spot[0] / 16)} ${Math.floor(spot[2] / 16)}`; fields.set(key, [...(fields.get(key) ?? []), spot]); }
      for (const field of fields.values()) {
        const near = [], far = [];
        for (const part of made(name)) for (const [tier, shape] of [part.near, part.far].entries()) {
          if (!shape) continue;
          const mesh = dress(new THREE.InstancedMesh(shape, part.m, field.length), part, tier);
          field.forEach(([x, y, z, turn = 0, scale = 1], i) => { one.position.set(x, y, z); one.rotation.y = turn; one.scale.setScalar(base * scale); one.updateMatrix(); mesh.setMatrixAt(i, one.matrix); });
          mesh.computeBoundingSphere(); mesh.visible = !tier; group.add(mesh); (tier ? far : near).push(mesh);
          if (!part.far) far.push(mesh);
        }
        // Grass is not seen from as far as a tree.
        const size = Math.max(...of.size) * base; tiers.add({ group, near, far, size, middle: near[0].boundingSphere, until: until ?? 30 + size * 35 });
      }
      return group;
    }

    /** What a wall or a ground is made of. Its picture repeats as wide as it truly is, where the shape is measured in metres. */
    function surface(name, across = 1, up = across) {
      const of = SURFACES[name]; if (!of) throw new Error(`Z.surface: "${name}" is not in the surfaces of the design`);
      return once(`surface ${name} ${across} ${up}`, () => {
        const map = (from, color) => { const t = texture(from, color, true).clone(); t.repeat.set(across, up); t.needsUpdate = true; return t; }, shine = map(of.shine, false);
        const m = new THREE.MeshStandardMaterial({ map: map(of.picture, true), normalMap: map(of.bumps, false), aoMap: shine, roughnessMap: shine, metalnessMap: shine, metalness: 1, roughness: 1 }); m.normalScale.set(1, -1); return stays(m);
      });
    }
    const metres = (name) => 1 / SURFACES[name].tile;

    /** A block of wall, floor or step, standing on its foot, whose stones are as large as they truly are. */
    function block(name, w, h, d) {
      const m = surface(name, metres(name)), g = new THREE.BoxGeometry(w, h, d), uv = g.attributes.uv; g.translate(0, h / 2, 0);
      for (let i = 0; i < uv.count; i++) { const side = Math.floor(i / 4), [a, b] = side < 2 ? [d, h] : side < 4 ? [w, d] : [w, h]; uv.setXY(i, uv.getX(i) * a, uv.getY(i) * b); }
      const mesh = new THREE.Mesh(g, m); mesh.castShadow = mesh.receiveShadow = true; mesh.userData.kind = name; return mesh;
    }

    /** Ground with hills, in one surface or going over into a second one where `mix(x, z)` says 0 to 1. */
    function land(name, { size: [w, d] = [80, 80], height = () => 0, over, mix = () => 0 } = {}) {
      const nx = Math.min(200, Math.ceil(w)), nz = Math.min(200, Math.ceil(d)), g = new THREE.PlaneGeometry(w, d, nx, nz).rotateX(-Math.PI / 2), at = g.attributes.position, uv = g.attributes.uv, mixed = new Float32Array(at.count);
      for (let i = 0; i < at.count; i++) { const x = at.getX(i), z = at.getZ(i); at.setY(i, height(x, z)); uv.setXY(i, x, -z); mixed[i] = Math.min(1, Math.max(0, over ? mix(x, z) : 0)); }
      g.computeVertexNormals(); g.setAttribute("mixed", new THREE.BufferAttribute(mixed, 1));
      const base = surface(name, metres(name)), other = over && surface(over, metres(over)), m = once(`land ${name} ${over}`, () => {
        const m = base.clone(); m.customProgramCacheKey = () => `land ${Boolean(over)}`;
        m.onBeforeCompile = (s) => {
          s.uniforms.wide = { value: base.map.repeat.x };
          if (other) Object.assign(s.uniforms, { overMap: { value: other.map }, overBumps: { value: other.normalMap }, overShine: { value: other.roughnessMap }, overBy: { value: other.map.repeat.x / base.map.repeat.x } });
          s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nattribute float mixed; varying float vMixed;").replace("#include <begin_vertex>", "#include <begin_vertex>\nvMixed = mixed;");
          // Seen from above, a picture that repeats shows its pattern. Its own large shape, laid over it once more, hides that.
          s.fragmentShader = s.fragmentShader.replace("#include <common>", `#include <common>\nvarying float vMixed; uniform float wide; ${other ? "uniform sampler2D overMap, overBumps, overShine; uniform float overBy;" : ""}`)
            .replace("#include <map_fragment>", `#include <map_fragment>
              float broad = texture2D(map, vMapUv * 0.137).g / max(0.02, textureLod(map, vMapUv, 12.0).g); diffuseColor.rgb *= clamp(broad, 0.6, 1.5);
              ${other ? "vec3 second = texture2D(overMap, vMapUv * overBy).rgb; float part = smoothstep(0.35, 0.65, vMixed + (second.g / max(0.02, textureLod(overMap, vMapUv, 12.0).g) - 1.0) * 0.25 * step(0.01, vMixed) * step(vMixed, 0.99)); diffuseColor.rgb = mix(diffuseColor.rgb, second, part);" : ""}`)
            .replace("#include <roughnessmap_fragment>", other ? THREE.ShaderChunk.roughnessmap_fragment.replace("texture2D( roughnessMap, vRoughnessMapUv )", "mix(texture2D(roughnessMap, vRoughnessMapUv), texture2D(overShine, vRoughnessMapUv * overBy), part)") : "#include <roughnessmap_fragment>")
            .replace("#include <normal_fragment_maps>", other ? THREE.ShaderChunk.normal_fragment_maps.replaceAll("texture2D( normalMap, vNormalMapUv )", "mix(texture2D(normalMap, vNormalMapUv), texture2D(overBumps, vNormalMapUv * overBy), part)") : "#include <normal_fragment_maps>");
        };
        return stays(m);
      });
      const mesh = new THREE.Mesh(g, m); mesh.receiveShadow = true; mesh.userData.kind = "ground"; mesh.userData.model = true; return mesh;
    }

    /** The sky around, the light that it gives, and the sun in it. */
    function sky({ scene, sun, sky: soft, renderer }) {
      if (!SKY) return undefined;
      const back = once("sky", () => { const t = new THREE.Texture(pictures.get(SKY.picture)); t.colorSpace = THREE.SRGBColorSpace; t.mapping = THREE.EquirectangularReflectionMapping; t.needsUpdate = true; return t; });
      const light = once("light", () => {
        const from = new Uint8Array(bytes(SKY.light)), to = new Uint16Array(from.length), half = THREE.DataUtils.toHalfFloat, one = half(1);
        for (let i = 0; i < from.length; i += 4) { const by = 2 ** (from[i + 3] - 136); for (let k = 0; k < 3; k++) to[i + k] = half(Math.min(60000, from[i + k] * by)); to[i + 3] = one; }
        const flat = new THREE.DataTexture(to, SKY.wide, SKY.wide / 2, THREE.RGBAFormat, THREE.HalfFloatType); flat.mapping = THREE.EquirectangularReflectionMapping; flat.minFilter = flat.magFilter = THREE.LinearFilter; flat.needsUpdate = true;
        const maker = new THREE.PMREMGenerator(renderer), { texture } = maker.fromEquirectangular(flat); maker.dispose(); flat.dispose(); return texture;
      });
      scene.background = back; scene.environment = light; scene.environmentIntensity = 1; soft.intensity = 0; scene.fog = new THREE.Fog(SKY.haze, 60, 260);
      const [x, y, z] = SKY.sun.at, up = Math.max(0.18, y), long = Math.hypot(x, up, z); sun.color.setRGB(...SKY.sun.color); sun.intensity = Math.min(12, Math.max(0.15, SKY.sun.strength));
      sun.shadow.mapSize.set(2048, 2048); Object.assign(sun.shadow.camera, { left: -28, right: 28, top: 28, bottom: -28, far: 120 });
      return [x, up, z].map((v) => (v / long) * 50);
    }

    const at = new THREE.Vector3(), eye = new THREE.Vector3();
    function step(dt) {
      camera.getWorldPosition(eye);
      for (const one of tiers) {
        const { group, near, far, size, middle, until = Infinity } = one;
        if (middle) at.copy(middle.center).applyMatrix4(group.matrixWorld); else group.getWorldPosition(at);
        const away = Math.max(0, at.distanceTo(eye) - (middle ? middle.radius : size)), close = away < (5 + size * 2.5) * (small ? 0.6 : 1);
        for (const mesh of near) mesh.visible = close; for (const mesh of far) mesh.visible = (!close || near.includes(mesh)) && away < until;
      }
      for (const one of alive) {
        const { group, acts, scale, tall, mixer } = one;
        let top = group; while (top.parent) top = top.parent;
        if (!top.isScene) { one.was = undefined; continue; }
        group.getWorldPosition(at); one.was ??= at.clone();
        const flat = Math.hypot(at.x - one.was.x, at.z - one.was.z) / dt, high = (at.y - one.was.y) / dt, ease = Math.min(1, dt * 10);
        one.was.copy(at);
        // Further than anybody runs in one step: it was put there.
        if (flat < 60) one.speed += (flat - one.speed) * ease;
        one.rise += (Math.max(-30, Math.min(30, high)) - one.rise) * ease;
        if (one.doing && (one.doing.left -= dt) <= 0.15) one.doing = undefined;
        const walk = acts.get("walk"), run = acts.get("run"), stride = Math.max(0.05, (walk?.pace ?? tall) * scale), fast = Math.max(stride * 1.5, (run?.pace ?? 0) * scale);
        // Somebody who goes up a slope is not in the air: that takes more than going.
        const air = Math.abs(one.rise) > Math.max(tall * 0.8, one.speed * 1.2);
        const as = one.doing?.as ?? (air ? (acts.has("fly") ? "fly" : acts.has("fall") ? "fall" : one.speed > stride * 0.15 ? "walk" : "idle") : one.speed < stride * 0.15 ? "idle" : run && one.speed > (stride + fast) / 2 ? "run" : "walk");
        for (const [name, { act }] of acts) {
          const want = name === as ? 1 : 0, now = act.getEffectiveWeight(), next = want > now ? Math.min(1, now + dt * 7) : Math.max(0, now - dt * 7);
          if (next !== now) act.setEffectiveWeight(next);
          if (name === "walk") act.timeScale = Math.min(2.5, Math.max(0.4, one.speed / stride)); else if (name === "run") act.timeScale = Math.min(1.8, Math.max(0.5, one.speed / fast));
        }
        mixer.update(dt);
      }
    }
    return { model, scatter, surface, block, land, sky, step, end() { alive.clear(); tiers.clear(); } };
  }
  return { ready, open };
})();
