import { useEffect, useRef } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";

export type ViewMode = "textured" | "clay" | "wire" | "normals";

export interface ViewerHandle {
  resetCamera(): void;
  snapshot(): string;
}

interface ViewerProps {
  /** Changes when a different model should load. */
  modelKey: string;
  load: () => Promise<ArrayBuffer>;
  mode: ViewMode;
  spin: boolean;
  grid: boolean;
  /** Live stretch for the kit preview, in glTF axes. */
  stretch?: [number, number, number];
  label: string;
  onError: (message: string) => void;
  handle: { current: ViewerHandle | null };
}

interface Stage {
  scene: THREE.Scene;
  controls: OrbitControls;
  grid: THREE.GridHelper;
  floor: THREE.Mesh;
  sun: THREE.DirectionalLight;
  model: THREE.Group | null;
  frame(flat?: boolean): void;
  /** Something looks different now. `cast`: the shadow as well. */
  touch(cast?: boolean): void;
}

/** The light of a studio takes a third of a second to work out, so it is kept, and its renderer with it. */
let kept: { renderer: THREE.WebGLRenderer; room: THREE.Texture } | undefined;
function studio() {
  if (kept && !kept.renderer.getContext().isContextLost()) return kept;
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.autoUpdate = false;
  const pmrem = new THREE.PMREMGenerator(renderer);
  const room = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  pmrem.dispose();
  return (kept = { renderer, room });
}
const SPIN_BEAT = 1000 / 60 - 2;

const overrides: Partial<Record<ViewMode, THREE.Material>> = {
  clay: new THREE.MeshStandardMaterial({ color: "#b9b6ae", roughness: 0.75 }),
  wire: new THREE.MeshBasicMaterial({ color: "#f0ede6", wireframe: true }),
  normals: new THREE.MeshNormalMaterial(),
};

function disposeModel(model: THREE.Group) {
  model.traverse((node) => {
    if (!(node instanceof THREE.Mesh)) return;
    node.geometry.dispose();
    const material = node.userData.original as THREE.MeshStandardMaterial;
    for (const value of Object.values(material)) if (value instanceof THREE.Texture) value.dispose();
    material.dispose();
  });
}

function applyMode(stage: Stage, mode: ViewMode) {
  stage.model?.traverse((node) => {
    if (node instanceof THREE.Mesh) node.material = overrides[mode] ?? node.userData.original;
  });
}

