import * as THREE from 'three';
import { loadGLB, makePropMaterial } from './world.js';

const MINOR = ['velas', 'escombro', 'ossario', 'urnas'];

// Coloca as 136 peças dos marcadores (world/stage.gd.place_props) como instâncias,
// com os três níveis de detalhe de render/prop_lods.gd escolhidos por distância.
export async function buildProps(scene, shared, markers, extra) {
  const placements = markers.props || [];
  const byAsset = new Map();
  for (const m of placements) {
    const name = (m.asset || m.name).replace(/\.glb$/, '');
    if (!byAsset.has(name)) byAsset.set(name, []);
    byAsset.get(name).push(m);
  }
  const groups = [];
  const tmpQ = new THREE.Quaternion();
  await Promise.all([...byAsset.keys()].map(async (name) => {
    const [g, lod] = await Promise.all([loadGLB(`props/${name}.glb`), loadGLB(`distancia/${name}.glb`).catch(() => null)]);
    const source = [];
    g.scene.updateMatrixWorld(true);
    g.scene.traverse((o) => { if (o.isMesh && !/colonly/i.test(o.name)) source.push(o); });
    const box = new THREE.Box3();
    source.forEach((o) => box.union(o.geometry.boundingBox || (o.geometry.computeBoundingBox(), o.geometry.boundingBox)));
    const span = Math.max(...box.getSize(new THREE.Vector3()).toArray());
    let nearEnd = THREE.MathUtils.clamp(span * 6.5, 15, 46);
    let midEnd = THREE.MathUtils.clamp(span * 15, 38, 105);
    if (name === 'idolo') { nearEnd = 90; midEnd = 150; }
    if (MINOR.includes(name)) { nearEnd *= 0.8; midEnd *= 0.85; }
    const levels = [[]];
    const matFor = new Map();
    for (const o of source) {
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      const mat = makePropMaterial(shared, mats[0], extra, { banner: name === 'estandarte', ownFire: name === 'braseiro' });
      matFor.set(mats[0].name, mat);
      levels[0].push({ geometry: o.geometry, material: mat });
    }
    if (lod) {
      const mid = []; const far = [];
      lod.scene.traverse((o) => {
        if (!o.isMesh) return;
        const mat = matFor.get(o.material.name) || [...matFor.values()][0];
        // UV0 da malha de distância usa o mesmo atlas da peça; sem tangentes, só normais.
        const entry = { geometry: o.geometry, material: mat };
        const owner = o.parent && o.parent.name ? o.parent.name : o.name;
        if (/^medio__/.test(o.name) || /^medio__/.test(owner)) mid.push(entry);
        else far.push(entry);
      });
      if (mid.length) levels.push(mid);
      if (far.length) levels.push(far);
    }
    // Transformações de cada instância.
    const items = placements.filter((m) => (m.asset || m.name).replace(/\.glb$/, '') === name).map((m) => {
      const obj = new THREE.Object3D();
      obj.rotation.order = 'YXZ';
      obj.position.fromArray(m.position);
      obj.rotation.y = m.yaw || 0;
      if (name === 'estandarte' || name === 'urnas' || name.startsWith('adorador_')) {
        const seed = Math.sin(obj.position.x * 0.86 + obj.position.z * 2.4);
        obj.rotation.y += seed * (name === 'urnas' ? 0.23 : 0.13);
        obj.scale.multiplyScalar(1 + seed * 0.055);
      }
      if (m.encaixe === 'PECA_estandarte_05') {
        obj.rotation.set(THREE.MathUtils.degToRad(-91.5), 0.25, 0);
        obj.position.add(new THREE.Vector3(-0.3, 0.06, -0.2));
      }
      if (name === 'estatua_construtor') obj.position.y -= 0.14;
      const s = m.scale ?? 1;
      if (Array.isArray(s)) obj.scale.multiply(new THREE.Vector3(...s)); else obj.scale.multiplyScalar(s);
      obj.updateMatrix();
      const center = box.getCenter(new THREE.Vector3()).applyMatrix4(obj.matrix);
      const radius = box.getSize(new THREE.Vector3()).length() * 0.5 * Math.max(obj.scale.x, obj.scale.y, obj.scale.z);
      return { matrix: obj.matrix.clone(), center, radius, level: 0 };
    });
    const meshes = levels.map((lv) => lv.map(({ geometry, material }) => {
      const im = new THREE.InstancedMesh(geometry, material, items.length);
      im.frustumCulled = false;
      im.count = 0;
      im.name = `${name}`;
      im.userData.asset = name;
      scene.add(im);
      return im;
    }));
    groups.push({ name, items, meshes, nearEnd, midEnd, castShadow: name !== 'idolo' });
  }));
  return groups;
}

const frustum = new THREE.Frustum();
const pm = new THREE.Matrix4();
const sphere = new THREE.Sphere();

// Escolhe o nível de cada instância pela distância à câmera e descarta o que sai do quadro.
export function updateProps(groups, camera, { all = false, forceLevel = -1, shadowPass = false } = {}) {
  pm.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
  frustum.setFromProjectionMatrix(pm);
  const cam = camera.position;
  for (const g of groups) {
    const counts = g.meshes.map(() => 0);
    for (const it of g.items) {
      if (shadowPass && !g.castShadow) continue;
      if (!all) {
        sphere.set(it.center, it.radius);
        if (!frustum.intersectsSphere(sphere)) continue;
      }
      let lvl;
      if (forceLevel >= 0) lvl = Math.min(forceLevel, g.meshes.length - 1);
      else {
        const d = it.center.distanceTo(cam);
        lvl = d < g.nearEnd ? 0 : (d < g.midEnd ? 1 : 2);
        lvl = Math.min(lvl, g.meshes.length - 1);
      }
      const idx = counts[lvl]++;
      for (const im of g.meshes[lvl]) im.setMatrixAt(idx, it.matrix);
    }
    g.meshes.forEach((lv, i) => lv.forEach((im) => {
      im.count = counts[i];
      im.instanceMatrix.needsUpdate = true;
      im.visible = counts[i] > 0;
    }));
  }
}
