import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import type { ModelAnswer, ModelAsk, ViewMode } from "./studio3d";

/** What the camera listens to: the page tells it what a hand does on the canvas there. */
class Hand extends EventTarget {
  readonly style = {};
  readonly ownerDocument = this;
  clientWidth = 1;
  clientHeight = 1;
  setPointerCapture() {}
  releasePointerCapture() {}
  getBoundingClientRect() {
    return { left: 0, top: 0, width: this.clientWidth, height: this.clientHeight };
  }
}

const SPIN_BEAT = 1000 / 60 - 2;

const overrides: Partial<Record<ViewMode, THREE.Material>> = {
  clay: new THREE.MeshStandardMaterial({ color: "#b9b6ae", roughness: 0.75 }),
  wire: new THREE.MeshBasicMaterial({ color: "#f0ede6", wireframe: true }),
  normals: new THREE.MeshNormalMaterial(),
};

const parse = async (glb: ArrayBuffer) => {
  const { scene, animations } = await new GLTFLoader().parseAsync(glb, "");
  scene.animations = animations;
  return scene;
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

/** The studio that one model stands in. Its light takes a third of a second to work out, so it stays for as long as the page does. */
class Studio {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(32, 1, 0.01, 100);
  private readonly hand = new Hand();
  private readonly controls: OrbitControls;
  private readonly sun = new THREE.DirectionalLight("#fff3e2", 2.6);
  private readonly floor = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.ShadowMaterial({ opacity: 0.42 }));
  private readonly grid = new THREE.GridHelper(1, 20, "#6d757a", "#3f464a");
  private model: THREE.Group | undefined;
  private mixer: THREE.AnimationMixer | undefined;
  private move: string | undefined;
  private mode: ViewMode = "textured";
  private stretch: [number, number, number] = [1, 1, 1];
  /** Only the model that was asked for last is shown. */
  private wanted = 0;
  private frame = 0;
  private changed = false;
  private last = 0;

  constructor(private readonly canvas: OffscreenCanvas) {
    const { scene, sun, floor, grid } = this;
    const renderer = (this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true }));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.autoUpdate = false;
    const pmrem = new THREE.PMREMGenerator(renderer);
    scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environmentIntensity = 0.75;
    pmrem.dispose();
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.radius = 6;
    sun.shadow.bias = -0.0005;
    sun.shadow.normalBias = 0.02;
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    scene.add(sun, sun.target, floor, grid);
    this.controls = new OrbitControls(this.camera, this.hand as unknown as HTMLElement);
    this.controls.enableDamping = true;
    this.controls.autoRotateSpeed = 1.1;
    this.controls.addEventListener("change", () => this.touch());
  }

  hear(ask: Exclude<ModelAsk, { is: "enter" | "load" | "snapshot" | "picture" }>) {
    const { controls, camera, hand } = this;
    switch (ask.is) {
      case "size":
        Object.assign(hand, { clientWidth: ask.width, clientHeight: ask.height });
        camera.aspect = ask.width / ask.height;
        camera.updateProjectionMatrix();
        this.renderer.setPixelRatio(ask.sharp);
        this.renderer.setSize(ask.width, ask.height, false);
        this.renderer.render(this.scene, camera); // at once: a new size empties the canvas
        return;
      case "look":
        this.mode = ask.mode;
        this.stretch = ask.stretch;
        controls.autoRotate = ask.spin;
        this.grid.visible = ask.grid;
        this.dress();
        if (this.move !== ask.move) this.play(ask.move);
        return;
      case "hand":
        hand.dispatchEvent(Object.assign(new Event(ask.type), ask.at));
        return;
      case "turn": {
        const from = new THREE.Spherical().setFromVector3(camera.position.clone().sub(controls.target));
        from.theta += ask.around;
        from.phi += ask.over;
        from.radius = THREE.MathUtils.clamp(from.radius * ask.nearer, controls.minDistance, controls.maxDistance);
        camera.position.setFromSpherical(from.makeSafe()).add(controls.target);
        this.touch();
        return;
      }
      case "reset":
        this.stand();
        return;
      case "leave":
        this.wanted++;
        controls.autoRotate = false;
        this.clear();
        this.renderer.render(this.scene, camera);
    }
  }

  async load(glb: ArrayBuffer) {
    const mine = ++this.wanted;
    const model = await parse(glb);
    model.traverse((node) => {
      if (!(node instanceof THREE.Mesh)) return;
      node.userData.original = node.material;
      node.castShadow = node.receiveShadow = true;
      node.frustumCulled = false; // bones carry it out of the box it rests in
    });
    if (mine !== this.wanted) return disposeModel(model);
    this.clear();
    this.model = model;
    this.scene.add(model);
    this.dress();
    this.stand();
    this.play(this.move);
  }

  snapshot(): Promise<Blob> {
    // The picture is only there until this turn of the worker ends.
    this.renderer.render(this.scene, this.camera);
    return this.canvas.convertToBlob({ type: "image/png" });
  }

  private play(name: string | undefined) {
    this.move = name;
    this.mixer?.stopAllAction();
    const clip = this.model?.animations.find((one) => one.name === name);
    this.mixer = this.model && clip && new THREE.AnimationMixer(this.model);
    this.mixer?.clipAction(clip!).play();
    this.touch(true);
  }

  private clear() {
    this.mixer = undefined;
    if (!this.model) return;
    this.scene.remove(this.model);
    disposeModel(this.model);
    this.model = undefined;
  }

  private dress() {
    this.model?.scale.set(...this.stretch);
    this.model?.traverse((node) => {
      if (node instanceof THREE.Mesh) node.material = overrides[this.mode] ?? node.userData.original;
    });
    this.touch(true);
  }

  /** The whole model in the picture, with a floor and a light of its size. */
  private stand() {
    if (!this.model) return;
    const { camera, controls, floor, grid, sun } = this;
    const box = new THREE.Box3().setFromObject(this.model);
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
    grid.scale.setScalar(radius * 7);
    grid.position.y = box.min.y;
    sun.position.copy(centre).add(new THREE.Vector3(-1.6, 3.2, 2.2).multiplyScalar(radius * 1.6));
    sun.target.position.copy(centre);
    const shadow = sun.shadow.camera;
    shadow.left = shadow.bottom = -radius * 2.4;
    shadow.right = shadow.top = radius * 2.4;
    shadow.near = radius * 0.5;
    shadow.far = radius * 14;
    shadow.updateProjectionMatrix();
    this.touch(true);
  }

  /** Something looks different now. `cast`: the shadow as well. */
  private touch(cast = false) {
    if (cast) this.renderer.shadowMap.needsUpdate = true;
    this.changed = true;
    this.frame ||= requestAnimationFrame(this.draw);
  }

  /** It draws when there is something new to see, and rests when there is not. */
  private readonly draw = (now: number) => {
    this.frame = 0;
    const { autoRotate } = this.controls;
    if ((autoRotate || this.mixer) && !this.changed && now - this.last < SPIN_BEAT) return void (this.frame = requestAnimationFrame(this.draw));
    const seconds = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;
    this.changed = false;
    if (this.mixer) {
      this.mixer.update(seconds);
      this.renderer.shadowMap.needsUpdate = true;
    }
    this.controls.update(seconds); // says `change` when the camera still glides, and that asks for the next one
    this.renderer.render(this.scene, this.camera);
    if (autoRotate || this.mixer) this.frame ||= requestAnimationFrame(this.draw);
  };
}

