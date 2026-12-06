import * as THREE from 'three';
import { NFIRE, NSPOT } from './shaders/common.js';

const PI = Math.PI;
export const srgbToLinear = (c) => new THREE.Color().setStyle(c, THREE.SRGBColorSpace); // three guarda linear

// Cor medida do panorama (linear), dessaturada e normalizada ao pico (stage_render.sky_tint).
export function skyTint(rgb, saturation) {
  const g = 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
  const c = rgb.map((v) => g + (v - g) * saturation);
  const peak = Math.max(...c);
  return new THREE.Color(c[0] / peak, c[1] / peak, c[2] / peak); // linear
}

const v3 = (a) => new THREE.Vector3(a[0], a[1], a[2]);

// Todos os uniforms de luz compartilhados por referência entre os materiais.
export function makeShared(sky) {
  const keyDir = v3(sky.key_direction).normalize();
  const fillDir = v3(sky.fill_direction).normalize();
  const keyTint = skyTint(sky.key_color_linear, 0.78);
  const fillTint = skyTint(sky.fill_color_linear, 1.0);
  const firePos = []; const fireCol = [];
  for (let i = 0; i < NFIRE; i++) { firePos.push(new THREE.Vector4(0, -1000, 0, 0.01)); fireCol.push(new THREE.Vector4()); }
  const spotPos = []; const spotDir = []; const spotCol = []; const spotExp = [];
  for (let i = 0; i < NSPOT; i++) { spotPos.push(new THREE.Vector4()); spotDir.push(new THREE.Vector4(0, -1, 0, 1)); spotCol.push(new THREE.Vector4()); spotExp.push(1); }
  const irr = sky.irradiance_cube;
  const order = ['+x', '-x', '+y', '-y', '+z', '-z'];
  return {
    keyDir, fillDir, keyTint, fillTint,
    uniforms: {
      uTime: { value: 0 },
      uKeyDir: { value: keyDir },
      // Light3D.light_color é sRGB no Godot: o renderizador converte para linear.
      uKeyCol: { value: keyTint.clone().convertSRGBToLinear().multiplyScalar(0.5 * PI) },
      uRimDir: { value: fillDir },
      uRimCol: { value: (() => { const q = new URLSearchParams(location.search);
        const c = skyTint(sky.fill_color_linear, +(q.get('rims') ?? 1)).convertSRGBToLinear();
        return c.multiplyScalar(0.34 * PI * +(q.get('rimk') ?? 1.2)); })() },
      uShadow: { value: null },
      uShadowMat: { value: new THREE.Matrix4() },
      uFirePos: { value: firePos },
      uFireCol: { value: fireCol },
      uSpotPos: { value: spotPos },
      uSpotDir: { value: spotDir },
      uSpotCol: { value: spotCol },
      uSpotExp: { value: spotExp },
      uFogCol: { value: srgbToLinear('#16202f') },
      uFogDensity: { value: 0.0064 },
      uFogAerial: { value: 0.25 },
      uSkyRad: { value: null },
      uProbe: { value: null },
      uProbeLo: { value: new THREE.Vector3() },
      uProbeSpan: { value: new THREE.Vector3(1, 1, 1) },
      uProbeDim: { value: new THREE.Vector3(1, 1, 1) },
      uSkyIrr: { value: order.map((k) => new THREE.Vector3(...irr[k])) },
      uBox0: { value: null }, uBox1: { value: null }, uBox2: { value: null }, uBox3: { value: null },
      uBoxOn: { value: 0 },
    },
  };
}

// Braseiros: stage_render.add_hearth / hearth_vigour.
export function buildHearths(fogos) {
  const out = [];
  for (const f of fogos) {
    const p = v3(f.position);
    const small = !!f.small;
    const radius = f.radius ?? 7;
    const intensity = f.intensity ?? (small ? 3.2 : 5.2);
    const label = f.nome || '';
    let vigour;
    if (['PECA_braseiro_03', 'PECA_braseiro_16'].includes(label)) vigour = 0;
    else if (['PECA_braseiro_14', 'PECA_braseiro_05', 'PECA_braseiro_09', 'PECA_braseiro_20'].includes(label)) vigour = 0.42;
    else {
      const s = Math.sin(p.x * 12.9898 + p.z * 78.233) * 43758.5453;
      const noise = s - Math.floor(s);
      vigour = 0.8 + (1.22 - 0.8) * noise;
    }
    const scale = (small ? 0.58 : 1.0) * (0.89 + 0.19 * (Math.sin(p.z * 0.87 + p.x * 4) * 0.5 + 0.5));
    out.push({
      point: p, small, radius, vigour, scale,
      lightPos: p.clone().add(new THREE.Vector3(0, 0.55 * scale, 0)),
      energy: intensity * 2.1 * vigour,
      range: radius * 1.75,
      atten: 1.72,
      color: srgbToLinear('#ffa45e'),
      reflectAt: p.clone().add(new THREE.Vector3(0, 0.65 * scale, 0)),
    });
  }
  return out;
}

