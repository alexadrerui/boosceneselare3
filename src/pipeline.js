import * as THREE from 'three';
import * as P from './shaders/post.js';
import { skyVertex, skyGlowFragment } from './shaders/cosmos.js';

function quadPass(fragmentShader, uniforms, defines = {}) {
  const m = new THREE.ShaderMaterial({ vertexShader: P.fullVertex, fragmentShader, uniforms, defines, depthTest: false, depthWrite: false });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), m);
  mesh.frustumCulled = false;
  const scene = new THREE.Scene(); scene.add(mesh);
  return { m, scene, u: uniforms };
}
const orthoCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

// Pré-passe de profundidade: as superfícies opacas caras (pedra e peças) escrevem só a
// profundidade primeiro; o passe principal sombreia cada pixel uma vez (LessEqual).
// A posição é calculada com a mesma expressão invariante dos shaders principais.
export const PREPASS_LAYER = 1;
export const PREPASS_LAYER_2SIDED = 2;
// Efeitos aditivos que já aplicam a própria névoa: desenhados depois da composição da névoa,
// com teste de profundidade manual contra a profundidade da cena.
export const LATE_FX_LAYER = 3;
export const prepassMaterial = new THREE.ShaderMaterial({
  vertexShader: `invariant gl_Position;
void main(){
  vec4 localPos=vec4(position,1.0);
  mat4 mw=modelMatrix;
#ifdef USE_INSTANCING
  mw=modelMatrix*instanceMatrix;
#endif
  vec4 wp=mw*localPos;
  gl_Position=projectionMatrix*viewMatrix*wp;
}`,
  fragmentShader: 'void main(){ gl_FragColor=vec4(0.); }',
  colorWrite: false,
  side: THREE.FrontSide,
});
const prepassMaterial2 = prepassMaterial.clone();
prepassMaterial2.side = THREE.DoubleSide;

export class Pipeline {
  constructor(renderer, shared, opts) {
    this.lateDepth = { value: null }; this.lateRes = { value: new THREE.Vector2(1, 1) };
    this.r = renderer;
    this.shared = shared;
    this.opts = opts;
    this.volScale = opts.volScale ?? 0.5;
    this.samples = opts.samples ?? 4;
  }

