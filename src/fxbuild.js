import * as THREE from 'three';
import * as S from './shaders/fx.js';

const add = { transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide };

export function buildFires(scene, shared, hearths, turb, relief) {
  const T = shared.uniforms.uTime;
  const fog = shared.uniforms.uFogDensity;
  // Línguas de fogo: três cartões cruzados por braseiro aceso.
  const lit = hearths.filter((h) => h.vigour > 0);
  const flameMat = new THREE.ShaderMaterial({ vertexShader: S.flameVertex, fragmentShader: S.flameFragment,
    uniforms: { uTime: T, uTurb: { value: turb }, uFogDensity: fog, uLateDepth: { value: null }, uLateRes: { value: new THREE.Vector2(1, 1) } }, ...add });
  const quad = new THREE.PlaneGeometry(1, 1);
  const flames = new THREE.InstancedMesh(quad, flameMat, lit.length * 3);
  const o = new THREE.Object3D();
  let k = 0;
  for (const h of lit) {
    const burn = Math.sqrt(h.vigour);
    const w = 1.05 * h.scale * THREE.MathUtils.lerp(0.7, 1, burn);
    const ht = 1.42 * h.scale * burn;
    for (let i = 0; i < 3; i++) {
      o.position.copy(h.point).add(new THREE.Vector3(0, ht * 0.5 - 0.06 * h.scale, 0));
      o.rotation.set(0, i * Math.PI / 3 + 0.34 + h.point.z, 0);
      o.scale.set(w, ht, 1);
      o.updateMatrix();
      flames.setMatrixAt(k++, o.matrix);
    }
  }
  flames.frustumCulled = false; flames.renderOrder = 10;
  scene.add(flames);

  // Fumaça: coluna alta nos fogos fortes, fio fino nos que morrem.
  const smokeMat = new THREE.ShaderMaterial({ vertexShader: S.smokeVertex, fragmentShader: S.smokeFragment,
    uniforms: { uTime: T, uTurb: { value: relief }, uFogDensity: fog },
    transparent: true, depthWrite: false, side: THREE.DoubleSide,
    blending: THREE.CustomBlending, blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneMinusSrcAlphaFactor });
  const smokeQuad = new THREE.PlaneGeometry(2.3, 6.4);
  const smokes = new THREE.InstancedMesh(smokeQuad, smokeMat, hearths.length);
  k = 0;
  for (const h of hearths) {
    o.rotation.set(0, 0, 0);
    if (h.vigour >= 0.6) {
      o.position.copy(h.point).add(new THREE.Vector3(0, (6.4 * 0.5 + 0.55) * h.scale, 0));
      o.scale.setScalar(h.scale);
    } else {
      o.position.copy(h.point).add(new THREE.Vector3(0, (6.4 * 0.5 * 0.62 + 0.05) * h.scale, 0));
      o.scale.set(0.55 * h.scale, 0.62 * h.scale, h.scale);
    }
    o.updateMatrix();
    smokes.setMatrixAt(k++, o.matrix);
  }
  smokes.count = k; smokes.frustumCulled = false; smokes.renderOrder = 12;
  scene.add(smokes);

  // Brasas que sobem do fogo.
  const seeds = []; const origins = [];
  let rng = 4903;
  const rand = () => { rng = (rng * 16807) % 2147483647; return rng / 2147483647; };
  for (const h of lit) {
    const n = Math.round((h.small ? 11 : 24) * Math.sqrt(h.vigour));
    for (let i = 0; i < n; i++) {
      seeds.push(rand(), rand(), rand(), rand());
      origins.push(h.point.x, h.point.y + 0.22 * h.scale, h.point.z, h.scale);
    }
  }
  const eg = new THREE.InstancedBufferGeometry();
  eg.index = quad.index; eg.attributes.position = quad.attributes.position; eg.attributes.uv = quad.attributes.uv;
  eg.setAttribute('aSeed', new THREE.InstancedBufferAttribute(new Float32Array(seeds), 4));
  eg.setAttribute('aHearth', new THREE.InstancedBufferAttribute(new Float32Array(origins), 4));
  eg.instanceCount = seeds.length / 4;
  const embers = new THREE.Mesh(eg, new THREE.ShaderMaterial({ vertexShader: S.emberVertex, fragmentShader: S.emberFragment,
    uniforms: { uTime: T, uFogDensity: fog }, ...add }));
  embers.frustumCulled = false; embers.renderOrder = 11;
  scene.add(embers);

  // Carvão: 96 pedaços por braseiro.
  const coalGeo = makeCoalGeometry();
  const coalPer = 96;
  const coals = new THREE.InstancedMesh(coalGeo, new THREE.ShaderMaterial({ vertexShader: S.coalVertex, fragmentShader: S.coalFragment,
    uniforms: { uTime: T, uRelief: { value: relief }, uFogDensity: fog } }), hearths.length * coalPer);
  const heat = new Float32Array(hearths.length * coalPer);
  rng = 4903;
  const local = [];
  for (let i = 0; i < coalPer; i++) {
    const rho = Math.sqrt((i + 0.5) / coalPer) * 0.4; const a = i * 2.399963;
    const at = new THREE.Vector3(Math.cos(a) * rho, 0.055 * (1 - rho * rho * 5) + (rand() * 0.032 - 0.01), Math.sin(a) * rho);
    const e = new THREE.Euler(rand() * 1.8 - 0.9, a * 1.7, rand() * 1.8 - 0.9);
    const size = (0.55 + rand() * 0.9) * (i % 7 === 0 ? 1.25 : 1);
    local.push(new THREE.Matrix4().compose(at, new THREE.Quaternion().setFromEuler(e), new THREE.Vector3(size, size, size)));
  }
  k = 0;
  hearths.forEach((h) => {
    const base = new THREE.Matrix4().compose(h.point.clone().add(new THREE.Vector3(0, -0.049 * h.scale, 0)),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(0, h.point.x * 1.7 + h.point.z * 0.61, 0)), new THREE.Vector3(h.scale, h.scale, h.scale));
    const hv = h.vigour <= 0 ? 0.16 : THREE.MathUtils.lerp(0.55, 1, Math.min(1, h.vigour));
    for (const l of local) { coals.setMatrixAt(k, base.clone().multiply(l)); heat[k] = hv; k++; }
  });
  coalGeo.setAttribute('aHeat', new THREE.InstancedBufferAttribute(heat, 1));
  coals.frustumCulled = false;
  scene.add(coals);
  return { flames, smokes, embers, coals };
}