const SIDE = 320;

/** A small picture of a model, as the shelf shows it. */
async function pictureOf(glb: ArrayBuffer): Promise<Blob> {
  const model = await parse(glb);
  const canvas = new OffscreenCanvas(SIDE, SIDE);
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  try {
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    const scene = new THREE.Scene();
    const light = new THREE.PMREMGenerator(renderer);
    scene.environment = light.fromScene(new RoomEnvironment(), 0.03).texture;
    const sun = new THREE.DirectionalLight(0xffffff, 1.6);
    sun.position.set(2, 3, 2.5);
    scene.add(model, sun);
    const ball = new THREE.Box3().setFromObject(model).getBoundingSphere(new THREE.Sphere());
    const camera = new THREE.PerspectiveCamera(28, 1, ball.radius / 50, ball.radius * 20);
    camera.position.copy(ball.center).add(new THREE.Vector3(0.62, 0.36, 1).normalize().multiplyScalar(ball.radius * 4.1));
    camera.lookAt(ball.center);
    renderer.render(scene, camera);
    return await canvas.convertToBlob({ type: "image/webp", quality: 0.86 });
  } finally {
    renderer.dispose();
    renderer.forceContextLoss();
  }
}

let studio: Studio | undefined;
/** Why there is no studio: every model that is asked for says it. */
let without: unknown = new Error("There is no canvas to draw on.");

async function answer(ask: ModelAsk): Promise<Blob | void> {
  if (ask.is === "picture") return pictureOf(ask.glb);
  if (ask.is === "enter") {
    ask.canvas.addEventListener("webglcontextlost", () => postMessage({ is: "lost" } satisfies ModelAnswer));
    try {
      studio = new Studio(ask.canvas);
    } catch (error) {
      without = error;
    }
    return;
  }
  if (ask.is === "load" || ask.is === "snapshot") {
    if (!studio) throw without;
    return ask.is === "load" ? studio.load(ask.glb) : studio.snapshot();
  }
  studio?.hear(ask);
}

addEventListener("message", ({ data }: MessageEvent<{ n: number; ask: ModelAsk }>) => {
  const { n, ask } = data;
  answer(ask).then(
    (blob) => n && postMessage({ is: "done", n, ...(blob && { blob }) } satisfies ModelAnswer),
    (error: unknown) => n && postMessage({ is: "done", n, problem: error instanceof Error ? error.message : String(error) } satisfies ModelAnswer),
  );
});
