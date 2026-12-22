import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";

const SIDE = 320;

/** A small picture of a model, as the shelf shows it. */
export async function modelPicture(glb: ArrayBuffer): Promise<Blob> {
  const { scene: model } = await new GLTFLoader().parseAsync(glb, "");
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
  try {
    renderer.setSize(SIDE, SIDE, false);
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
    return await new Promise((resolve, reject) => renderer.domElement.toBlob((b) => (b ? resolve(b) : reject(new Error("No picture came."))), "image/webp", 0.86));
  } finally {
    renderer.dispose();
    renderer.forceContextLoss();
  }
}