export function updateFires(shared, hearths, t) {
  const pos = shared.uniforms.uFirePos.value;
  const col = shared.uniforms.uFireCol.value;
  hearths.forEach((h, i) => {
    if (i >= NFIRE) return;
    const rhythm = t * (9.0 + (i % 5) * 0.38) + i * 7.41;
    const e = h.energy * (0.88 + Math.sin(rhythm) * 0.075 + Math.sin(rhythm * 2.49) * 0.05);
    h.current = e;
    pos[i].set(h.lightPos.x, h.lightPos.y, h.lightPos.z, h.energy > 0 ? h.range : 0.001);
    col[i].set(h.color.r * e * PI, h.color.g * e * PI, h.color.b * e * PI, h.atten);
  });
}

function aim(from, to) { return to.clone().sub(from).normalize(); }

// Spots de tempo real: claraboias, luzes dos marcadores, as duas brechas da abóbada.
// Também devolve os três "véus" do lado leste, que só iluminam a névoa.
export function buildSpots(shared, markers, claraboias, sky) {
  const list = [];
  for (const l of claraboias) {
    list.push({ pos: v3(l.position), dir: aim(v3(l.position), v3(l.target)), range: l.range, angle: l.angle,
      energy: l.energy, color: srgbToLinear(l.color), atten: 0.45, angleExp: 2.3, fog: l.fog, baked: true });
  }
  for (const l of markers.luzes || []) {
    const pos = v3(l.position);
    const target = l.target ? v3(l.target) : pos.clone().add(new THREE.Vector3(0, -1, 0));
    list.push({ pos, dir: aim(pos, target), range: l.range ?? 75, angle: (l.angle ?? 25) * 0.64,
      energy: (l.energy ?? 3) * 1.48, color: srgbToLinear('#bfd7e9'), atten: 0.45, angleExp: 2.3, fog: 0.30, baked: true });
  }
  const fillTint = skyTint(sky.fill_color_linear, 1.0);
  for (const z of (new URLSearchParams(location.search).has('nobreach') ? [] : [59, -4])) {
    const pos = new THREE.Vector3(-21, 38, z + 8);
    list.push({ pos, dir: aim(pos, new THREE.Vector3(10, 32, z - 6)), range: 64, angle: 51, energy: 2.6,
      color: fillTint.clone().convertSRGBToLinear(), atten: 0.6, angleExp: 1.6, fog: 0.08 });
  }
  const U = shared.uniforms;
  list.slice(0, NSPOT).forEach((s, i) => {
    U.uSpotPos.value[i].set(s.pos.x, s.pos.y, s.pos.z, s.range);
    U.uSpotDir.value[i].set(s.dir.x, s.dir.y, s.dir.z, Math.cos(THREE.MathUtils.degToRad(s.angle)));
    U.uSpotCol.value[i].set(s.color.r * s.energy * PI, s.color.g * s.energy * PI, s.color.b * s.energy * PI, s.atten);
    U.uSpotExp.value[i] = s.baked ? -s.angleExp : s.angleExp;
  });
  const cool = skyTint(sky.fill_color_linear, 0.75);
  const veilCol = cool.clone().lerp(new THREE.Color().setRGB(0x9a / 255, 0xa3 / 255, 0xad / 255, THREE.LinearSRGBColorSpace), 0.5).convertSRGBToLinear();
  const veils = [78, 34, -10].map((z) => {
    const pos = new THREE.Vector3(27, 44, z);
    return { pos, dir: aim(pos, new THREE.Vector3(31, -1, z - 9)), range: 62, angle: 50, energy: 1,
      color: veilCol.clone(), atten: 0.5, angleExp: 1.4, fog: 8 };
  });
  return { spots: list, veils };
}