function makeCoalGeometry() {
  let rng = 4903;
  const rand = () => { rng = (rng * 16807) % 2147483647; return rng / 2147483647; };
  const corners = [];
  for (let c = 0; c < 8; c++) {
    const s = [c & 1 ? 1 : -1, c & 2 ? 1 : -1, c & 4 ? 1 : -1];
    corners.push(new THREE.Vector3(s[0] * 0.048 * (0.55 + rand() * 0.7), s[1] * 0.032 * (0.55 + rand() * 0.75), s[2] * 0.04 * (0.55 + rand() * 0.7)));
  }
  const pos = [];
  for (const q of [[0, 2, 3, 1], [4, 5, 7, 6], [0, 1, 5, 4], [2, 6, 7, 3], [0, 4, 6, 2], [1, 3, 7, 5]]) {
    for (const i of [0, 1, 2, 0, 2, 3]) pos.push(...corners[q[i]].toArray());
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
}

// Pavios acesos sobre cada monte de velas (render/votives.gd + texturas/pavios.json).
export function buildWicks(scene, shared, props, wicks) {
  const piles = props.filter((p) => (p.asset || '').includes('velas'));
  const geo = new THREE.SphereGeometry(0.021, 6, 3);
  geo.scale(1, 0.095 / 0.042, 1);
  const mat = new THREE.ShaderMaterial({ vertexShader: S.wickVertex, fragmentShader: S.wickFragment, uniforms: { uTime: shared.uniforms.uTime } });
  const im = new THREE.InstancedMesh(geo, mat, piles.length * wicks.length);
  const o = new THREE.Object3D();
  let k = 0;
  for (const p of piles) {
    const base = new THREE.Object3D();
    base.position.fromArray(p.position); base.rotation.y = p.yaw || 0;
    const s = p.scale ?? 1; Array.isArray(s) ? base.scale.set(...s) : base.scale.setScalar(s);
    base.updateMatrix();
    for (const w of wicks) {
      o.position.set(w[0], w[1] + 0.042, w[2]);
      o.updateMatrix();
      im.setMatrixAt(k++, base.matrix.clone().multiply(o.matrix));
    }
  }
  im.frustumCulled = false;
  scene.add(im);
  return im;
}

// Fachos que descem do núcleo da galáxia (stage_render.add_atmosphere).
export const SHAFTS = [
  [[-8, -1, 76], 8.5, 0.20, 0.30],
  [[9, -1, 51], 7.5, 0.17, 0.10],
  [[-11, -1, 29], 9.0, 0.20, 0.35],
  [[4, 0, 4], 13.0, 0.21, 0.0],
  [[-15, 0, -18], 9.0, 0.19, 0.15],
  [[7, 8, -45], 11.0, 0.26, 0.0],
];

export function shaftGeometry(keyDir, warm, cool) {
  return SHAFTS.map(([f, r, energy, coolShare]) => {
    const foot = new THREE.Vector3(...f);
    const opening = foot.clone().add(keyDir.clone().multiplyScalar((54 - foot.y) / keyDir.y));
    const axis = opening.clone().sub(foot);
    const center = opening.clone().add(foot).multiplyScalar(0.5);
    // uniform source_color no original: a mistura é feita nos valores crus e convertida para linear.
    const tint = warm.clone().lerp(cool, coolShare).convertSRGBToLinear();
    return { foot, radius: r, energy, axis, center, tint };
  });
}

export function buildShaftSlices(scene, shared, shafts, dust) {
  const geo = new THREE.PlaneGeometry(1, 1);
  for (const s of shafts) {
    const m = new THREE.Mesh(geo, new THREE.ShaderMaterial({
      vertexShader: S.shaftVertex, fragmentShader: S.shaftFragment,
      uniforms: { uCenter: { value: s.center }, uAxis: { value: s.axis }, uWidth: { value: 2 * s.radius },
        uTint: { value: s.tint }, uDust: { value: dust }, uTime: shared.uniforms.uTime, uGain: { value: 1.0 },
        uFogDensity: shared.uniforms.uFogDensity },
      ...add,
    }));
    m.frustumCulled = false; m.renderOrder = 5;
    scene.add(m);
  }
}

export function buildDust(scene, shared, shafts, tint) {
  const n = 3200;
  const quad = new THREE.PlaneGeometry(1, 1);
  const g = new THREE.InstancedBufferGeometry();
  g.index = quad.index; g.attributes.position = quad.attributes.position; g.attributes.uv = quad.attributes.uv;
  const seeds = new Float32Array(n * 4);
  let rng = 9127;
  for (let i = 0; i < n * 4; i++) { rng = (rng * 16807) % 2147483647; seeds[i] = rng / 2147483647; }
  g.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seeds, 4));
  g.instanceCount = n;
  const feet = shafts.map((s) => new THREE.Vector4(s.foot.x, s.foot.y, s.foot.z, s.radius));
  const axes = shafts.map((s) => s.axis.clone().normalize());
  const m = new THREE.Mesh(g, new THREE.ShaderMaterial({ vertexShader: S.dustVertex, fragmentShader: S.dustFragment,
    uniforms: { uTime: shared.uniforms.uTime, uBeamFoot: { value: feet }, uBeamAxis: { value: axes }, uBeamTint: { value: tint } }, ...add }));
  m.frustumCulled = false; m.renderOrder = 6;
  scene.add(m);
  return m;
}