export default function Viewer(props: ViewerProps) {
  const { modelKey, mode, spin, grid, stretch, label } = props;
  const host = useRef<HTMLDivElement>(null);
  const stageRef = useRef<Stage | null>(null);
  const latest = useRef(props);
  latest.current = props;

  useEffect(() => {
    const element = host.current!;
    const { renderer, room } = studio();
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    element.append(renderer.domElement);

    const scene = new THREE.Scene();
    scene.environment = room;
    scene.environmentIntensity = 0.75;

    const sun = new THREE.DirectionalLight("#fff3e2", 2.6);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.radius = 6;
    sun.shadow.bias = -0.0005;
    sun.shadow.normalBias = 0.02;
    scene.add(sun, sun.target);

    const floor = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.ShadowMaterial({ opacity: 0.42 }));
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    const gridHelper = new THREE.GridHelper(1, 20, "#6d757a", "#3f464a");
    scene.add(floor, gridHelper);

    const camera = new THREE.PerspectiveCamera(32, 1, 0.01, 100);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.autoRotateSpeed = 1.1;

    // It draws when there is something new to see, and rests when there is not.
    let frame = 0;
    let changed = false;
    let last = 0;
    const draw = (now: number) => {
      frame = 0;
      const { autoRotate } = controls;
      if (autoRotate && !changed && now - last < SPIN_BEAT) return void (frame = requestAnimationFrame(draw));
      const seconds = Math.min(0.1, (now - last) / 1000);
      last = now;
      changed = false;
      controls.update(seconds); // says `change` when the camera still glides, and that asks for the next one
      renderer.render(scene, camera);
      if (autoRotate) frame ||= requestAnimationFrame(draw);
    };
    const stage: Stage = {
      scene,
      controls,
      grid: gridHelper,
      floor,
      sun,
      model: null,
      frame() {
        if (!stage.model) return;
        const box = new THREE.Box3().setFromObject(stage.model);
        const size = box.getSize(new THREE.Vector3());
        const centre = box.getCenter(new THREE.Vector3());
        const radius = size.length() / 2;
        const flat = size.y < 0.3 * Math.max(size.x, size.z);
        const fit = radius / Math.sin(THREE.MathUtils.degToRad(camera.fov / 2)) / Math.min(1, camera.aspect);
        const pitch = flat ? 0.85 : 0.22;
        camera.position
          .set(-Math.sin(0.6) * Math.cos(pitch), Math.sin(pitch), Math.cos(0.6) * Math.cos(pitch))
          .multiplyScalar(fit * 1.12)
          .add(centre);
        camera.near = radius / 50;
        camera.far = radius * 60;
        camera.updateProjectionMatrix();
        controls.target.copy(centre);
        controls.minDistance = radius * 1.1;
        controls.maxDistance = radius * 14;
        controls.update();

        floor.scale.setScalar(radius * 14);
        floor.position.y = box.min.y;
        gridHelper.scale.setScalar(radius * 7);
        gridHelper.position.y = box.min.y;
        sun.position.copy(centre).add(new THREE.Vector3(-1.6, 3.2, 2.2).multiplyScalar(radius * 1.6));
        sun.target.position.copy(centre);
        const shadow = sun.shadow.camera;
        shadow.left = shadow.bottom = -radius * 2.4;
        shadow.right = shadow.top = radius * 2.4;
        shadow.near = radius * 0.5;
        shadow.far = radius * 14;
        shadow.updateProjectionMatrix();
        stage.touch(true);
      },
      touch(cast = false) {
        if (cast) renderer.shadowMap.needsUpdate = true;
        changed = true;
        frame ||= requestAnimationFrame(draw);
      },
    };
    stageRef.current = stage;
    latest.current.handle.current = {
      resetCamera: () => stage.frame(),
      snapshot: () => renderer.domElement.toDataURL("image/png"),
    };

    const resize = new ResizeObserver(() => {
      const { clientWidth, clientHeight } = element;
      if (!clientWidth || !clientHeight) return;
      camera.aspect = clientWidth / clientHeight;
      camera.updateProjectionMatrix();
      renderer.setSize(clientWidth, clientHeight);
      renderer.render(scene, camera); // at once: a new size empties the canvas
    });
    resize.observe(element);
    controls.addEventListener("change", () => stage.touch());

    return () => {
      resize.disconnect();
      cancelAnimationFrame(frame);
      controls.dispose();
      if (stage.model) disposeModel(stage.model);
      floor.geometry.dispose();
      floor.material.dispose();
      gridHelper.dispose();
      sun.dispose();
      renderer.domElement.remove();
      stageRef.current = null;
      latest.current.handle.current = null;
    };
  }, []);

  useEffect(() => {
    let stale = false;
    void (async () => {
      try {
        const bytes = await latest.current.load();
        const { scene: model } = await new GLTFLoader().parseAsync(bytes, "");
        const stage = stageRef.current;
        model.traverse((node) => {
          if (!(node instanceof THREE.Mesh)) return;
          node.userData.original = node.material;
          node.castShadow = node.receiveShadow = true;
        });
        if (stale || !stage) return disposeModel(model);
        if (stage.model) {
          stage.scene.remove(stage.model);
          disposeModel(stage.model);
        }
        stage.model = model;
        stage.scene.add(model);
        model.scale.set(...(latest.current.stretch ?? [1, 1, 1]));
        applyMode(stage, latest.current.mode);
        stage.frame();
      } catch (error) {
        if (!stale) latest.current.onError(error instanceof Error ? error.message : String(error));
      }
    })();
    return () => {
      stale = true;
    };
  }, [modelKey]);

  useEffect(() => {
    if (!stageRef.current) return;
    applyMode(stageRef.current, mode);
    stageRef.current.touch();
  }, [mode]);
  useEffect(() => {
    if (!stageRef.current) return;
    stageRef.current.controls.autoRotate = spin;
    stageRef.current.touch();
  }, [spin]);
  useEffect(() => {
    if (!stageRef.current) return;
    stageRef.current.grid.visible = grid;
    stageRef.current.touch();
  }, [grid]);
  const [sx, sy, sz] = stretch ?? [1, 1, 1];
  useEffect(() => {
    stageRef.current?.model?.scale.set(sx, sy, sz);
    stageRef.current?.touch(true);
  }, [sx, sy, sz]);

  return <div ref={host} className="viewer" role="img" aria-label={label} />;
}
