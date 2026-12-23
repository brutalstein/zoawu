import type { ForgeKit, GamePlan } from "@zoawu/contracts";
import type { CameraPose, Level } from "@zoawu/core/studio";
import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";

const HEIGHT = 3.4;
const loader = new GLTFLoader();
const models = new Map<string, Promise<THREE.Group>>();
/** Every kit is loaded once and shared by all rooms. */
const modelOf = (kit: string) => {
  let model = models.get(kit);
  if (!model) {
    model = loader.loadAsync(`/kits/${kit}.glb`).then(({ scene }) => scene);
    model.catch(() => models.delete(kit));
    models.set(kit, model);
  }
  return model;
};

/** The room of a plan from the standard models, in the plan's light. Unity's x points the other way. */
async function buildRoom(plan: GamePlan, level: Level, kits: ForgeKit[]): Promise<THREE.Group> {
  const room = new THREE.Group();
  const { width: w, depth: d } = level;
  const forges = new Map([plan.door, plan.wall, plan.lamp, ...plan.objectives, ...plan.props].map((p) => [p.asset_id, p.forge]));
  const put = async (assetId: string, x: number, y: number, z: number, yaw: number, stretch = 1) => {
    const forge = forges.get(assetId)!;
    const standard = kits.find((k) => k.id === forge.kit)?.size_m ?? [1, 1, 1];
    const size = forge.size_m ?? standard;
    const model = (await modelOf(forge.kit)).clone();
    model.position.set(-x, y, z);
    model.rotation.y = THREE.MathUtils.degToRad(-yaw);
    model.scale.set((size[0] / standard[0]) * stretch, size[2] / standard[2], size[1] / standard[1]);
    room.add(model);
  };
  const slab = (sx: number, sy: number, sz: number, y: number, z: number, color: string) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz), new THREE.MeshStandardMaterial({ color, roughness: 0.6 }));
    mesh.position.set(0, y, z);
    room.add(mesh);
  };
  slab(w, 0.2, d, -0.1, 0, "#4b4f54");
  slab(w, 0.2, d, HEIGHT + 0.1, 0, plan.colors.wall);
  slab(3, 0.2, 3, -0.1, d / 2 + 1.5, "#4b4f54");
  slab(1.4, 1, 0.2, HEIGHT - 0.5, d / 2, plan.colors.wall);

  const wall = level.wall_asset;
  const jobs = [
    ...level.objects.map((o) => put(o.asset_id, o.x, o.y, o.z, o.yaw)),
    ...level.lamps.map((l) => put(level.lamp_asset, l.x, l.y, l.z, l.yaw)),
    put(level.door_asset, 0, 0, d / 2, 180),
  ];
  for (let along = -d / 2 + 1; along < d / 2; along += 2) {
    jobs.push(put(wall, -w / 2 + 0.17, 0, along, 90), put(wall, w / 2 - 0.17, 0, along, -90));
  }
  for (let along = -w / 2 + 1; along < w / 2; along += 2) jobs.push(put(wall, along, 0, -d / 2 + 0.17, 0));
  const flank = (w - 1.4) / 2;
  const perFlank = Math.max(1, Math.round(flank / 2));
  for (let i = 0; i < perFlank * 2; i++) {
    const at = 0.7 + (flank / perFlank) * ((i % perFlank) + 0.5);
    jobs.push(put(wall, i < perFlank ? -at : at, 0, d / 2 - 0.17, 180, flank / perFlank / 2));
  }
  // The chamber behind the door.
  const exit = d / 2 + 1.5;
  for (const along of [-0.75, 0.75]) {
    jobs.push(put(wall, -1.33, 0, exit + along, 90, 0.75), put(wall, 1.33, 0, exit + along, -90, 0.75), put(wall, along, 0, exit + 1.33, 180, 0.75));
  }
  jobs.push(put(level.lamp_asset, 0, 2.2, exit + 1.16, 180));
  await Promise.all(jobs);

  const main = new THREE.PointLight("#dfe8ff", 9 * plan.brightness, 0, 1.6);
  main.position.set(0, 3.1, 0);
  room.add(main);
  for (const lamp of level.lamps) {
    const light = new THREE.PointLight(plan.colors.accent, 3, 5, 1.8);
    const turn = (lamp.yaw * Math.PI) / 180;
    light.position.set(-(lamp.x + Math.sin(turn) * 0.45), lamp.y, lamp.z + Math.cos(turn) * 0.45);
    room.add(light);
  }
  return room;
}

/** What the game's camera sees at one moment, drawn in the browser before anything is built. */
export default function Previs(props: { plan: GamePlan; level: Level; kits: ForgeKit[]; pose: CameraPose; label: string }) {
  const { plan, level, kits, pose, label } = props;
  const host = useRef<HTMLDivElement>(null);
  const stage = useRef<{ renderer: THREE.WebGLRenderer; scene: THREE.Scene; camera: THREE.PerspectiveCamera } | null>(null);
  const [failed, setFailed] = useState(false);
  const latest = useRef(pose);
  latest.current = pose;

  function draw() {
    if (!stage.current) return;
    const { renderer, scene, camera } = stage.current;
    const { x, y, z, yaw, pitch, lens_mm } = latest.current;
    const [turn, tilt] = [THREE.MathUtils.degToRad(yaw), THREE.MathUtils.degToRad(pitch)];
    camera.position.set(-x, y, z);
    camera.lookAt(-(x + Math.sin(turn) * Math.cos(tilt)), y - Math.sin(tilt), z + Math.cos(turn) * Math.cos(tilt));
    camera.fov = 2 * THREE.MathUtils.radToDeg(Math.atan(12 / lens_mm));
    camera.updateProjectionMatrix();
    renderer.render(scene, camera);
  }

  useEffect(() => {
    const element = host.current!;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true });
    } catch {
      return setFailed(true); // no graphics card for the browser, so the subtitles stand on a plain picture
    }
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    element.append(renderer.domElement);
    const scene = new THREE.Scene();
    const pmrem = new THREE.PMREMGenerator(renderer);
    const light = pmrem.fromScene(new RoomEnvironment(), 0.04);
    scene.environment = light.texture;
    scene.environmentIntensity = 0.16;
    const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.05, 60);
    stage.current = { renderer, scene, camera };
    const resize = new ResizeObserver(() => {
      if (!element.clientWidth) return;
      renderer.setSize(element.clientWidth, element.clientHeight);
      camera.aspect = element.clientWidth / element.clientHeight;
      draw();
    });
    resize.observe(element);
    return () => {
      resize.disconnect();
      light.dispose();
      pmrem.dispose();
      renderer.dispose();
      renderer.domElement.remove();
      stage.current = null;
    };
  }, []);

  // The room is built again only when something in it moved or changed its look.
  const { title: _title, goals: _goals, ...places } = level;
  const key = JSON.stringify([places, plan.colors, plan.brightness]);
  useEffect(() => {
    let stale = false;
    let room: THREE.Group | undefined;
    buildRoom(plan, level, kits).then(
      (built) => {
        if (stale || !stage.current) return;
        room = built;
        stage.current.scene.background = new THREE.Color(plan.colors.background);
        stage.current.scene.add(built);
        draw();
      },
      () => !stale && setFailed(true),
    );
    return () => {
      stale = true;
      // Geometry and materials of the models are shared and stay loaded.
      if (room) stage.current?.scene.remove(room);
    };
  }, [key]);

  useEffect(draw, [pose]);

  return (
    <div ref={host} className="previs" role="img" aria-label={label}>
      {failed && <span className="hint">This browser cannot draw the room.</span>}
    </div>
  );
}
