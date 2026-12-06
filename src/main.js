import * as THREE from 'three';
import { makeShared, buildHearths, updateFires, buildSpots, skyTint } from './lighting.js';
import { loadJSON, loadGLB, loadTex, loadProbe, makeStoneMaterial, makeCeilingMaterial, makeWaterMaterial, buildStains } from './world.js';
import { buildProps, updateProps } from './props.js';
import { buildFires, buildWicks, shaftGeometry, buildShaftSlices, buildDust } from './fxbuild.js';
import { Pipeline, PREPASS_LAYER, PREPASS_LAYER_2SIDED, LATE_FX_LAYER } from './pipeline.js';
import { buildArchLods, updateArchLods } from './lod.js';
import { ROUTE_START, ROUTE_SECONDS, RATE, commandAt } from './route.js';
import { GpuTimer } from './perf.js';

const params = new URLSearchParams(location.search);
const MODE = params.get('mode') || 'play';
// Pesos da luz na névoa, calibrados contra as referências (o Godot integra froxels; aqui é raymarch).
const KK = +(params.get('kk') || 1.1), KF = +(params.get('kf') || 1.6), KS = +(params.get('ks') || 1); // play | capture | perf
const PI = Math.PI;

const canvas = document.createElement('canvas');
document.body.prepend(canvas);
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', stencil: false, alpha: false, preserveDrawingBuffer: MODE === 'capture' });
renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
renderer.toneMapping = THREE.NoToneMapping;
renderer.autoClear = true;
renderer.setPixelRatio(1);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(64, 16 / 9, 0.08, 400);
camera.rotation.order = 'YXZ';

const state = { yaw: 0, pitch: 0, pos: new THREE.Vector3(), time: 0, step: 0 };

// Tela de início: barra de carregamento por etapas.
const loadingEl = document.getElementById('loading');
function progress(f, text) {
  const bar = document.getElementById('bar-fill'); if (bar) bar.style.width = Math.round(f * 100) + '%';
  const t = document.getElementById('loading-text'); if (t && text) t.textContent = text;
}

