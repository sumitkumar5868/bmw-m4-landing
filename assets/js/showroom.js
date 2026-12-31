import * as THREE from 'three';
import { GLTFLoader } from '../../vendor/loaders/GLTFLoader.js';
import { MeshoptDecoder } from '../../vendor/libs/meshopt_decoder.module.js';
import { createShowroomAudio } from './audio.js';

/* Paint options: color is used for the 3D material, swatch for the UI. */
const PAINTS = [
  { id: 'portimao', name: 'Portimao Blue', swatch: '#1657cf', color: 0x0c4fc8, metalness: 0.74, roughness: 0.22, clearcoat: 1.0, clearcoatRoughness: 0.05 },
  { id: 'imola', name: 'Imola Red', swatch: '#b5131f', color: 0xb3101c, metalness: 0.64, roughness: 0.24, clearcoat: 1.0, clearcoatRoughness: 0.05 },
  { id: 'saopaulo', name: 'São Paulo Yellow', swatch: '#f0c000', color: 0xe3b400, metalness: 0.44, roughness: 0.27, clearcoat: 0.95, clearcoatRoughness: 0.06 },
  { id: 'frozen', name: 'Frozen Grey', swatch: '#858c94', color: 0x70777f, metalness: 0.56, roughness: 0.42, clearcoat: 0.28, clearcoatRoughness: 0.34 },
  { id: 'alpine', name: 'Alpine White', swatch: '#e8e8e4', color: 0xe6e6e1, metalness: 0.26, roughness: 0.27, clearcoat: 1.0, clearcoatRoughness: 0.06 },
  { id: 'black', name: 'Black Sapphire', swatch: '#0d1117', color: 0x070a0f, metalness: 0.88, roughness: 0.19, clearcoat: 1.0, clearcoatRoughness: 0.04 }
];

const CAR_MODEL_URL = new URL('../../assets/models/bmw-m4.glb', import.meta.url).href;
const CAR_LENGTH = 4.794; // BMW M4 Competition (G82) length in metres

const ENGINE_DURATION = { start: 3.2, rev: 2.1 };

const clamp01 = (value) => Math.min(1, Math.max(0, value));
const smoothstep = (a, b, x) => {
  const p = clamp01((x - a) / (b - a));
  return p * p * (3 - 2 * p);
};
const easeOutCubic = (p) => 1 - Math.pow(1 - clamp01(p), 3);
const easeInOutCubic = (p) => {
  const x = clamp01(p);
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
};

/* Engine speed curve shared by the audio synth, the rev counter and the body shake. */
function engineProfile(mode, t) {
  if (mode === 'start') {
    let rpm = 900;
    let load = 0.05;
    if (t < 0.72) {
      rpm = 0;
      load = 0;
    } else if (t < 0.95) {
      const p = (t - 0.72) / 0.23;
      rpm = 320 + 1450 * easeOutCubic(p);
      load = 0.22 + 0.22 * p;
    } else if (t < 1.18) {
      const p = (t - 0.95) / 0.23;
      rpm = 1770 - 870 * easeInOutCubic(p);
      load = 0.1;
    } else if (t < 1.84) {
      const p = (t - 1.18) / 0.66;
      rpm = 900 + 5400 * easeOutCubic(p);
      load = 0.12 + 0.88 * Math.min(1, p * 1.5);
    } else if (t < 2.04) {
      rpm = 6300 + Math.sin((t - 1.84) * 36) * 55;
      load = 1;
    } else if (t < 2.7) {
      const p = (t - 2.04) / 0.66;
      rpm = 6300 - 5400 * easeInOutCubic(p);
      load = 0.86 - 0.66 * p;
    }
    const starter = t < 0.72 ? 1 : t < 0.86 ? 1 - smoothstep(0.72, 0.86, t) : 0;
    return { rpm, load, starter };
  }

  let rpm = 900;
  let load = 0.05;
  if (t >= 0.12 && t < 0.62) {
    const p = (t - 0.12) / 0.5;
    rpm = 900 + 5700 * easeOutCubic(p);
    load = 0.1 + 0.9 * Math.min(1, p * 1.5);
  } else if (t >= 0.62 && t < 0.82) {
    rpm = 6600 + Math.sin((t - 0.62) * 40) * 55;
    load = 1;
  } else if (t >= 0.82 && t < 1.45) {
    const p = (t - 0.82) / 0.63;
    rpm = 6600 - 5650 * easeInOutCubic(p);
    load = 0.82 - 0.64 * p;
  }
  return { rpm, load, starter: 0 };
}

function makeContactShadowTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(128, 128, 8, 128, 128, 126);
  g.addColorStop(0, 'rgba(0, 0, 0, 0.92)');
  g.addColorStop(0.42, 'rgba(0, 0, 0, 0.62)');
  g.addColorStop(0.75, 'rgba(0, 0, 0, 0.2)');
  g.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 256, 256);
  return new THREE.CanvasTexture(c);
}

/* --------------------------------------------------------------------------
   Studio environment for realistic paint reflections
   -------------------------------------------------------------------------- */

