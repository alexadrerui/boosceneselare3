import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { stoneVertex, stoneFragment, propVertex, propFragment } from './shaders/surfaces.js';
import { skyVertex, skyFragment } from './shaders/cosmos.js';
import { waterVertex, waterFragment } from './shaders/water.js';

const A = import.meta.env.BASE_URL + 'assets/';
const gltf = new GLTFLoader();
const texLoader = new THREE.TextureLoader();

export const loadJSON = (p) => fetch(A + p).then((r) => r.json());
export const loadGLB = (p) => gltf.loadAsync(A + p);
export function loadTex(p, { srgb = false, repeat = true, flipY = false, aniso = 8 } = {}) {
  return texLoader.loadAsync(A + p).then((t) => {
    t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.flipY = flipY;
    if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = aniso;
    t.needsUpdate = true;
    return t;
  });
}

export async function loadProbe(shared) {
  const buf = await fetch(A + 'render/irradiancia.bin').then((r) => r.arrayBuffer());
  const dv = new DataView(buf);
  const nx = dv.getUint32(0, true), ny = dv.getUint32(4, true), nz = dv.getUint32(8, true);
  const f = (i) => dv.getFloat32(12 + i * 4, true);
  const lo = new THREE.Vector3(f(0), f(1), f(2));
  const hi = new THREE.Vector3(f(3), f(4), f(5));
  const data = new Uint8Array(buf, 36, nx * ny * nz * 4);
  const tex = new THREE.Data3DTexture(new Uint8Array(data), nx, ny, nz);
  tex.format = THREE.RGBAFormat; tex.type = THREE.UnsignedByteType;
  tex.minFilter = tex.magFilter = THREE.LinearFilter;
  tex.wrapS = tex.wrapT = tex.wrapR = THREE.ClampToEdgeWrapping;
  tex.unpackAlignment = 1; tex.needsUpdate = true;
  const U = shared.uniforms;
  U.uProbe.value = tex; U.uProbeLo.value.copy(lo); U.uProbeSpan.value.copy(hi.clone().sub(lo));
  U.uProbeDim.value.set(nx, ny, nz);
  // Leitura na CPU (probes.gd.at) para tingir o ambiente.
  return { lo, hi, nx, ny, nz, data };
}

function sharedPlus(shared, own) {
  return Object.assign({}, shared.uniforms, own);
}

// Parâmetros por material da arquitetura (surfaces.gd.authored).
function stoneParams(label) {
  const l = label.toLowerCase();
  return {
    uMinRough: l.includes('rocha') ? 0.72 : (l.includes('molhada') ? 0.32 : 0.14),
    uShore: l.includes('molhada') ? 0.70 : 0,
    uFloorWear: l.includes('piso') ? 1 : 0,
    uAlbedoScale: l.includes('pedra_talhada') ? 0.76 : (l.includes('rocha') ? 0.86 : (l.includes('friso') ? 0.88 : 1.0)),
    uMicro: l.includes('rocha') ? 0.72 : ((l.includes('pedra_talhada') || l.includes('molhada') || l.includes('friso')) ? 0.46 : 0),
  };
}

export function makeStoneMaterial(shared, src, extra) {
  const p = stoneParams(src.name || '');
  const m = new THREE.ShaderMaterial({
    vertexShader: stoneVertex,
    fragmentShader: stoneFragment,
    uniforms: sharedPlus(shared, {
      uBase: { value: src.map }, uOrm: { value: src.roughnessMap || src.aoMap }, uNormal: { value: src.normalMap },
      uBedding: { value: extra.bedding }, uStains: { value: extra.stains }, uLightmap: { value: extra.lightmap },
      uLmRect: { value: new THREE.Vector4(0, 0, 1, 1) }, uHasLm: { value: 0 }, uLmSat: { value: +(new URLSearchParams(location.search).get('lms') ?? 0.55) }, uLmGain: { value: +(new URLSearchParams(location.search).get("lmg") || 0.85) }, uDampGain: { value: +(new URLSearchParams(location.search).get('dg') ?? 1) },
      uAuthoredColor: { value: new THREE.Color(1, 1, 1).copy(src.color) },
      uAuthRough: { value: src.roughness ?? 1 }, uAuthMetal: { value: src.metalness ?? 1 },
      uMinRough: { value: p.uMinRough }, uShore: { value: p.uShore }, uFloorWear: { value: p.uFloorWear },
      uAlbedoScale: { value: p.uAlbedoScale }, uMicro: { value: p.uMicro },
      uNormalStrength: { value: src.normalScale ? src.normalScale.x : 1 },
      uWaterline: { value: -0.72 }, uGiGain: { value: 1.75 }, uRimOn: { value: 0 }, uRimGain: { value: 1 }, uDbg: { value: +(new URLSearchParams(location.search).get('dbg') || 0) },
    }),
    defines: extra.hasColor ? { HAS_COLOR: '' } : {},
  });
  m.side = THREE.FrontSide;
  m.name = 'pedra:' + src.name;
  return m;
}