  // --- céu difuso em cubemap: ambiente das peças e reflexos (AT_CUBEMAP_PASS do sky.gdshader) ---
  buildSkyRadiance(galaxy, sky) {
    const rt = new THREE.WebGLCubeRenderTarget(128, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
    const sc = new THREE.Scene();
    const box = new THREE.Mesh(new THREE.BoxGeometry(10, 10, 10), new THREE.ShaderMaterial({
      vertexShader: skyVertex, fragmentShader: skyGlowFragment, side: THREE.BackSide,
      uniforms: { uGalaxy: { value: galaxy }, uStars: { value: null },
        uSkyCentre: { value: new THREE.Vector3(...sky.centre) }, uSkyAlong: { value: new THREE.Vector3(...sky.along) }, uSkyPole: { value: new THREE.Vector3(...sky.pole) } },
    }));
    sc.add(box);
    const cc = new THREE.CubeCamera(0.1, 100, rt);
    cc.update(this.r, sc);
    this.shared.uniforms.uSkyRad.value = rt.texture;
    return rt;
  }

  // --- sombra estática da luz principal: a cena não se move, um mapa basta ---
  buildStaticShadow(scene, keyDir, casters) {
    const size = 4096;
    const rt = new THREE.WebGLRenderTarget(size, size, { depthBuffer: true });
    rt.depthTexture = new THREE.DepthTexture(size, size, THREE.UnsignedIntType);
    rt.depthTexture.compareFunction = THREE.LessEqualCompare;
    rt.depthTexture.minFilter = rt.depthTexture.magFilter = THREE.LinearFilter;
    const center = new THREE.Vector3(0, 30, 28);
    const cam = new THREE.OrthographicCamera();
    cam.position.copy(center).addScaledVector(keyDir, 250);
    cam.up.set(0, 1, 0);
    cam.lookAt(center);
    cam.updateMatrixWorld();
    // Caixa da nave em espaço de luz.
    const inv = cam.matrixWorldInverse;
    const lo = new THREE.Vector3(Infinity, Infinity, Infinity), hi = new THREE.Vector3(-Infinity, -Infinity, -Infinity);
    for (const x of [-58, 58]) for (const y of [-4, 80]) for (const z of [-92, 150]) {
      const p = new THREE.Vector3(x, y, z).applyMatrix4(inv); lo.min(p); hi.max(p);
    }
    cam.left = lo.x; cam.right = hi.x; cam.bottom = lo.y; cam.top = hi.y;
    cam.near = -hi.z - 20; cam.far = -lo.z + 20;
    cam.updateProjectionMatrix();
    const depthMat = new THREE.MeshBasicMaterial({ colorWrite: false, side: THREE.DoubleSide });
    const saved = new Map();
    scene.traverse((o) => { saved.set(o, o.visible); });
    scene.traverse((o) => { if (o.isMesh || o.isInstancedMesh || o.isPoints) o.visible = casters.has(o); });
    const prevOverride = scene.overrideMaterial;
    scene.overrideMaterial = depthMat;
    this.r.setRenderTarget(rt);
    this.r.clear();
    this.r.render(scene, cam);
    this.r.setRenderTarget(null);
    scene.overrideMaterial = prevOverride;
    saved.forEach((v, o) => { o.visible = v; });
    const bias = new THREE.Matrix4().set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);
    const mat = bias.multiply(cam.projectionMatrix).multiply(cam.matrixWorldInverse);
    this.shared.uniforms.uShadow.value = rt.depthTexture;
    this.shared.uniforms.uShadowMat.value.copy(mat);
    this.shadowRT = rt;
    return rt;
  }