function applyEnvironment(renderer, scene) {
  const envScene = new THREE.Scene();
  envScene.background = new THREE.Color(0x030509);

  const addPanel = (w, h, hex, intensity, x, y, z) => {
    const material = new THREE.MeshBasicMaterial({
      color: new THREE.Color(hex).multiplyScalar(intensity),
      side: THREE.DoubleSide
    });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), material);
    mesh.position.set(x, y, z);
    mesh.lookAt(0, 0.6, 0);
    envScene.add(mesh);
  };

  // Overhead bank + long side strips (classic car-studio setup)
  addPanel(10, 4.0, 0xffffff, 5.4, 0, 8.5, 0.5);
  addPanel(1.5, 7.2, 0xd4eaff, 8.5, -8.5, 2.6, 2.6);
  addPanel(1.2, 5.0, 0x8ec8ff, 6.0, 7.5, 3.0, -5.5);
  addPanel(1.0, 4.0, 0xff4a4a, 0.25, -3.5, 2.0, -8.0);
  addPanel(6.0, 2.0, 0xffffff, 2.2, 7.8, 2.0, 5.5);
  addPanel(2.4, 1.1, 0x7fbfff, 3.2, 0.6, 0.9, 8.8);
  addPanel(4.5, 5.5, 0x18273f, 1.2, 0, 2.0, -9.5);

  const pmrem = new THREE.PMREMGenerator(renderer);
  const envTarget = pmrem.fromScene(envScene, 0.035, 0.1, 100);
  scene.environment = envTarget.texture;
  pmrem.dispose();

  envScene.traverse((obj) => {
    if (obj.isMesh) {
      obj.geometry.dispose();
      obj.material.dispose();
    }
  });
}

/* --------------------------------------------------------------------------
   Model helpers
   -------------------------------------------------------------------------- */

function createPaintMaterial(option) {
  return new THREE.MeshPhysicalMaterial({
    color: option.color,
    metalness: option.metalness,
    roughness: option.roughness,
    clearcoat: option.clearcoat,
    clearcoatRoughness: option.clearcoatRoughness,
    envMapIntensity: 1.0,
    side: THREE.DoubleSide
  });
}

function applyPaint(material, option) {
  material.color.setHex(option.color);
  material.metalness = option.metalness;
  material.roughness = option.roughness;
  material.clearcoat = option.clearcoat;
  material.clearcoatRoughness = option.clearcoatRoughness;
  material.needsUpdate = true;
}

/* Drop whole disconnected islands from a mesh when their bounds match a rule. */
function dropIslands(mesh, shouldDrop) {
  const geometry = mesh && mesh.geometry;
  if (!geometry || !geometry.index) return;

  const pos = geometry.attributes.position;
  const index = geometry.index.array;
  const vertexCount = pos.count;
  const triCount = Math.floor(index.length / 3);
  if (!triCount) return;

  const parent = new Int32Array(vertexCount);
  for (let i = 0; i < vertexCount; i++) parent[i] = i;
  const find = (a) => {
    while (parent[a] !== a) {
      parent[a] = parent[parent[a]];
      a = parent[a];
    }
    return a;
  };
  const union = (a, b) => {
    a = find(a);
    b = find(b);
    if (a !== b) parent[b] = a;
  };

  // Weld by position so UV seams do not split one part into several islands.
  const weld = new Map();
  for (let i = 0; i < vertexCount; i++) {
    const key = `${Math.round(pos.getX(i) * 1000)},${Math.round(pos.getY(i) * 1000)},${Math.round(pos.getZ(i) * 1000)}`;
    const existing = weld.get(key);
    if (existing === undefined) weld.set(key, i);
    else union(i, existing);
  }
  for (let t = 0; t < triCount; t++) {
    const a = index[t * 3];
    union(a, index[t * 3 + 1]);
    union(a, index[t * 3 + 2]);
  }

  const v = new THREE.Vector3();
  const bounds = new Map();
  for (let i = 0; i < vertexCount; i++) {
    const root = find(i);
    v.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld);
    let b = bounds.get(root);
    if (!b) {
      b = { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity, minZ: Infinity, maxZ: -Infinity };
      bounds.set(root, b);
    }
    if (v.x < b.minX) b.minX = v.x;
    if (v.x > b.maxX) b.maxX = v.x;
    if (v.y < b.minY) b.minY = v.y;
    if (v.y > b.maxY) b.maxY = v.y;
    if (v.z < b.minZ) b.minZ = v.z;
    if (v.z > b.maxZ) b.maxZ = v.z;
  }

  const dropRoots = new Set();
  for (const [root, b] of bounds) {
    const info = {
      centerX: (b.minX + b.maxX) / 2,
      centerY: (b.minY + b.maxY) / 2,
      centerZ: (b.minZ + b.maxZ) / 2,
      sizeX: b.maxX - b.minX,
      sizeY: b.maxY - b.minY,
      sizeZ: b.maxZ - b.minZ
    };
    if (shouldDrop(info)) dropRoots.add(root);
  }
  if (!dropRoots.size) return;

  const kept = [];
  for (let t = 0; t < triCount; t++) {
    const root = find(index[t * 3]);
    if (!dropRoots.has(root)) kept.push(index[t * 3], index[t * 3 + 1], index[t * 3 + 2]);
  }
  geometry.setIndex(kept);
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
}

/*
 * The artist model carries an aftermarket tall rear wing. The road-going M4
 * Competition has a clean deck, so drop the wing islands and keep the splitter,
 * skirts, roof, diffuser and mirrors. Thresholds are in raw model units.
 */
function removeRearWing(model) {
  let carbonMesh = model.getObjectByName('Object_23');
  if (!carbonMesh || !carbonMesh.isMesh) {
    carbonMesh = null;
    model.traverse((obj) => {
      if (!carbonMesh && obj.isMesh && obj.material && obj.material.name === 'Meshesbody151Mtl') carbonMesh = obj;
    });
  }
  // Wing blade and endplates live in the carbon mesh, high above the boot lid.
  dropIslands(carbonMesh, ({ centerY, centerZ }) => centerY > 3.8 && centerZ < -8.0);

  // Small painted wing-mount islands and loose shards sit high at the rear of
  // the body, doors and livery meshes. Keep the wide trunk lip and rear bumper.
  for (const name of ['Object_6', 'Object_7', 'Object_28']) {
    dropIslands(
      model.getObjectByName(name),
      ({ centerY, centerZ, sizeX, sizeY, sizeZ }) =>
        centerY > 3.8 && centerZ < -7.8 && sizeX < 1.2 && sizeY < 1.2 && sizeZ < 1.8
    );
  }

  // The two gloss-black wing uprights tuck into the boot lid in the trim mesh.
  const blackMesh = model.getObjectByName('Object_12');
  dropIslands(
    blackMesh,
    ({ centerY, centerZ, sizeX, sizeY }) => centerY > 3.8 && centerY < 4.25 && centerZ < -8.3 && sizeX < 0.7 && sizeY > 0.7
  );
}