// Tabela de surfaces.gd.dress_props.
function propParams(label) {
  const l = label.toLowerCase();
  const P = { tint: [1, 1, 1], lift: 0, metal: 1, rough: 1, rmin: 0.24, rmax: 0.96, spec: 0.42, norm: 1.05, micro: 0.16,
    mscale: 2.4, refl: 0.5, sky: 0.85, gain: 0.95, wax: [0, 0, 0], waxE: 0, back: 0 };
  if (l.includes('estalagmit')) Object.assign(P, { tint: [0.92, 0.92, 0.94], lift: 0.012, metal: 0, rough: 2.6, rmin: 0.78, rmax: 0.96, spec: 0.2, micro: 0.24, mscale: 1.4, refl: 0.18, sky: 1.35 });
  else if (l.includes('relevo')) Object.assign(P, { tint: [1.22, 1.2, 1.18], lift: 0.022, metal: 0.35, rmin: 0.56, norm: 1.25, micro: 0.12, sky: 0.75, gain: 1.45 });
  else if (l.includes('portal')) Object.assign(P, { tint: [1.18, 1.14, 1.1], lift: 0.02, metal: 0.3, rmin: 0.62, norm: 1.15, micro: 0.18, sky: 0.75, gain: 1.35 });
  else if (l.includes('velas')) Object.assign(P, { tint: [0.84 * 0.62, 0.82 * 0.56, 0.78 * 0.48], metal: 0, rmin: 0.42, rmax: 0.78, spec: 0.26, micro: 0.06, refl: 0.22, sky: 0.55, wax: [0.195, 0.064, 0.012], waxE: 0.16, back: 0 });
  else if (l.includes('braseiro') || l.includes('incensario')) Object.assign(P, { tint: [0.96, 0.94, 0.92], rmin: 0.3, refl: 0.78, sky: 0.65, gain: 1.1 });
  else if (l.includes('adorador') || l.includes('estatua')) Object.assign(P, { tint: [1.06, 1.04, 1.02], lift: 0.008, rmin: 0.46, norm: 1.1, sky: 0.85, gain: 1.15 });
  else if (l.includes('idolo')) Object.assign(P, { tint: [1.04, 1.03, 1.01], lift: 0.01, rmin: 0.6, norm: 1.0, micro: 0.1, mscale: 0.7, sky: 1.25, gain: 1.15 });
  else if (['capitel', 'altar', 'escombro', 'ossario', 'urnas'].some((k) => l.includes(k))) Object.assign(P, { tint: [0.98, 0.97, 0.96], rmin: 0.52, micro: 0.16, sky: 0.95, gain: 1.05 });
  return P;
}

export function makePropMaterial(shared, src, extra, { banner = false, ownFire = false } = {}) {
  const P = propParams(src.name || '');
  const uvMat = new THREE.Matrix3();
  if (src.map) { src.map.updateMatrix(); uvMat.copy(src.map.matrix); }
  const m = new THREE.ShaderMaterial({
    vertexShader: propVertex,
    fragmentShader: propFragment,
    uniforms: sharedPlus(shared, {
      uAlbedo: { value: src.map }, uNormal: { value: src.normalMap }, uOrm: { value: src.roughnessMap || src.aoMap },
      uGrain: { value: extra.bedding }, uUvMat: { value: uvMat },
      uTint: { value: new THREE.Vector3(...P.tint).multiply(new THREE.Vector3(src.color.r, src.color.g, src.color.b)) },
      uLift: { value: P.lift }, uMetalScale: { value: P.metal * (src.metalness ?? 1) }, uRoughScale: { value: P.rough * (src.roughness ?? 1) },
      uRoughMin: { value: P.rmin }, uRoughMax: { value: P.rmax }, uSpecLevel: { value: P.spec }, uNormalStrength: { value: P.norm },
      uMicroStrength: { value: P.micro }, uMicroScale: { value: P.mscale }, uReflGain: { value: P.refl }, uSkyAmbient: { value: P.sky },
      uWaxEmission: { value: new THREE.Vector3(...P.wax) }, uWaxEnergy: { value: P.waxE }, uBacklight: { value: P.back },
      uGiGain: { value: 1.75 * P.gain }, uRimOn: { value: 0 }, uOwnFire: { value: ownFire ? 1 : 0 }, uSway: { value: 0 },
    }),
    defines: banner ? { BANNER: '' } : {},
    side: THREE.DoubleSide,
  });
  m.name = 'peca:' + src.name;
  return m;
}