async function main() {
  const [markersRaw, sky, lmManifest, claraboias, wicks] = await Promise.all([
    loadJSON('cenario/marcadores.json'), loadJSON('render/ceu.json'), loadJSON('render/lightmaps.json'),
    loadJSON('render/claraboias.json'), loadJSON('render/pavios.json'),
  ]);
  progress(0.08, 'Acendendo os braseiros…');
  const markers = markersRaw.markers || markersRaw;
  const shared = makeShared(sky);
  const [galaxy, stars, bedding, waves, shore, lightmap, smokeTex] = await Promise.all([
    loadTex('render/galaxia.jpg', { srgb: true, aniso: 4 }), loadTex('render/estrelas.png', { srgb: true, aniso: 4 }),
    loadTex('render/estrato.png'), loadTex('render/ondas.png'), loadTex('render/margens.png', { repeat: false }),
    loadTex('render/lightmap_0.png', { repeat: false, aniso: 1, srgb: !params.has('lmlin') }), loadTex('render/fumo.png'),
  ]);
  for (const t of [galaxy, stars]) { t.wrapT = THREE.ClampToEdgeWrapping; }
  lightmap.generateMipmaps = false; lightmap.minFilter = THREE.LinearFilter;
  shore.generateMipmaps = false; shore.minFilter = THREE.LinearFilter;
  await loadProbe(shared);
  const stains = buildStains(markers.fogos, markers.props);
  const extra = { bedding, stains, lightmap };

  // ---------- arquitetura ----------
  progress(0.22, 'Erguendo a nave…');
  const temple = await loadGLB('cenario/templo.glb');
  const root = temple.scene;
  root.updateMatrixWorld(true);
  const pillars = [];
  const meshes = [];
  root.traverse((o) => { if (o.isMesh) meshes.push(o); });
  // Nome do nó glTF dono da malha (o GLTFLoader batiza primitivas com o nome da *mesh*,
  // que pode coincidir com o de outro nó): sobe até o objeto associado a um índice de nó.
  const gltfNodes = temple.parser.json.nodes;
  const nodeName = (o) => {
    for (let p = o; p; p = p.parent) {
      const a = temple.parser.associations.get(p);
      if (a && a.nodes !== undefined) return gltfNodes[a.nodes].name || p.name;
    }
    return o.name;
  };
  const ownerName = (o) => { const n = nodeName(o); return lmManifest.users[n] ? n : null; };
  const ceiling = makeCeilingMaterial(shared, galaxy, stars, sky);
  let water = null;
  const stoneCache = new Map();
  const stoneShared = new Map();
  const geoUsers = new Map();
  for (const o of meshes) geoUsers.set(o.geometry, (geoUsers.get(o.geometry) || 0) + 1);
  for (const o of meshes) {
    const label = nodeName(o);
    if (/colonly/i.test(label) || /colonly/i.test(o.name)) { o.visible = false; o.userData.collision = true; continue; }
    const lower = label.toLowerCase();
    const bounds = new THREE.Box3().setFromObject(o);
    // fog_disabled no original: o teto não escreve profundidade, a névoa o trata como céu.
    if (lower.startsWith('teto_nebulosa')) { o.material = ceiling; o.renderOrder = +(params.get('tetoro') ?? -1); continue; }
    if (lower === 'agua' || lower.startsWith('agua_')) { water = o; continue; }
    if (lower.startsWith('pilar_') && pillars.length < 14) {
      const c = bounds.getCenter(new THREE.Vector3());
      pillars.push(new THREE.Vector4(c.x, c.z, 2.5, bounds.max.y));
    }
    const src = o.material;
    const key = ownerName(o);
    const hasColor = !!o.geometry.attributes.color;
    const rim = bounds.getCenter(new THREE.Vector3()).y > 15 ? 1 : 0;
    // O retângulo do lightmap vai para o próprio uv1: assim peças com o mesmo material de
    // origem dividem um único material (troca de material custa caro no ANGLE/D3D11).
    if (key) {
      const r = lmManifest.users[key];
      if (geoUsers.get(o.geometry) > 1) o.geometry = o.geometry.clone();
      const a = o.geometry.attributes.uv1;
      const f = new Float32Array(a.count * 2);
      for (let i = 0; i < a.count; i++) { f[i * 2] = a.getX(i) * r[3] + r[1]; f[i * 2 + 1] = a.getY(i) * r[3] + r[2]; }
      o.geometry.setAttribute('uv1', new THREE.BufferAttribute(f, 2));
    }
    // Rocha_da_entrada: o lightmap dela vem claro no atlas, mas no Godot a parede sai escura, em faixas
    // de sombra da luz principal; com o lightmap zerado ela bate com a referência (portal e fim da volta).
    const lmOff = key === 'Rocha_da_entrada' && !params.has('entlm');
    const mk = `${src.uuid}|${hasColor}|${key ? 1 : 0}|${rim}|${lmOff}`;
    let m = stoneShared.get(mk);
    if (!m) {
      m = makeStoneMaterial(shared, src, { ...extra, hasColor });
      m.uniforms.uHasLm.value = key ? 1 : 0;
      const isRock = /rocha/i.test(src.name || '');
      m.uniforms.uRimOn.value = rim ? (isRock ? +(params.get('rimrock') ?? 0.45) : +(params.get('rimsat') ?? 0.3)) : 0;
      m.uniforms.uRimGain.value = isRock ? +(params.get('rockgain') ?? 2) : 1;
      if (isRock) m.uniforms.uLmGain.value *= +(params.get('rocklm') ?? 2);
      if (lmOff) m.uniforms.uLmGain.value = 0;
      stoneShared.set(mk, m);
    }
    o.material = m;
    stoneCache.set(o, m);
  }
  if (params.has('onemat')) { const m0 = [...stoneCache.values()][0]; for (const o of stoneCache.keys()) o.material = m0; }
  scene.add(root);
  if (params.has('lodw')) window.__lodW = params.get('lodw').split(',').map(Number);
  const archLods = params.has('nolod') ? [] : await buildArchLods([...stoneCache.keys()]);
  const lodPx = +(params.get('lodpx') || 1);
  // Céu atrás de tudo (sky.gdshader, firmament(EYEDIR)).
  const dome = new THREE.Mesh(new THREE.SphereGeometry(350, 64, 32), makeCeilingMaterial(shared, galaxy, stars, sky, true));
  dome.material.side = THREE.BackSide; dome.material.depthWrite = false; dome.renderOrder = -2; dome.frustumCulled = false;
  // O céu do domo é estático: assado uma vez num cubemap HDR de 2048, o domo só o lê.
  if (!params.has('nobake')) {
    const cubeRT = new THREE.WebGLCubeRenderTarget(2048, { type: THREE.HalfFloatType, generateMipmaps: false, minFilter: THREE.LinearFilter });
    const tmp = new THREE.Scene(); tmp.add(dome);
    new THREE.CubeCamera(1, 1000, cubeRT).update(renderer, tmp);
    dome.material = new THREE.ShaderMaterial({
      uniforms: { uSky: { value: cubeRT.texture } },
      vertexShader: 'varying vec3 vDir; void main(){ vDir=position; gl_Position=projectionMatrix*viewMatrix*vec4(position+cameraPosition,1.); gl_Position.z=gl_Position.w*0.99999; }',
      fragmentShader: 'uniform samplerCube uSky; varying vec3 vDir; void main(){ gl_FragColor=vec4(textureLod(uSky,vDir,0.).rgb,1.); }',
      side: THREE.BackSide, depthWrite: false,
    });
    dome.geometry.dispose(); dome.geometry = new THREE.SphereGeometry(100, 48, 24);
  }
  scene.add(dome);
  const waterMat = makeWaterMaterial(shared, waves, shore, pillars, sky, shared.keyTint, shared.fillTint);
  if (water) { water.material = waterMat; water.renderOrder = 1; }

  // Vedação da rocha atrás do portal (stage_render.seal_portal_backing).
  if (!params.has('noseal')) {
    const rock = [...stoneCache.values()].find((m) => m.name.includes('rocha'));
    if (rock) {
      const seal = makeStoneMaterial(shared, { name: 'M_rocha', map: rock.uniforms.uBase.value, roughnessMap: rock.uniforms.uOrm.value,
        normalMap: rock.uniforms.uNormal.value, color: new THREE.Color(1, 1, 1), roughness: 1, metalness: 1 }, extra);
      seal.uniforms.uAlbedoScale.value = 0.52;
      // Recuada e com polygonOffset: onde a rocha existe ela sempre ganha (sem z-fighting); a placa só fecha os vãos.
      seal.polygonOffset = true; seal.polygonOffsetFactor = 2; seal.polygonOffsetUnits = 8;
      // o lintel cobre o alto das laterais: fica 4 cm atrás delas para não disputarem a profundidade
      const sz = 95.55 + +(params.get('sealz') ?? 0.12);
      for (const [p, s] of [[[-4.4, 5.2, sz], [4.1, 13]], [[4.4, 5.2, sz], [4.1, 13]], [[0, 9, sz + 0.04], [12.8, 7.2]]]) {
        const q = new THREE.Mesh(new THREE.PlaneGeometry(s[0], s[1]), seal);
        q.position.set(...p); q.rotation.y = PI;
        scene.add(q);
      }
    }
  }

  // ---------- luzes ----------
  const hearths = buildHearths(markers.fogos);
  updateFires(shared, hearths, 0);
  const { spots, veils } = buildSpots(shared, markers, claraboias, sky);

  // ---------- peças ----------
  progress(0.5, 'Trazendo as peças…');
  const props = await buildProps(scene, shared, markers, extra);

  // ---------- fogo e atmosfera ----------
  const warm = skyTint(sky.key_color_linear, 0.85);
  const cool = skyTint(sky.fill_color_linear, 0.75);
  const fx = buildFires(scene, shared, hearths, bedding, bedding);
  const wickMesh = buildWicks(scene, shared, markers.props, wicks);
  const shafts = shaftGeometry(shared.keyDir, warm, cool);
  buildShaftSlices(scene, shared, shafts, bedding);
  const dust = buildDust(scene, shared, shafts, warm.clone().convertSRGBToLinear());

  // ---------- pipeline ----------
  progress(0.65, 'Assando sombras e reflexos…');
  const pipe = new Pipeline(renderer, shared, { samples: params.has('msaa') ? +params.get('msaa') : 4, volScale: +(params.get('vs') || 0.333) });
  pipe.volSigma = params.has('vsig') ? +params.get('vsig') : 6;
  pipe.buildSkyRadiance(galaxy, sky);
  // Sombra: cascas simplificadas da arquitetura + peças (o ídolo não projeta, como no original).
  const cascas = await loadGLB('cascas.glb');
  const shadowScene = new THREE.Scene();
  shadowScene.add(cascas.scene);
  const casters = new Set();
  cascas.scene.traverse((o) => { if (o.isMesh) casters.add(o); });
  updateProps(props, camera, { all: true, forceLevel: 0, shadowPass: true });
  for (const g of props) for (const lv of g.meshes) for (const im of lv) { casters.add(im); }
  const moved = [];
  for (const g of props) for (const lv of g.meshes) for (const im of lv) { moved.push([im, im.parent]); shadowScene.add(im); }
  pipe.buildStaticShadow(shadowScene, shared.keyDir, casters);
  for (const [im, parent] of moved) parent.add(im);

  let vol = null;
  // Reflexos em caixa: captura a cena sem a água e sem os efeitos aditivos.
  const fxObjs = [fx.flames, fx.smokes, fx.embers, dust, ...scene.children.filter((c) => c.renderOrder === 5)];
  pipe.buildReflectionProbes(scene, [water, ...fxObjs].filter(Boolean), (p) => {
    const tmp = camera.clone(); tmp.position.copy(p); tmp.updateMatrixWorld();
    updateProps(props, tmp, { all: true });
    setNearest(p);
  });

  // ---------- volumétrico: luzes e volumes ----------
  vol = {
    uFirePos: { value: Array.from({ length: 8 }, () => new THREE.Vector4(0, -1000, 0, 0.01)) },
    uFireCol: { value: Array.from({ length: 8 }, () => new THREE.Vector4()) },
    uSpotPos: { value: [] }, uSpotDir: { value: [] }, uSpotCol: { value: [] }, uSpotExp: { value: [] },
    uKeyCol: { value: shared.keyTint.clone().convertSRGBToLinear().multiplyScalar(0.5 * PI * 0.84 * KK) },
    uShaftFoot: { value: shafts.map((s) => new THREE.Vector4(s.foot.x, s.foot.y, s.foot.z, s.radius)) },
    uShaftAxis: { value: shafts.map((s) => { const n = s.axis.clone().normalize(); return new THREE.Vector4(n.x, n.y, n.z, s.axis.length()); }) },
    uShaftTint: { value: shafts.map((s) => new THREE.Vector3(s.tint.r, s.tint.g, s.tint.b)) },
    uShaftCenter: { value: shafts.map((s) => s.center) },
    uShaftEnergy: { value: shafts.map((s) => s.energy) },
    uDrift: { value: bedding },
    uWaterY: { value: -0.72 },
    uMistTint: { value: v3c(cool.clone().lerp(rawHex(parseInt(params.get('mist') || '9a958e', 16)), +(params.get('mistk') ?? 0.85)).convertSRGBToLinear()) },
    uHazeTint: { value: v3c(new THREE.Color().setStyle('#7c8ea3', THREE.SRGBColorSpace)) },
    uCurtainTint: { value: v3c(cool.clone().lerp(rawHex(parseInt(params.get('mist') || '9a958e', 16)), +(params.get('curtk') ?? 0.75)).convertSRGBToLinear()) },
    uAlbedo: { value: v3c(new THREE.Color().setStyle('#8794a3', THREE.SRGBColorSpace)) },
    uDensity: { value: 0.0052 }, uAniso: { value: 0.62 }, uMaxDist: { value: 168 },
    uShaftGain: { value: +(params.get('sg') ?? 0.5) }, uMistGlow: { value: 0.11 * +(params.get('mg') ?? 0.15) },
    uAmbient: { value: new THREE.Vector3(0.022, 0.02, 0.019).multiplyScalar(+(params.get('amb') ?? 0.5)) },
  };
  const allSpots = [...spots, ...veils];
  console.log('SPOTS', JSON.stringify(allSpots.map((s) => [s.pos.toArray().map(Math.round), s.fog, s.energy])));
  for (let i = 0; i < 12; i++) {
    const s0 = allSpots[i];
    const s = params.has('spotmask') && !((+params.get('spotmask') >> i) & 1) ? null : s0;
    if (!s) { vol.uSpotPos.value.push(new THREE.Vector4()); vol.uSpotDir.value.push(new THREE.Vector4(0, -1, 0, 1)); vol.uSpotCol.value.push(new THREE.Vector4()); vol.uSpotExp.value.push(1); continue; }
    // Cones estreitos: na grade de froxels do Godot eles se espalham numa bruma larga.
    // Aqui o cone da névoa é alargado, com a energia reescalada pelo ângulo sólido.
    const wide = +(params.get('swide') ?? 1.7);
    const a0 = THREE.MathUtils.degToRad(s.angle);
    const a1 = s.angle < 40 ? Math.min(THREE.MathUtils.degToRad(70), a0 * wide) : a0;
    const e = s.energy * PI * s.fog * KS * (1 - Math.cos(a0)) / (1 - Math.cos(a1)) * (s.fog >= 8 ? +(params.get('vf') ?? 0.8) : 1);
    vol.uSpotPos.value.push(new THREE.Vector4(s.pos.x, s.pos.y, s.pos.z, s.range));
    vol.uSpotDir.value.push(new THREE.Vector4(s.dir.x, s.dir.y, s.dir.z, Math.cos(a1)));
    vol.uSpotCol.value.push(new THREE.Vector4(s.color.r * e, s.color.g * e, s.color.b * e, s.atten));
    vol.uSpotExp.value.push(s.angleExp);
  }
  progress(0.85, 'Espalhando a névoa…');
  pipe.buildPasses(vol);
  // Chamas depois da névoa (ver LATE_FX_LAYER): senão a névoa do fundo as apaga em faixas.
  if (!params.has('noLate')) {
    pipe.lateFx = true;
    fx.flames.layers.set(LATE_FX_LAYER);
    fx.flames.material.uniforms.uLateDepth = pipe.lateDepth;
    fx.flames.material.uniforms.uLateRes = pipe.lateRes;
    fx.flames.material.depthTest = false;
  }
  if (params.has('hide') && params.get('hide').includes('props')) for (const g of props) for (const lv of g.meshes) for (const im of lv) im.layers.disable(0);
  if (params.has('hide')) {
    const what = params.get('hide').split(',');
    scene.traverse((o) => {
      if (what.includes('fx') && o.renderOrder >= 5 && o.renderOrder <= 12) o.visible = false;
      if (what.includes('o' + o.renderOrder) && o.renderOrder > 0) o.visible = false;

      if (what.includes('arch') && stoneCache.has(o)) o.visible = false;
      if (what.includes('water') && o === water) o.visible = false;
      if (what.includes('teto') && o.material === ceiling) o.visible = false;
      if (what.includes('ceu') && o === dome) o.visible = false;
      if (params.has('hidename') && stoneCache.has(o) && nodeName(o).startsWith(params.get('hidename'))) o.visible = false;
    });
  }
  pipe.noVol = params.has('novol') || params.has('nofog');
  pipe.prepass = !params.has('noprepass');
  for (const o of stoneCache.keys()) if (o.material.side === THREE.FrontSide) o.layers.enable(PREPASS_LAYER);
  for (const g of props) for (const lv of g.meshes) for (const im of lv) {
    if (im.material.defines && 'BANNER' in im.material.defines) continue;
    im.layers.enable(im.material.side === THREE.FrontSide ? PREPASS_LAYER : PREPASS_LAYER_2SIDED);
  }
  if (params.has('nofog')) shared.uniforms.uFogDensity.value = 0;
  if (params.has('noglow')) pipe.final.u.uGlowIntensity.value = 0;

  function rawHex(h) { return new THREE.Color().setRGB(((h >> 16) & 255) / 255, ((h >> 8) & 255) / 255, (h & 255) / 255, THREE.LinearSRGBColorSpace); }
  function v3c(c) { return new THREE.Vector3(c.r, c.g, c.b); }

  // Fogos mais próximos: rastros na água e luz na névoa.
  function setNearest(about) {
    const NF = 8;
    const order = hearths.map((h, i) => [h.reflectAt.distanceToSquared(about), i]).filter(([, i]) => hearths[i].vigour > 0).sort((a, b) => a[0] - b[0]);
    const hv = waterMat.uniforms.uHearth.value;
    for (let k = 0; k < 6; k++) {
      const h = order[k] && hearths[order[k][1]];
      if (h && h.vigour > 0) hv[k].copy(h.reflectAt); else hv[k].set(0, 1000, 0);
    }
    if (!vol) return;
    const lit = order.filter(([, i]) => hearths[i].energy > 0).slice(0, NF);
    for (let k = 0; k < NF; k++) {
      const e = lit[k] && hearths[lit[k][1]];
      if (!e) { vol.uFirePos.value[k].set(0, -1000, 0, 0.01); continue; }
      const en = (e.current ?? e.energy) * PI * KF;
      vol.uFirePos.value[k].set(e.lightPos.x, e.lightPos.y, e.lightPos.z, e.range);
      const fs = +(params.get('fsat') ?? 0.4), lum = 0.2126 * e.color.r + 0.7152 * e.color.g + 0.0722 * e.color.b;
      const fc = (c) => (lum + (c - lum) * fs) * en;
      vol.uFireCol.value[k].set(fc(e.color.r), fc(e.color.g), fc(e.color.b), e.atten);
    }
  }

  // ---------- tamanho ----------
  function resize() {
    // Captura e medição renderizam sempre em 2560×1440 (a janela só exibe, reduzida se preciso).
    const fixed = MODE === 'capture' || MODE === 'perf';
    const w = fixed ? +(params.get('w') || 2560) : Math.round(window.innerWidth * (window.devicePixelRatio || 1));
    const h = fixed ? +(params.get('h') || 1440) : Math.round(window.innerHeight * (window.devicePixelRatio || 1));
    renderer.setSize(w, h, false);
    canvas.style.width = MODE === 'capture' ? w + 'px' : '100vw';
    canvas.style.height = MODE === 'capture' ? h + 'px' : '100vh';
    if (MODE === 'perf') canvas.style.objectFit = 'contain';
    camera.aspect = w / h; camera.updateProjectionMatrix();
    pipe.setSize(w, h);
  }
  resize();
  window.addEventListener('resize', () => { if (MODE !== 'capture') resize(); });

  // ---------- quadro ----------
  function applyCamera() {
    camera.position.copy(state.pos);
    camera.rotation.set(THREE.MathUtils.degToRad(state.pitch), THREE.MathUtils.degToRad(state.yaw), 0, 'YXZ');
    camera.updateMatrixWorld();
  }
  function frame(t) {
    shared.uniforms.uTime.value = t;
    updateFires(shared, hearths, t);
    setNearest(camera.position);
    updateProps(props, camera);
    updateArchLods(archLods, camera, pipe.height || renderer.domElement.height, lodPx);
    pipe.render(scene, camera);
  }

  // ---------- controles: WASD + mouse ----------
  const keys = new Set();
  window.addEventListener('keydown', (e) => { keys.add(e.code); if (e.code === 'KeyF' && MODE === 'play' && entered) startPerf(); });
  window.addEventListener('keyup', (e) => keys.delete(e.code));
  canvas.addEventListener('click', () => { if (MODE === 'play' && entered) canvas.requestPointerLock(); });
  let dragging = false;
  canvas.addEventListener('mousedown', () => { dragging = true; });
  window.addEventListener('mouseup', () => { dragging = false; });
  window.addEventListener('mousemove', (e) => {
    if (document.pointerLockElement === canvas || dragging) {
      state.yaw -= e.movementX * 0.11;
      state.pitch = THREE.MathUtils.clamp(state.pitch - e.movementY * 0.11, -85, 85);
    }
  });

  // Integra um comando (teclado ou rota) por dt.
  function integrate(cmd, dt, flat = false) {
    const [fwd, side, up, yawRate, pitchRate, run] = cmd;
    state.yaw += yawRate * dt;
    state.pitch = THREE.MathUtils.clamp(state.pitch + pitchRate * dt, -85, 85);
    const speed = run ? 10 : 4;
    const y = THREE.MathUtils.degToRad(state.yaw), p = THREE.MathUtils.degToRad(state.pitch);
    const forward = flat ? new THREE.Vector3(-Math.sin(y), 0, -Math.cos(y))
      : new THREE.Vector3(-Math.sin(y) * Math.cos(p), Math.sin(p), -Math.cos(y) * Math.cos(p));
    const right = new THREE.Vector3(Math.cos(y), 0, -Math.sin(y));
    state.pos.addScaledVector(forward, fwd * speed * dt).addScaledVector(right, side * speed * dt);
    state.pos.y += up * speed * dt;
  }
  function keyCommand() {
    const k = (c) => (keys.has(c) ? 1 : 0);
    return [k('KeyW') - k('KeyS'), k('KeyD') - k('KeyA'), k('Space') - k('KeyC'), 0, 0, keys.has('ShiftLeft') || keys.has('ShiftRight')];
  }
  function resetRoute() {
    state.pos.fromArray(ROUTE_START.pos); state.yaw = ROUTE_START.yaw; state.pitch = ROUTE_START.pitch; state.step = 0;
  }
  function stepRoute() {
    const cmd = commandAt(state.step / RATE);
    if (cmd) integrate([cmd[1], cmd[2], cmd[3], cmd[4], cmd[5], cmd[6]], 1 / RATE, true);
    state.step++;
  }

  // ---------- poses fixas do crítico (capturadas do Godot original) ----------
  const poses = await loadJSON('render/poses.json');
  function setPose(i) {
    const p = poses[i];
    camera.position.fromArray(p.position);
    camera.up.fromArray(p.up);
    camera.lookAt(camera.position.clone().add(new THREE.Vector3(...p.forward)));
    camera.fov = p.fov; camera.updateProjectionMatrix(); camera.updateMatrixWorld();
    camera.up.set(0, 1, 0);
  }

  progress(0.95, 'Compilando os shaders…');
  // Aquece os shaders antes do primeiro quadro medido.
  renderer.compile(scene, camera);

  const timer = new GpuTimer(renderer);
  const statsEl = document.getElementById('stats');

  if (MODE === 'capture') {
    document.getElementById('hud').remove(); statsEl.remove(); loadingEl.remove();
    window.__api = {
      pose(i, t = 0) {
        if (i >= 100) { resetRoute(); camera.fov = 64; camera.updateProjectionMatrix(); while (state.step < (i - 100) * RATE) stepRoute(); applyCamera(); frame(state.step / RATE); return true; }
        setPose(i); frame(t); return true; },
      routeReset() { resetRoute(); camera.fov = 64; camera.updateProjectionMatrix(); applyCamera(); },
      // avança n passos fixos de 1/60 s e desenha o último
      routeStep(n = 1) { for (let i = 0; i < n; i++) stepRoute(); applyCamera(); frame(state.step / RATE); return state.step; },
      info() { return renderer.info.render; },
      look(pos, target, fov = 64, t = 0) { camera.position.fromArray(pos); camera.up.set(0, 1, 0); camera.lookAt(new THREE.Vector3(...target)); camera.fov = fov; camera.updateProjectionMatrix(); camera.updateMatrixWorld(); frame(t); return true; },
      cam() { const d = camera.getWorldDirection(new THREE.Vector3()); return { pos: camera.position.toArray(), dir: d.toArray(), fov: camera.fov }; },
      geoStats() { const a = [...stoneCache.keys()]; return { n: a.length, semIndice: a.filter((o) => !o.geometry.index).length,
        trisSemIndice: a.filter((o) => !o.geometry.index).reduce((s, o) => s + o.geometry.attributes.position.count / 3, 0),
        trisIndice: a.filter((o) => o.geometry.index).reduce((s, o) => s + o.geometry.index.count / 3, 0),
        amostra: a.filter((o) => /Pilar_O_00|Galeria_lateral_1_2|Estrato|Via_proc/.test(nodeName(o))).slice(0, 8).map((o) => [nodeName(o), o.geometry.attributes.position.count, o.geometry.drawRange.count / 3, Object.keys(o.geometry.attributes).join(',')]) }; },
      lodFail() { const inL = new Set(archLods.map((e) => e.mesh)); const r = [...stoneCache.keys()].filter((o) => !inL.has(o)).map((o) => [nodeName(o), o.geometry.index.count / 3, o.geometry.attributes.position.count]);
        r.sort((a, b) => b[1] - a[1]); return { n: r.length, tris: r.reduce((s, x) => s + x[1], 0), top: r.slice(0, 15) }; },
      lodStats() { return { malhas: archLods.length, tris: updateArchLods(archLods, camera, pipe.height, lodPx), full: archLods.reduce((a, e) => a + e.levels[0].count / 3, 0), niveis: archLods.filter((e) => /Pilar_O_00|Galeria_lateral_1_2|Fundo_da|Arena_pav/.test(nodeName(e.mesh))).map((e) => [nodeName(e.mesh), e.levels.map((l) => [l.count / 3, +l.err.toFixed(4)])]) }; },
      tris(i) {
        if (i >= 100) { resetRoute(); camera.fov = 64; camera.updateProjectionMatrix(); while (state.step < (i - 100) * RATE) stepRoute(); applyCamera(); }
        else setPose(i);
        renderer.info.autoReset = false; renderer.info.reset();
        const out = {};
        const before = () => [renderer.info.render.triangles, renderer.info.render.calls];
        updateProps(props, camera);
        let t0 = before();
        const mask = camera.layers.mask;
        // cena principal sem pré-passe, por categoria
        const cats = { arquitetura: [...stoneCache.keys()], pecas: props.flatMap((g) => g.meshes.flat()) };
        for (const [k, list] of Object.entries(cats)) {
          const sc = new THREE.Scene(); const parents = list.map((o) => [o, o.parent]);
          list.forEach((o) => sc.add(o));
          renderer.info.reset(); renderer.render(sc, camera); out[k] = before();
          parents.forEach(([o, p]) => p.add(o));
        }
        out.lodPorGrupo = props.map((g) => [g.name, g.meshes.map((lv) => lv.reduce((a, im) => a + (im.visible ? im.count : 0), 0))]);
        renderer.info.autoReset = true;
        return out;
      },
      async passes(i, n = 30) {
        if (i >= 100) { resetRoute(); camera.fov = 64; camera.updateProjectionMatrix(); while (state.step < (i - 100) * RATE) stepRoute(); applyCamera(); }
        else setPose(i);
        const gl = renderer.getContext();
        pipe.passTimes = true; pipe._pending = [];
        for (let k = 0; k < n; k++) { frame(k / 60); await new Promise((r) => requestAnimationFrame(r)); }
        pipe.passTimes = false;
        const sums = {};
        for (const [name, q] of pipe._pending) {
          while (!gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE)) await new Promise((r) => setTimeout(r, 5));
          sums[name] = (sums[name] || 0) + gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6 / n;
        }
        for (const k in sums) sums[k] = +sums[k].toFixed(2);
        return sums;
      },
      // média de tempo de GPU de n quadros numa pose (consultas de timer)
      async bench(i, n = 60) {
        if (i >= 100) { resetRoute(); camera.fov = 64; camera.updateProjectionMatrix(); while (state.step < (i - 100) * RATE) stepRoute(); applyCamera(); }
        else setPose(i);
        const gl = renderer.getContext(); const ext = gl.getExtension('EXT_disjoint_timer_query_webgl2');
        const qs = [];
        for (let k = 0; k < n; k++) {
          const q = gl.createQuery(); gl.beginQuery(ext.TIME_ELAPSED_EXT, q);
          frame(k / 60); gl.endQuery(ext.TIME_ELAPSED_EXT); qs.push(q);
          await new Promise((r) => requestAnimationFrame(r));
        }
        const out = [];
        for (const q of qs) {
          while (!gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE)) await new Promise((r) => setTimeout(r, 5));
          out.push(gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6);
        }
        out.sort((a, b) => a - b);
        return [+out[Math.floor(out.length / 2)].toFixed(2), renderer.info.render.triangles, renderer.info.render.calls];
      },
      pickAll(i, pts) {
        if (i >= 100) this.pose(i); else setPose(i); updateProps(props, camera);
        const rc = new THREE.Raycaster();
        return pts.map(([x, y]) => {
          rc.setFromCamera(new THREE.Vector2(x * 2 - 1, 1 - y * 2), camera);
          const hit = rc.intersectObject(scene, true).find((h) => h.object.visible && h.object !== dome && h.object.isMesh);
          const fn = hit && hit.face ? hit.face.normal.clone().transformDirection(hit.object.matrixWorld) : null;
          return hit ? [hit.object.name, nodeName(hit.object), hit.object.material.name || hit.object.material.type, +hit.distance.toFixed(1), fn ? +fn.dot(rc.ray.direction).toFixed(2) : null, hit.object.material.side] : null;
        });
      },
      pick(i, pts) {
        setPose(i);
        const rc = new THREE.Raycaster();
        return pts.map(([x, y]) => {
          rc.setFromCamera(new THREE.Vector2(x * 2 - 1, 1 - y * 2), camera);
          const hit = rc.intersectObject(root, true).find((h) => h.object.visible);
          if (!hit) return null;
          const o = hit.point.clone().addScaledVector(shared.keyDir, 0.2);
          const sr = new THREE.Raycaster(o, shared.keyDir.clone());
          const hc = sr.intersectObject(cascas.scene, true)[0];
          const ha = sr.intersectObject(root, true).find((h) => h.object.visible && h.object.material !== ceiling);
          return [nodeName(hit.object), +hit.distance.toFixed(1), hc ? [hc.object.name, +hc.distance.toFixed(1)] : null, ha ? [nodeName(ha.object), +ha.distance.toFixed(1)] : null];
        });
      },
    };
    window.__ready = true;
    return;
  }

  // ---------- jogo / medição ----------
  resetRoute();
  state.pos.set(0, 1.6, 92); state.pitch = 6;
  // Aquecimento: percorre a volta inteira uma vez fora do relógio para compilar todos os
  // programas e subir todas as texturas e níveis de detalhe antes de medir.
  function warmup() {
    updateProps(props, camera, { all: true });
    renderer.compile(scene, camera);
    resetRoute();
    for (let k = 0; k <= ROUTE_SECONDS; k += 2) {
      while (state.step < k * RATE) stepRoute();
      applyCamera(); frame(state.step / RATE);
    }
    renderer.getContext().finish();
    resetRoute();
  }
  if (MODE === 'perf') warmup();
  let perf = null;
  // Modo de medição: a volta começa quando o roteiro pedir (window.__startPerf), depois de a
  // janela já estar em tela cheia e estável; sem roteiro, começa 2 s após o carregamento.
  if (MODE === 'perf') {
    let started = false;
    window.__startPerf = () => { if (!started) { started = true; perf = { start: null, frames: [] }; } };
    if (!params.has('wait')) setTimeout(window.__startPerf, 2000);
  }
  // Tela de início: na medição some na hora; no modo livre o templo aparece ao vivo atrás dela.
  let entered = MODE === 'perf';
  if (MODE === 'perf') loadingEl.remove();
  else {
    progress(1, 'Pronto');
    loadingEl.classList.add('ready');
    const btn = document.getElementById('start-btn');
    const enter = () => {
      if (entered) return;
      entered = true;
      loadingEl.classList.add('hidden');
      document.getElementById('hud').classList.remove('hidden');
      setTimeout(() => document.getElementById('hud').classList.add('hidden'), 9000);
      canvas.requestPointerLock?.();
      setTimeout(() => loadingEl.remove(), 1200);
    };
    btn.addEventListener('click', enter);
    window.addEventListener('keydown', (e) => { if (e.code === 'Enter' || e.code === 'NumpadEnter') enter(); });
    btn.focus();
  }
  window.__ready = true;
  function startPerf() { warmup(); perf = { start: null, frames: [] }; }
  let last = performance.now();
  let acc = 0;
  let simTime = 0;
  function loop(now) {
    requestAnimationFrame(loop);
    const dt = Math.min(0.1, (now - last) / 1000); last = now;
    timer.begin();
    if (perf) {
      if (perf.start === null) { perf.start = now; perf.lastNow = now; }
      // Rota em tempo real: a simulação acompanha o relógio de parede em passos de 1/60.
      const target = Math.floor(((now - perf.start) / 1000) * RATE);
      while (state.step < target && state.step < ROUTE_SECONDS * RATE) stepRoute();
      applyCamera();
      frame(state.step / RATE);
      perf.frames.push({ t: now - perf.start, dt: now - perf.lastNow });
      perf.lastNow = now;
      if (state.step >= ROUTE_SECONDS * RATE) { finishPerf(); }
    } else {
      acc += dt; simTime += dt;
      while (acc >= 1 / RATE) { integrate(entered ? keyCommand() : [0, 0, 0, 0, 0, 0], 1 / RATE); acc -= 1 / RATE; }
      applyCamera();
      frame(simTime);
    }
    timer.end(perf ? perf.frames.length - 1 : -1);
    const g = timer.lastMs;
    if (statsEl && g != null) statsEl.textContent = `GPU ${g.toFixed(2)} ms`;
  }
  function finishPerf() {
    const p = perf; perf = null;
    timer.flush().then(() => {
      const report = timer.report(p.frames);
      window.__perf = report;
      console.log('PERF', JSON.stringify(report.summary));
      statsEl.textContent = `volta: GPU média ${report.summary.gpu.mean.toFixed(2)} ms · p99 ${report.summary.gpu.p99.toFixed(2)} · máx ${report.summary.gpu.max.toFixed(2)}`;
    });
  }
  requestAnimationFrame(loop);
}

main().catch((e) => { console.error(e); const l = document.getElementById('loading'); if (l) { l.classList.add('error'); progress(1, 'Erro: ' + e.message); } window.__error = String(e.stack || e); });