/* Replace the Sketchfab preview materials with PBR studio materials. */
function upgradeMaterials(model, paint, maxAnisotropy) {
  const originals = new Map();
  model.traverse((obj) => {
    if (!obj.isMesh) return;
    const material = Array.isArray(obj.material) ? obj.material[0] : obj.material;
    if (material && material.name && !originals.has(material.name)) originals.set(material.name, material);
  });

  const mapOf = (materialName) => {
    const map = originals.get(materialName)?.map || null;
    if (map) map.anisotropy = Math.min(8, maxAnisotropy || 4);
    return map;
  };

  const glass = new THREE.MeshPhysicalMaterial({
    color: 0x07101a,
    metalness: 0.0,
    roughness: 0.08,
    clearcoat: 0.0,
    specularIntensity: 0.1,
    specularColor: 0x555555,
    transparent: true,
    opacity: 0.58,
    envMapIntensity: 0.9,
    side: THREE.DoubleSide,
    depthWrite: false
  });
  const lensGlass = new THREE.MeshPhysicalMaterial({
    color: 0x0c1620,
    metalness: 0.2,
    roughness: 0.04,
    clearcoat: 0.5,
    clearcoatRoughness: 0.03,
    transparent: true,
    opacity: 0.22,
    envMapIntensity: 0.7,
    side: THREE.DoubleSide,
    depthWrite: false
  });
  const carbon = new THREE.MeshPhysicalMaterial({
    map: mapOf('Meshesbody151Mtl'),
    color: 0xffffff,
    metalness: 0.25,
    roughness: 0.42,
    clearcoat: 0.45,
    clearcoatRoughness: 0.25,
    envMapIntensity: 0.55,
    side: THREE.DoubleSide
  });
  const glossBlack = new THREE.MeshStandardMaterial({
    color: 0x050608,
    metalness: 0.55,
    roughness: 0.25,
    envMapIntensity: 1.15,
    side: THREE.DoubleSide
  });
  const trimBlack = new THREE.MeshStandardMaterial({
    color: 0x0c0e11,
    metalness: 0.4,
    roughness: 0.44,
    envMapIntensity: 0.9,
    side: THREE.DoubleSide
  });
  const grille = new THREE.MeshStandardMaterial({
    map: mapOf('Meshespiggrill1Mtl'),
    color: 0xffffff,
    metalness: 0.5,
    roughness: 0.36,
    envMapIntensity: 1.05,
    side: THREE.DoubleSide
  });
  const silver = new THREE.MeshStandardMaterial({
    color: 0xaeb3b9,
    metalness: 0.2,
    roughness: 0.52,
    envMapIntensity: 0.8,
    side: THREE.DoubleSide
  });
  const interior = new THREE.MeshStandardMaterial({
    map: mapOf('Meshesinterior71Mtl'),
    color: 0xffffff,
    metalness: 0.05,
    roughness: 0.74,
    envMapIntensity: 0.7,
    side: THREE.DoubleSide
  });
  const badges = new THREE.MeshStandardMaterial({
    map: mapOf('Mesheslogo11Mtl'),
    color: 0xffffff,
    metalness: 0.35,
    roughness: 0.28,
    envMapIntensity: 1.1,
    side: THREE.DoubleSide
  });
  const dash = new THREE.MeshStandardMaterial({
    map: mapOf('Meshesdash11Mtl'),
    color: 0x333333,
    emissive: 0xffffff,
    emissiveMap: mapOf('Meshesdash11Mtl'),
    emissiveIntensity: 1.1,
    metalness: 0.0,
    roughness: 0.2,
    side: THREE.DoubleSide
  });
  const chrome = new THREE.MeshStandardMaterial({
    color: 0xc6cbd2,
    metalness: 0.95,
    roughness: 0.18,
    envMapIntensity: 1.4,
    side: THREE.DoubleSide
  });
  const tailLight = new THREE.MeshStandardMaterial({
    color: 0xff1522,
    emissive: 0xff0b17,
    emissiveIntensity: 1.45,
    metalness: 0.1,
    roughness: 0.3,
    side: THREE.DoubleSide
  });
  const interiorDark = new THREE.MeshStandardMaterial({
    color: 0x0d0e10,
    metalness: 0.08,
    roughness: 0.62,
    envMapIntensity: 0.7,
    side: THREE.DoubleSide
  });
  const engine = new THREE.MeshStandardMaterial({
    map: mapOf('Meshesengine51Mtl'),
    color: 0xffffff,
    metalness: 0.35,
    roughness: 0.56,
    envMapIntensity: 0.85,
    side: THREE.DoubleSide
  });
  const drl = new THREE.MeshBasicMaterial({
    map: mapOf('Meshesled111Mtl'),
    color: 0xffffff,
    toneMapped: false,
    side: THREE.DoubleSide
  });
  const caliper = new THREE.MeshStandardMaterial({
    color: 0xd01420,
    metalness: 0.35,
    roughness: 0.36,
    envMapIntensity: 1.0,
    side: THREE.DoubleSide
  });
  const rim = new THREE.MeshStandardMaterial({
    map: mapOf('Meshesm8rim1Mtl'),
    color: 0xffffff,
    metalness: 0.55,
    roughness: 0.3,
    envMapIntensity: 1.2,
    side: THREE.DoubleSide
  });
  const tire = new THREE.MeshStandardMaterial({
    map: mapOf('Meshesm8rim0011Mtl'),
    color: 0xffffff,
    metalness: 0.0,
    roughness: 0.92,
    envMapIntensity: 0.3,
    side: THREE.DoubleSide
  });

  const replacements = {
    Mesheszx1Mtl: paint,
    Mesheslivery1Mtl: paint, // the livery mesh carries painted panels as well as stripes
    Meshesbody151Mtl: carbon,
    Meshesheadlight51Mtl: lensGlass,
    Mesheswindows1Mtl: glass,
    Meshespillars1Mtl: glossBlack,
    Meshesblack161Mtl: trimBlack,
    Meshespiggrill1Mtl: grille,
    Mesheswhite41Mtl: silver,
    Meshesinterior71Mtl: interior,
    Mesheslogo11Mtl: badges,
    Meshesdash11Mtl: dash,
    Mesheschrome51Mtl: chrome,
    Meshesredlight1Mtl: tailLight,
    Meshesinterior231Mtl: interiorDark,
    Meshesengine51Mtl: engine,
    Meshesled111Mtl: drl,
    Caliper1Mtl: caliper,
    Meshesm8rim1Mtl: rim,
    Meshesm8rim0011Mtl: tire
  };
  // Only the exterior shell, wheels and aero parts need to render into the shadow map.
  const shadowCasters = new Set([
    'Mesheszx1Mtl', 'Mesheslivery1Mtl', 'Meshesbody151Mtl', 'Meshespillars1Mtl',
    'Meshesblack161Mtl', 'Meshesm8rim1Mtl', 'Meshesm8rim0011Mtl', 'Caliper1Mtl'
  ]);

  model.traverse((obj) => {
    if (!obj.isMesh) return;
    const original = Array.isArray(obj.material) ? obj.material[0] : obj.material;
    const name = original ? original.name : '';
    const replacement = replacements[name];
    if (replacement) obj.material = replacement;
    obj.castShadow = shadowCasters.has(name);
    obj.receiveShadow = true;
  });

  return { drl, tailLight, dash, lensGlass, caliper, rim, tire, carbon };
}

