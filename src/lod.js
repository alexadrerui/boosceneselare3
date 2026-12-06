// Níveis de detalhe da arquitetura, como o generate_lods=true do importador do Godot:
// cada malha pesada ganha índices simplificados (meshoptimizer, costuras de UV preservadas)
// concatenados no mesmo buffer; por quadro escolhe-se o nível mais leve cujo erro
// geométrico projetado fica abaixo de 1 pixel (mesh_lod_threshold = 1 do original).
import * as THREE from 'three';
import { MeshoptSimplifier } from 'meshoptimizer';

const _p = new THREE.Vector3();

export async function buildArchLods(meshes, { minTris = 600 } = {}) {
  await MeshoptSimplifier.ready;
  const out = [];
  const done = new Map();
  for (const m of meshes) {
    const g = m.geometry;
    if (!g.index || g.index.count / 3 < minTris) continue;
    m.updateWorldMatrix(true, false);
    const box = new THREE.Box3().setFromObject(m);
    const ws = m.matrixWorld.getMaxScaleOnAxis();
    let levels = done.get(g);
    if (!levels) {
      const pa = g.attributes.position;
      const pos = new Float32Array(pa.count * 3);
      for (let i = 0; i < pa.count; i++) { pos[i * 3] = pa.getX(i); pos[i * 3 + 1] = pa.getY(i); pos[i * 3 + 2] = pa.getZ(i); }
      const idx = new Uint32Array(g.index.array);
      // Atributos pesados no erro: normal, UV do lightmap e UV de textura. O modo permissivo
      // deixa colapsar arestas duras e costuras quando o desvio de atributo é pequeno.
      const AS = 7;
      const attr = new Float32Array(pa.count * AS);
      const nA = g.attributes.normal, u0 = g.attributes.uv, u1 = g.attributes.uv1;
      for (let i = 0; i < pa.count; i++) {
        const o = i * AS;
        if (nA) { attr[o] = nA.getX(i); attr[o + 1] = nA.getY(i); attr[o + 2] = nA.getZ(i); }
        if (u1) { attr[o + 3] = u1.getX(i); attr[o + 4] = u1.getY(i); }
        if (u0) { attr[o + 5] = u0.getX(i); attr[o + 6] = u0.getY(i); }
      }
      const W = (window.__lodW || [0.15, 0.15, 0.15, 0.5, 0.5, 0.05, 0.05]);
      const scale = MeshoptSimplifier.getScale(pos, 3);
      const parts = [idx];
      levels = [{ start: 0, count: idx.length, err: 0 }];
      let start = idx.length, last = idx.length;
      for (let k = 1; k <= 5; k++) {
        const target = Math.floor(idx.length / Math.pow(2.5, k) / 3) * 3;
        if (target < 600) break;
        const [res, err] = MeshoptSimplifier.simplifyWithAttributes(idx, pos, 3, attr, AS, W, null, target, 1.0, ['Permissive']);
        if (res.length > last * 0.75) continue;
        parts.push(res);
        levels.push({ start, count: res.length, err: err * scale });
        start += res.length; last = res.length;
      }
      if (levels.length > 1) {
        const all = new Uint32Array(start);
        let o = 0; for (const p of parts) { all.set(p, o); o += p.length; }
        g.setIndex(new THREE.BufferAttribute(all, 1));
        g.setDrawRange(0, levels[0].count);
      }
      done.set(g, levels);
    }
    if (levels.length > 1) out.push({ mesh: m, box, ws, levels });
  }
  return out;
}

// pixelAngle: ângulo de um pixel (2·tan(fov/2)/altura); threshold em pixels.
export function updateArchLods(list, camera, height, threshold = 1, force = -1) {
  const pa = 2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2) / height;
  camera.getWorldPosition(_p);
  let tris = 0;
  for (const e of list) {
    let k = 0;
    if (force >= 0) k = Math.min(force, e.levels.length - 1);
    else {
      const d = Math.max(e.box.distanceToPoint(_p), 0.01);
      const lim = d * pa * threshold;
      for (let j = e.levels.length - 1; j > 0; j--) if (e.levels[j].err * e.ws <= lim) { k = j; break; }
    }
    const l = e.levels[k];
    e.mesh.geometry.setDrawRange(l.start, l.count);
    tris += l.count / 3;
  }
  return tris;
}