export function makeCeilingMaterial(shared, galaxy, stars, sky, dome = false) {
  return new THREE.ShaderMaterial({
    defines: dome ? { SKYDOME: '' } : {},
    vertexShader: skyVertex, fragmentShader: skyFragment,
    uniforms: {
      uTime: shared.uniforms.uTime, uPulse: { value: 0 },
      uGalaxy: { value: galaxy }, uStars: { value: stars },
      uSkyCentre: { value: new THREE.Vector3(...sky.centre) }, uSkyAlong: { value: new THREE.Vector3(...sky.along) },
      uSkyPole: { value: new THREE.Vector3(...sky.pole) },
    },
    side: THREE.DoubleSide,
    depthWrite: false,
  });
}

export function makeWaterMaterial(shared, waves, shore, pillars, sky, keyTint, fillTint) {
  const pil = pillars.slice(0, 14);
  while (pil.length < 14) pil.push(new THREE.Vector4(0, 0, 0.01, -900));
  const hearth = [];
  for (let i = 0; i < 6; i++) hearth.push(new THREE.Vector3(0, 1000, 0));
  return new THREE.ShaderMaterial({
    vertexShader: waterVertex, fragmentShader: waterFragment,
    uniforms: sharedPlus(shared, {
      uWaves: { value: waves }, uReflGain: { value: +(new URLSearchParams(location.search).get('wr') ?? 2) }, uShore: { value: shore }, uPillars: { value: pil }, uHearth: { value: hearth },
      uKeyFrom: { value: new THREE.Vector3(...sky.key_direction).normalize() },
      uKeyLight: { value: new THREE.Vector3(...sky.key_color_linear) },
      uFillFrom: { value: new THREE.Vector3(...sky.fill_direction).normalize() },
      uFillLight: { value: new THREE.Vector3(...sky.fill_color_linear) },
      uRimOn: { value: 0 }, uOwnFire: { value: 0 },
    }),
    side: THREE.DoubleSide,
  });
}

// Máscara de fuligem (R) e cera (G) por todo o piso (surfaces.gd.install_grime).
export function buildStains(fogos, props) {
  const W = 256, H = 512;
  const data = new Uint8Array(W * H * 4);
  for (let i = 0; i < W * H; i++) data[i * 4 + 3] = 255;
  const stain = (p, radius, wax) => {
    const sx = 256 / 92, sy = 512 / 216;
    const ax = (p[0] + 46) * sx, ay = (p[2] + 78) * sy;
    const ex = radius * sx, ey = radius * sy;
    for (let y = Math.max(0, Math.floor(ay - ey)); y < Math.min(512, Math.ceil(ay + ey) + 1); y++) {
      for (let x = Math.max(0, Math.floor(ax - ex)); x < Math.min(256, Math.ceil(ax + ex) + 1); x++) {
        const d = Math.hypot((x - ax) / ex, (y - ay) / ey);
        const t = Math.min(1, Math.max(0, (d - 0.16) / (1 - 0.16)));
        const v = 1 - t * t * (3 - 2 * t);
        const o = (y * W + x) * 4 + (wax ? 1 : 0);
        data[o] = Math.max(data[o], Math.round(v * 255));
      }
    }
  };
  for (const f of fogos) stain(f.position, 1.75, false);
  for (const p of props) if ((p.asset || '').includes('velas')) stain(p.position, 0.88, true);
  const t = new THREE.DataTexture(data, W, H);
  t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}