/* --------------------------------------------------------------------------
   Showroom setup + interaction
   -------------------------------------------------------------------------- */

export function initShowroom() {
  const stage = document.getElementById('showroom-stage');
  const canvas = document.getElementById('car-canvas');
  const loader = document.getElementById('stage-loader');
  const loaderLabel = loader ? loader.querySelector('span:last-child') : null;
  const fallback = document.getElementById('webgl-fallback');
  const paintPanel = document.getElementById('paint-panel');
  const swatchesEl = document.getElementById('swatches');
  const paintNameEl = document.getElementById('paint-name');
  const autoToggle = document.getElementById('auto-toggle');
  const cameraPresetsEl = document.getElementById('camera-presets');
  const cameraPresetButtons = cameraPresetsEl ? Array.from(cameraPresetsEl.querySelectorAll('[data-cam]')) : [];
  const zoomInBtn = document.getElementById('zoom-in');
  const zoomOutBtn = document.getElementById('zoom-out');
  const fullscreenBtn = document.getElementById('fullscreen-toggle');
  const dragHint = document.getElementById('drag-hint');
  const lightsToggle = document.getElementById('lights-toggle');
  const engineToggle = document.getElementById('engine-toggle');
  const engineLabel = document.getElementById('engine-label');
  const soundToggle = document.getElementById('sound-toggle');
  const soundLabel = document.getElementById('sound-label');
  const engineReadout = document.getElementById('engine-readout');
  const rpmFill = document.getElementById('engine-rpm-fill');
  const rpmValue = document.getElementById('engine-rpm-value');

  if (!stage || !canvas) return;

  const showFallback = () => {
    if (loader) loader.hidden = true;
    if (paintPanel) paintPanel.hidden = true;
    if (dragHint) dragHint.hidden = true;
    if (fallback) fallback.hidden = false;
    stage.classList.remove('is-ready');
  };

  if (!window.WebGL2RenderingContext) {
    showFallback();
    return;
  }

  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: true,
      powerPreference: 'high-performance'
    });
  } catch (error) {
    console.warn('WebGL renderer could not be created.', error);
    showFallback();
    return;
  }

  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setClearColor(0x000000, 0);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.12;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 150);
  const target = new THREE.Vector3(0, 0.62, 0);
  const camDir = new THREE.Vector3(6.6, 2.25, 8.0).normalize();
  const desiredCamPos = new THREE.Vector3();
  const desiredLookAt = target.clone();
  let zoomFactor = 1;
  let cameraPreset = 'threeQuarter';

  applyEnvironment(renderer, scene);

  // Lights
  const keyLight = new THREE.DirectionalLight(0xffffff, 1.75);
  keyLight.position.set(4.5, 7.5, 5.5);
  keyLight.castShadow = true;
  keyLight.shadow.mapSize.set(1024, 1024);
  keyLight.shadow.camera.left = -5.5;
  keyLight.shadow.camera.right = 5.5;
  keyLight.shadow.camera.top = 5.5;
  keyLight.shadow.camera.bottom = -5.5;
  keyLight.shadow.camera.near = 0.5;
  keyLight.shadow.camera.far = 24;
  keyLight.shadow.bias = -0.0005;
  keyLight.shadow.normalBias = 0.02;
  keyLight.shadow.radius = 3;
  keyLight.target.position.set(0, 0.45, 0);
  scene.add(keyLight, keyLight.target);

  const rimBlue = new THREE.DirectionalLight(0x5f9bff, 1.15);
  rimBlue.position.set(-6, 4, -5);
  scene.add(rimBlue);

  const rimRed = new THREE.DirectionalLight(0xff3a48, 0.1);
  rimRed.position.set(4, 2, -7);
  scene.add(rimRed);

  const fillLight = new THREE.PointLight(0xa6d4ff, 8, 22, 2);
  fillLight.position.set(6, 2.4, 6.5);
  scene.add(fillLight);

  // Compact circular showroom platform; the transparent canvas lets the CSS backdrop show around it
  const platform = new THREE.Mesh(
    new THREE.CylinderGeometry(2.82, 2.9, 0.1, 96),
    new THREE.MeshStandardMaterial({ color: 0x07090d, metalness: 0.2, roughness: 0.72, envMapIntensity: 0.14 })
  );
  platform.position.y = -0.05;
  platform.receiveShadow = true;
  scene.add(platform);

  const platformTop = new THREE.Mesh(
    new THREE.CircleGeometry(2.81, 96),
    new THREE.MeshStandardMaterial({ color: 0x090c12, metalness: 0.12, roughness: 0.84, envMapIntensity: 0.1 })
  );
  platformTop.rotation.x = -Math.PI / 2;
  platformTop.position.y = 0.002;
  platformTop.receiveShadow = true;
  scene.add(platformTop);

  // Luminous rings
  const ringBlue = new THREE.Mesh(
    new THREE.RingGeometry(2.6, 2.635, 128),
    new THREE.MeshBasicMaterial({ color: 0x6bb7f2, transparent: true, opacity: 0.72, side: THREE.DoubleSide, toneMapped: false })
  );
  ringBlue.rotation.x = -Math.PI / 2;
  ringBlue.position.y = 0.006;
  scene.add(ringBlue);

  const ringInner = new THREE.Mesh(
    new THREE.RingGeometry(2.37, 2.385, 128),
    new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.14, side: THREE.DoubleSide, toneMapped: false })
  );
  ringInner.rotation.x = -Math.PI / 2;
  ringInner.position.y = 0.006;
  scene.add(ringInner);

  // Soft contact shadow under the car (length runs along Z in the model's space)
  const contactShadow = new THREE.Mesh(
    new THREE.PlaneGeometry(2.5, 4.9),
    new THREE.MeshBasicMaterial({
      map: makeContactShadowTexture(),
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
      toneMapped: false
    })
  );
  contactShadow.rotation.x = -Math.PI / 2;
  contactShadow.position.y = 0.008;
  contactShadow.renderOrder = 2;
  scene.add(contactShadow);

  // Car group + shared paint material; the detailed GLB loads into this group
  const paint = createPaintMaterial(PAINTS[0]);
  const car = new THREE.Group();
  car.name = 'BMW M4 Competition';
  scene.add(car);
  let carReady = false;

  /* ------------------------------------------------- car lights + showroom audio */
  const carLights = new THREE.Group();
  carLights.name = 'M4 lights';
  car.add(carLights);

  const headlightSpots = [-1, 1].map((side) => {
    const spot = new THREE.SpotLight(0xd9ecff, 24, 10, 0.4, 0.9, 1.5);
    spot.position.set(side * 0.62, 0.74, 2.05);
    spot.target.position.set(side * 0.9, 0.0, 6.2);
    carLights.add(spot, spot.target);
    return spot;
  });

  const interiorLight = new THREE.PointLight(0xff7b2c, 2.2, 2.5, 1.7);
  interiorLight.position.set(0, 0.92, -0.32);
  carLights.add(interiorLight);

  const audio = createShowroomAudio();
  let lightsOn = true;
  let lightMaterials = null;
  let engineAnim = null;
  let engineStarted = false;
  let currentRpm = 0;

  const applyLights = (on) => {
    lightsOn = Boolean(on);
    if (lightsToggle) {
      lightsToggle.setAttribute('aria-pressed', String(lightsOn));
      lightsToggle.title = lightsOn ? 'Turn headlights off' : 'Turn headlights on';
    }
    for (const spot of headlightSpots) spot.visible = lightsOn;
    interiorLight.visible = lightsOn;
    if (lightMaterials) {
      lightMaterials.drl.color.setHex(lightsOn ? 0xffffff : 0x15191e);
      lightMaterials.tailLight.emissiveIntensity = lightsOn ? 1.45 : 0.12;
      lightMaterials.tailLight.color.setHex(lightsOn ? 0xff1522 : 0x4a1015);
      lightMaterials.dash.emissiveIntensity = lightsOn ? 1.1 : 0.25;
      lightMaterials.lensGlass.color.setHex(lightsOn ? 0x0c1620 : 0x030507);
      lightMaterials.lensGlass.opacity = lightsOn ? 0.22 : 0.42;
    }
  };
  applyLights(true);

  const syncSoundUi = (on) => {
    if (soundToggle) {
      soundToggle.setAttribute('aria-pressed', String(on));
      soundToggle.title = on ? 'Turn showroom sound off' : 'Turn showroom sound on';
    }
    if (soundLabel) soundLabel.textContent = on ? 'Sound on' : 'Sound off';
  };
  syncSoundUi(false);

  const resetEngineUi = () => {
    engineAnim = null;
    currentRpm = engineStarted ? 900 : 0;
    if (engineToggle) engineToggle.disabled = false;
    if (engineLabel) engineLabel.textContent = engineStarted ? 'Rev engine' : 'Start engine';
    if (engineReadout) engineReadout.hidden = true;
    car.position.y = 0;
    car.rotation.z = 0;
  };

  /* -------------------------------------------------------- camera presets */
  const CAMERA_PRESETS = {
    threeQuarter: { dir: new THREE.Vector3(6.6, 2.25, 8.0), target: new THREE.Vector3(0, 0.62, 0), dist: 10.2 },
    front: { dir: new THREE.Vector3(0, 1.0, 5.6), target: new THREE.Vector3(0, 0.62, 0), dist: 9.0 },
    rear: { dir: new THREE.Vector3(0, 1.0, -5.6), target: new THREE.Vector3(0, 0.62, 0), dist: 9.0 },
    side: { dir: new THREE.Vector3(6.2, 1.0, 0.2), target: new THREE.Vector3(0, 0.62, 0), dist: 9.4 },
    top: { dir: new THREE.Vector3(0.05, 9.0, 0.1), target: new THREE.Vector3(0, 0.3, 0), dist: 1.0 },
    interior: { dir: new THREE.Vector3(0, 1.05, 1.6), target: new THREE.Vector3(0, 0.72, 0.35), dist: 2.6 }
  };

  const applyCameraPreset = (name) => {
    const preset = CAMERA_PRESETS[name] || CAMERA_PRESETS.threeQuarter;
    cameraPreset = name;
    camDir.copy(preset.dir).normalize();
    target.copy(preset.target);
    zoomFactor = 1;
    // update desired positions immediately; frame loop lerps camera
    const aspect = camera.aspect || 1;
    let dist = preset.dist;
    if (aspect < 1.08) dist *= Math.pow(1.08 / aspect, 0.55);
    else dist *= Math.max(0.9, Math.pow(1.35 / aspect, 0.3));
    desiredCamPos.copy(camDir).multiplyScalar(dist * zoomFactor).add(target);
    desiredLookAt.copy(target);
    // highlight active button
    if (cameraPresetButtons) {
      cameraPresetButtons.forEach((btn) => {
        const active = btn.dataset.cam === name;
        btn.setAttribute('aria-pressed', String(active));
        btn.classList.toggle('is-active', active);
      });
    }
  };

  const zoomIn = () => { zoomFactor = Math.max(0.6, zoomFactor - 0.12); applyCameraPreset(cameraPreset); };
  const zoomOut = () => { zoomFactor = Math.min(2.0, zoomFactor + 0.12); applyCameraPreset(cameraPreset); };

  /* -------------------------------------------------------- paint UI + state */
  let activePaintId = PAINTS[0].id;
  let swatchButtons = [];
  let activeCaliper = 'red';
  const CALIPER_COLORS = { red: 0xd01420, blue: 0x1d4ed8, black: 0x1a1a1a };
  let carbonOn = true;

  const applyCaliperColor = (name) => {
    activeCaliper = name;
    if (lightMaterials && lightMaterials.caliper) {
      lightMaterials.caliper.color.setHex(CALIPER_COLORS[name] || CALIPER_COLORS.red);
    }
    const btns = Array.from(document.querySelectorAll('#caliper-swatches [data-caliper]'));
    btns.forEach((b) => {
      const active = b.dataset.caliper === name;
      b.classList.toggle('is-active', active);
      b.setAttribute('aria-checked', String(active));
    });
    updateConfigSummary();
  };

  const applyCarbon = (on) => {
    carbonOn = Boolean(on);
    if (lightMaterials && lightMaterials.carbon) {
      // carbon material is on body151; toggle clearcoat for a subtler effect
      lightMaterials.carbon.clearcoat = carbonOn ? 0.45 : 0.1;
      lightMaterials.carbon.roughness = carbonOn ? 0.42 : 0.55;
      lightMaterials.carbon.needsUpdate = true;
    }
    const btn = document.getElementById('carbon-toggle');
    if (btn) {
      btn.setAttribute('aria-pressed', String(carbonOn));
      btn.textContent = carbonOn ? 'Carbon on' : 'Carbon off';
    }
    updateConfigSummary();
  };

  const updateConfigSummary = () => {
    const el = document.getElementById('config-summary-text');
    if (!el) return;
    const paint = PAINTS.find((p) => p.id === activePaintId);
    const caliperName = activeCaliper.charAt(0).toUpperCase() + activeCaliper.slice(1);
    el.textContent = `${paint ? paint.name : ''} · ${caliperName} calipers · ${carbonOn ? 'Carbon' : 'Standard'}`;
  };


  const selectPaint = (id, updateDom = true) => {
    const option = PAINTS.find((p) => p.id === id) || PAINTS[0];
    activePaintId = option.id;
    applyPaint(paint, option);
    if (updateDom) {
      if (paintNameEl) paintNameEl.textContent = option.name;
      updateConfigSummary();
      swatchButtons.forEach((btn) => {
        const selected = btn.dataset.paint === option.id;
        btn.setAttribute('aria-checked', String(selected));
        btn.tabIndex = selected ? 0 : -1;
      });
    }
  };

  if (swatchesEl) {
    swatchesEl.innerHTML = PAINTS.map(
      (p, i) =>
        `<button class="swatch" type="button" role="radio" aria-checked="${i === 0 ? 'true' : 'false'}" aria-label="${p.name}" title="${p.name}" data-paint="${p.id}" tabindex="${i === 0 ? '0' : '-1'}" style="--swatch:${p.swatch}"></button>`
    ).join('');
    swatchButtons = Array.from(swatchesEl.querySelectorAll('.swatch'));

    swatchButtons.forEach((btn, index) => {
      btn.addEventListener('click', () => {
        selectPaint(btn.dataset.paint);
        audio.playTick(0.8);
      });
      btn.addEventListener('keydown', (event) => {
        if (!['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp'].includes(event.key)) return;
        event.preventDefault();
        const dir = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : -1;
        const next = swatchButtons[(index + dir + swatchButtons.length) % swatchButtons.length];
        next.focus();
        selectPaint(next.dataset.paint);
        audio.playTick(0.7);
      });
    });
  }
  // Caliper colour + carbon package controls
  const caliperButtons = Array.from(document.querySelectorAll('#caliper-swatches [data-caliper]'));
  caliperButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      applyCaliperColor(btn.dataset.caliper);
      audio.playTick(0.7);
    });
  });
  const carbonToggle = document.getElementById('carbon-toggle');
  if (carbonToggle) {
    carbonToggle.addEventListener('click', () => {
      applyCarbon(!carbonOn);
      audio.playTick(0.7);
    });
  }
  applyCaliperColor('red');
  applyCarbon(true);

  selectPaint(PAINTS[0].id);

  /* -------------------------------------------------------------- model load */
  const gltfLoader = new GLTFLoader();
  gltfLoader.setMeshoptDecoder(MeshoptDecoder);
  gltfLoader.load(
    CAR_MODEL_URL,
    (gltf) => {
      const model = gltf.scene;
      model.updateMatrixWorld(true);
      removeRearWing(model);

      // Centre the car and rest its tyres on the platform.
      const box = new THREE.Box3().setFromObject(model);
      const size = box.getSize(new THREE.Vector3());
      const center = box.getCenter(new THREE.Vector3());
      const scale = CAR_LENGTH / size.z;
      model.position.set(-center.x, -box.min.y, -center.z);

      const holder = new THREE.Group();
      holder.name = 'M4 Competition detailed model';
      holder.add(model);
      holder.scale.setScalar(scale);

      lightMaterials = upgradeMaterials(model, paint, renderer.capabilities.getMaxAnisotropy());
      car.add(holder);
      applyLights(lightsOn);
      applyCaliperColor(activeCaliper);
      applyCarbon(carbonOn);
      carReady = true;
    },
    (event) => {
      if (loaderLabel && event.total) {
        const percent = Math.min(99, Math.round((event.loaded / event.total) * 100));
        loaderLabel.textContent = `Loading the M4 · ${percent}%`;
      }
    },
    (error) => {
      console.warn('The 3D car model could not be loaded.', error);
      showFallback();
    }
  );

  /* -------------------------------------------------------------- rotation */
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  let rotY = 0.2;
  let velocity = 0;
  let autoSpin = !reduceMotion;
  let dragging = false;
  let lastX = 0;
  let visible = true;
  let failed = false;

  car.rotation.y = rotY;

  const syncAuto = () => {
    if (autoToggle) {
      autoToggle.setAttribute('aria-pressed', String(autoSpin));
      autoToggle.title = autoSpin ? 'Pause automatic 360° rotation' : 'Start automatic 360° rotation';
    }
  };
  syncAuto();

  const stopAuto = () => {
    if (!autoSpin) return;
    autoSpin = false;
    syncAuto();
  };

  const dismissHint = () => {
    if (dragHint) dragHint.classList.add('is-dismissed');
  };

  const startEngineRun = async (mode) => {
    if (engineAnim) return;
    if (!audio.isEnabled()) {
      const ok = await audio.enable();
      if (!ok) {
        if (soundLabel) soundLabel.textContent = 'Audio unavailable';
        if (soundToggle) soundToggle.disabled = true;
        return;
      }
      syncSoundUi(true);
    }
    const duration = ENGINE_DURATION[mode];
    const started = audio.startEngine(mode, (t) => engineProfile(mode, t), duration);
    if (!started) return;
    engineAnim = { mode, startedAt: performance.now(), duration };
    currentRpm = mode === 'start' ? 0 : 900;
    engineToggle.disabled = true;
    engineLabel.textContent = mode === 'start' ? 'Starting…' : 'Revving…';
    if (engineReadout) engineReadout.hidden = false;
    if (rpmFill) rpmFill.style.width = '0%';
    if (rpmValue) rpmValue.textContent = mode === 'start' ? 'Cranking' : '900 rpm';
    stopAuto();
    dismissHint();
  };

  if (lightsToggle) {
    lightsToggle.addEventListener('click', () => {
      applyLights(!lightsOn);
      audio.playTick(0.8);
    });
  }

  if (soundToggle) {
    soundToggle.addEventListener('click', async () => {
      if (audio.isEnabled()) {
        audio.disable();
        syncSoundUi(false);
        resetEngineUi();
        return;
      }
      const ok = await audio.enable();
      if (!ok) {
        if (soundLabel) soundLabel.textContent = 'Audio unavailable';
        soundToggle.disabled = true;
        return;
      }
      syncSoundUi(true);
      audio.playTick(1);
    });
  }

  if (engineToggle) {
    engineToggle.addEventListener('click', () => {
      startEngineRun(engineStarted ? 'rev' : 'start');
    });
  }

  if (autoToggle) {
    autoToggle.addEventListener('click', () => {
      autoSpin = !autoSpin;
      velocity = 0;
      syncAuto();
      audio.playTick(0.6);
      if (autoSpin) dismissHint();
    });
  }

  if (cameraPresetButtons.length) {
    cameraPresetButtons.forEach((btn) => {
      btn.addEventListener('click', () => {
        applyCameraPreset(btn.dataset.cam);
        audio.playTick(0.6);
      });
    });
  }
  if (zoomInBtn) zoomInBtn.addEventListener('click', () => { zoomIn(); audio.playTick(0.5); });
  if (zoomOutBtn) zoomOutBtn.addEventListener('click', () => { zoomOut(); audio.playTick(0.5); });
  if (fullscreenBtn) {
    fullscreenBtn.addEventListener('click', () => {
      if (!document.fullscreenElement) {
        stage.requestFullscreen?.().catch(() => {});
      } else {
        document.exitFullscreen?.();
      }
    });
  }

  // Pinch-to-zoom on touch devices
  let pinchStartDist = 0;
  let pinchStartZoom = 1;
  canvas.addEventListener('touchstart', (e) => {
    if (e.touches.length === 2) {
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      pinchStartDist = Math.hypot(dx, dy);
      pinchStartZoom = zoomFactor;
    }
  }, { passive: true });
  canvas.addEventListener('touchmove', (e) => {
    if (e.touches.length === 2 && pinchStartDist > 0) {
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      const dist = Math.hypot(dx, dy);
      zoomFactor = Math.min(2.0, Math.max(0.6, pinchStartZoom * (pinchStartDist / dist)));
      applyCameraPreset(cameraPreset);
    }
  }, { passive: true });
  canvas.addEventListener('touchend', () => { pinchStartDist = 0; }, { passive: true });

  // Mouse wheel zoom
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    const delta = e.deltaY > 0 ? 0.08 : -0.08;
    zoomFactor = Math.min(2.0, Math.max(0.6, zoomFactor + delta));
    applyCameraPreset(cameraPreset);
  }, { passive: false });

  canvas.addEventListener('pointerdown', (event) => {
    if (event.button !== undefined && event.button !== 0) return;
    dragging = true;
    lastX = event.clientX;
    velocity = 0;
    stopAuto();
    dismissHint();
    canvas.classList.add('is-dragging');
    if (canvas.setPointerCapture) {
      try {
        canvas.setPointerCapture(event.pointerId);
      } catch {
        /* ignore */
      }
    }
  });

  canvas.addEventListener('pointermove', (event) => {
    if (!dragging) return;
    const dx = event.clientX - lastX;
    if (dx === 0) return;
    lastX = event.clientX;
    rotY += dx * 0.0072;
    velocity = dx * 0.0072 * 0.55;
    if (event.cancelable) event.preventDefault();
  });

  const endDrag = (event) => {
    if (!dragging) return;
    dragging = false;
    canvas.classList.remove('is-dragging');
    if (event && canvas.releasePointerCapture && event.pointerId !== undefined) {
      try {
        canvas.releasePointerCapture(event.pointerId);
      } catch {
        /* ignore */
      }
    }
  };

  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);
  canvas.addEventListener('lostpointercapture', () => {
    dragging = false;
    canvas.classList.remove('is-dragging');
  });

  canvas.addEventListener('keydown', (event) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    stopAuto();
    dismissHint();
    velocity = 0;
    rotY += event.key === 'ArrowLeft' ? -0.18 : 0.18;
  });

  canvas.addEventListener('webglcontextlost', (event) => {
    event.preventDefault();
    failed = true;
    showFallback();
  });

  /* ------------------------------------------------------------- sizing + loop */
  const resize = () => {
    const w = stage.clientWidth;
    const h = stage.clientHeight;
    if (!w || !h) return;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(w, h, false);

    const aspect = w / h;
    camera.aspect = aspect;
    let dist = 10.2;
    if (aspect < 1.08) dist *= Math.pow(1.08 / aspect, 0.55);
    else dist *= Math.max(0.9, Math.pow(1.35 / aspect, 0.3));
    dist *= zoomFactor;
    desiredCamPos.copy(camDir).multiplyScalar(dist).add(target);
    desiredLookAt.copy(target);
    camera.position.copy(desiredCamPos);
    camera.lookAt(desiredLookAt);
    camera.updateProjectionMatrix();
  };

  if ('ResizeObserver' in window) {
    new ResizeObserver(resize).observe(stage);
  } else {
    window.addEventListener('resize', resize);
  }
  resize();

  if ('IntersectionObserver' in window) {
    new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          visible = entry.isIntersecting;
        });
      },
      { threshold: 0.01 }
    ).observe(stage);
  }

  let lastTime = performance.now();
  let firstFrame = true;

  const frame = (now) => {
    const dt = Math.min(0.05, Math.max(0, (now - lastTime) / 1000));
    lastTime = now;

    if (!dragging) {
      if (autoSpin) {
        rotY += dt * 0.095;
      } else if (Math.abs(velocity) > 0.00015) {
        rotY += velocity * dt * 60;
        velocity *= Math.pow(0.92, dt * 60);
      } else {
        velocity = 0;
      }
    }

    car.rotation.y = rotY;

    // Smooth camera transitions between presets
    camera.position.lerp(desiredCamPos, 0.08);
    camera.lookAt(desiredLookAt);

    if (engineAnim) {
      const elapsed = (now - engineAnim.startedAt) / 1000;
      if (elapsed >= engineAnim.duration) {
        if (engineAnim.mode === 'start') engineStarted = true;
        engineAnim = null;
        currentRpm = 900;
        engineToggle.disabled = false;
        engineLabel.textContent = 'Rev engine';
        if (engineReadout) engineReadout.hidden = true;
        car.position.y = 0;
        car.rotation.z = 0;
      } else {
        const p = engineProfile(engineAnim.mode, elapsed);
        currentRpm = p.rpm;
        if (p.rpm <= 0) {
          rpmValue.textContent = 'Cranking';
          rpmFill.style.width = '0%';
        } else {
          rpmValue.textContent = `${Math.round(p.rpm / 50) * 50} rpm`;
          rpmFill.style.width = `${(clamp01((p.rpm - 700) / 5900) * 100).toFixed(1)}%`;
        }
        const shake = p.starter > 0 ? 0.002 * p.starter : 0.001 + p.load * 0.0038;
        car.position.y = Math.sin(now * 0.058) * shake + Math.sin(now * 0.113) * shake * 0.5;
        car.rotation.z = Math.sin(now * 0.047) * shake * 0.55;
      }
    } else if (car.position.y !== 0 || car.rotation.z !== 0) {
      car.position.y = 0;
      car.rotation.z = 0;
    }

    if (visible && !failed && !document.hidden) {
      renderer.render(scene, camera);
      if (firstFrame && carReady) {
        firstFrame = false;
        stage.classList.add('is-ready');
        if (loader) loader.setAttribute('aria-hidden', 'true');
      }
    }

    requestAnimationFrame(frame);
  };

  requestAnimationFrame(frame);

  // Small debug/automation API used for previews and studio renders
  window.__showroom = {
    setPaint: (id) => selectPaint(id),
    setRotation: (value) => {
      rotY = value;
      velocity = 0;
      car.rotation.y = value;
    },
    setAutoSpin: (value) => {
      autoSpin = Boolean(value);
      velocity = 0;
      syncAuto();
    },
    setRenderMode: (value) => stage.classList.toggle('is-render-mode', Boolean(value)),
    setLights: (value) => applyLights(value),
    getState: () => ({
      rotY,
      autoSpin,
      paint: activePaintId,
      visible,
      ready: carReady,
      lights: lightsOn,
      sound: audio.isEnabled(),
      engine: engineAnim ? engineAnim.mode : engineStarted ? 'idle' : 'off',
      rpm: currentRpm
    }),
    renderer,
    scene,
    camera,
    car,
    paint,
    audio
  };
}