  // --- quatro capturas junto às margens para os reflexos em caixa (water_probes.gd) ---
  buildReflectionProbes(scene, hide, beforeEach) {
    const spots = [[-9.2, 2.1, 55], [9.2, 2.1, 55], [-9.2, 2.1, -12], [9.2, 2.1, -12]];
    const U = this.shared.uniforms;
    U.uBoxOn.value = 0;
    const vis = hide.map((o) => o.visible);
    hide.forEach((o) => { o.visible = false; });
    const out = spots.map((s, i) => {
      const rt = new THREE.WebGLCubeRenderTarget(256, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
      const cc = new THREE.CubeCamera(0.1, 400, rt);
      cc.position.set(...s);
      cc.updateMatrixWorld();
      beforeEach(cc.position);
      cc.update(this.r, scene);
      U['uBox' + i].value = rt.texture;
      return rt;
    });
    hide.forEach((o, i) => { o.visible = vis[i]; });
    U.uBoxOn.value = 1;
    return out;
  }

  setSize(w, h) {
    this.width = w; this.height = h;
    this.w = w; this.h = h;
    const dispose = (t) => t && t.dispose();
    [this.sceneRT, this.hdrRT, this.volRT, this.volDepthRT, ...(this.glow || [])].forEach(dispose);
    this.sceneRT = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, samples: this.samples });
    this.sceneRT.depthTexture = new THREE.DepthTexture(w, h, THREE.UnsignedIntType);
    this.hdrRT = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, depthBuffer: false });
    const vw = Math.round(w * this.volScale), vh = Math.round(h * this.volScale);
    this.volRes = new THREE.Vector2(vw, vh);
    this.volRT = new THREE.WebGLRenderTarget(vw, vh, { type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
    if (this.volRT2) this.volRT2.dispose();
    this.volRT2 = new THREE.WebGLRenderTarget(vw, vh, { type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
    this.volDepthRT = new THREE.WebGLRenderTarget(vw, vh, { type: THREE.FloatType, format: THREE.RedFormat, depthBuffer: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
    // Cadeia do brilho: níveis 1..5 (1/2 .. 1/32).
    this.glow = [];
    for (let i = 1; i <= 5; i++) {
      const gw = Math.max(1, Math.round(w / 2 ** i)), gh = Math.max(1, Math.round(h / 2 ** i));
      const a = new THREE.WebGLRenderTarget(gw, gh, { type: THREE.HalfFloatType, depthBuffer: false });
      const b = new THREE.WebGLRenderTarget(gw, gh, { type: THREE.HalfFloatType, depthBuffer: false });
      this.glow.push({ a, b, w: gw, h: gh });
    }
    if (this.passes) this.bindTargets();
  }

  buildPasses(vol) {
    const S = this.shared.uniforms;
    this.depthDown = quadPass(P.depthDownFragment, { uDepth: { value: null }, uSrcRes: { value: new THREE.Vector2() } });
    this.volume = quadPass(P.volumeFragment, Object.assign({
      uDepth: { value: null }, uInvProj: { value: new THREE.Matrix4() }, uCamWorld: { value: new THREE.Matrix4() },
      uCam: { value: new THREE.Vector3() }, uRes: { value: new THREE.Vector2() }, uTime: S.uTime,
      uShadow: S.uShadow, uShadowMat: S.uShadowMat, uKeyDir: S.uKeyDir,
    }, vol));
    this.volBlur = quadPass(P.volBlurFragment, { uSrc: { value: null }, uVolDepth: { value: null }, uDir: { value: new THREE.Vector2() },
      uNear: { value: 0.08 }, uFar: { value: 400 }, uSigma: { value: this.volSigma ?? 6 } });
    this.composite = quadPass(P.compositeFragment, {
      uColor: { value: null }, uVolume: { value: null }, uDepth: { value: null }, uVolDepth: { value: null },
      uVolRes: { value: new THREE.Vector2() }, uNear: { value: 0.08 }, uFar: { value: 400 },
    });
    this.bright = quadPass(P.brightFragment, { uSrc: { value: null }, uThreshold: { value: 1.15 }, uScale: { value: 1.65 },
      uBloom: { value: 0.005 }, uExposure: { value: 1.28 }, uTexel: { value: new THREE.Vector2() } });
    this.down = quadPass(P.downFragment, { uSrc: { value: null }, uTexel: { value: new THREE.Vector2() } });
    this.blur = quadPass(P.blurFragment, { uSrc: { value: null }, uDir: { value: new THREE.Vector2() } });
    this.final = quadPass(P.finalFragment, { uSrc: { value: null }, uGlow3: { value: null }, uGlow5: { value: null },
      uExposure: { value: 1.28 }, uWhite: { value: 6.0 }, uGlowIntensity: { value: 0.48 },
      uContrast: { value: 1.05 }, uSaturation: { value: 0.97 }, uRes: { value: new THREE.Vector2() } });
    this.passes = true;
    this.bindTargets();
  }

  bindTargets() {
    if (!this.sceneRT) return;
    this.lateDepth.value = this.sceneRT.depthTexture;
    this.lateRes.value.set(this.w, this.h);
    this.depthDown.u.uDepth.value = this.sceneRT.depthTexture;
    this.depthDown.u.uSrcRes.value.set(this.w, this.h);
    this.volume.u.uDepth.value = this.volDepthRT.texture;
    this.volume.u.uRes.value.copy(this.volRes);
    this.composite.u.uColor.value = this.sceneRT.texture;
    this.composite.u.uVolume.value = this.volRT.texture;
    this.composite.u.uDepth.value = this.sceneRT.depthTexture;
    this.composite.u.uVolDepth.value = this.volDepthRT.texture;
    this.volBlur.u.uVolDepth.value = this.volDepthRT.texture;
    this.composite.u.uVolRes.value.copy(this.volRes);
    this.final.u.uSrc.value = this.hdrRT.texture;
    this.final.u.uGlow3.value = this.glow[2].a.texture;
    this.final.u.uGlow5.value = this.glow[4].a.texture;
    this.final.u.uRes.value.set(this.w, this.h);
  }

  run(pass, target) {
    this.r.setRenderTarget(target);
    this.r.render(pass.scene, orthoCam);
  }

  // Cronometragem por passe (consultas de timer aninhadas não existem: uma por vez).
  mark(name) {
    if (!this.passTimes) return;
    const gl = this.r.getContext(); const ext = this._ext || (this._ext = gl.getExtension('EXT_disjoint_timer_query_webgl2'));
    if (this._q) { gl.endQuery(ext.TIME_ELAPSED_EXT); this._pending.push([this._qname, this._q]); this._q = null; }
    if (name) { this._q = gl.createQuery(); this._qname = name; gl.beginQuery(ext.TIME_ELAPSED_EXT, this._q); }
  }
  render(scene, camera) {
    const r = this.r;
    this._pending = this._pending || [];
    this.mark('prepasse');
    r.setRenderTarget(this.sceneRT);
    r.clear();
    const auto = r.autoClear;
    r.autoClear = false;
    if (this.prepass !== false) {
      const mask = camera.layers.mask;
      camera.layers.set(PREPASS_LAYER);
      scene.overrideMaterial = prepassMaterial;
      r.render(scene, camera);
      camera.layers.set(PREPASS_LAYER_2SIDED);
      scene.overrideMaterial = prepassMaterial2;
      r.render(scene, camera);
      scene.overrideMaterial = null;
      camera.layers.mask = mask;
    }
    this.mark('cena');
    r.render(scene, camera);
    r.autoClear = auto;
    this.mark('nevoa');
    this.run(this.depthDown, this.volDepthRT);
    const v = this.volume.u;
    v.uInvProj.value.copy(camera.projectionMatrixInverse);
    v.uCamWorld.value.copy(camera.matrixWorld);
    v.uCam.value.copy(camera.position);
    if (this.noVol) { r.setRenderTarget(this.volRT); r.setClearColor(0x000000, 1); r.clear(); r.setClearColor(0x000000, 0); }
    else {
      this.run(this.volume, this.volRT);
      if (this.volSigma !== 0) {
        const b = this.volBlur.u;
        b.uNear.value = camera.near; b.uFar.value = camera.far;
        b.uSrc.value = this.volRT.texture; b.uDir.value.set(1 / this.volRes.x, 0); this.run(this.volBlur, this.volRT2);
        b.uSrc.value = this.volRT2.texture; b.uDir.value.set(0, 1 / this.volRes.y); this.run(this.volBlur, this.volRT);
      }
    }
    this.mark('composicao');
    this.composite.u.uNear.value = camera.near; this.composite.u.uFar.value = camera.far;
    this.run(this.composite, this.hdrRT);
    if (this.lateFx) {
      const mask = camera.layers.mask;
      camera.layers.set(LATE_FX_LAYER);
      r.setRenderTarget(this.hdrRT);
      r.autoClear = false;
      r.render(scene, camera);
      r.autoClear = auto;
      camera.layers.mask = mask;
    }
    this.mark('brilho');
    // Brilho: limiar em 1/2, desce até 1/32, borra os níveis 3 e 5.
    const G = this.glow;
    this.bright.u.uSrc.value = this.hdrRT.texture;
    this.bright.u.uTexel.value.set(0.5 / this.w, 0.5 / this.h);
    this.run(this.bright, G[0].a);
    for (let i = 1; i < 5; i++) {
      this.down.u.uSrc.value = G[i - 1].a.texture;
      this.down.u.uTexel.value.set(1 / G[i - 1].w, 1 / G[i - 1].h);
      this.run(this.down, G[i].a);
    }
    for (const i of [2, 4]) {
      const g = G[i];
      for (let k = 0; k < 2; k++) {
        this.blur.u.uSrc.value = g.a.texture; this.blur.u.uDir.value.set(1 / g.w, 0); this.run(this.blur, g.b);
        this.blur.u.uSrc.value = g.b.texture; this.blur.u.uDir.value.set(0, 1 / g.h); this.run(this.blur, g.a);
      }
    }
    this.mark('final');
    this.run(this.final, null);
    this.mark(null);
  }
}
