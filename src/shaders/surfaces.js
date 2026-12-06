import { lightingPars, bicubic, worldVertex } from './common.js';

// Reflexo projetado em caixa a partir das quatro capturas junto às margens
// (render/water_box.gdshaderinc). As capturas aqui são cubemaps HDR feitos no carregamento.
export const boxReflection = /* glsl */ `
uniform samplerCube uBox0; uniform samplerCube uBox1; uniform samplerCube uBox2; uniform samplerCube uBox3;
uniform float uBoxOn;
vec3 boxProbe(vec3 origin, vec3 ray, int id, float lod){
  vec3 at=vec3((id==0||id==2)?-9.2:9.2,2.1,id<2?55.0:-12.0);
  vec3 bounds=mix(vec3(-35.,-2.,-63.),vec3(35.,58.,98.),step(vec3(0.),ray));
  vec3 t=(bounds-origin)/(sign(ray)*max(abs(ray),vec3(1e-4))+vec3(1e-6));
  vec3 d=origin+ray*max(0.02,min(min(t.x,t.y),t.z))-at;
  if(id==0) return min(textureLod(uBox0,d,lod).rgb*.33,vec3(1.));
  if(id==1) return min(textureLod(uBox1,d,lod).rgb*.33,vec3(1.));
  if(id==2) return min(textureLod(uBox2,d,lod).rgb*.33,vec3(1.));
  return min(textureLod(uBox3,d,lod).rgb*.33,vec3(1.));
}
vec3 boxReflection(vec3 p, vec3 ray, float lod){
  int bank=p.x>=0.0?1:0;
  float cf=smoothstep(18.,43.,p.z);
  if(cf<=0.0) return boxProbe(p,ray,bank+2,lod);
  if(cf>=1.0) return boxProbe(p,ray,bank,lod);
  return mix(boxProbe(p,ray,bank+2,lod),boxProbe(p,ray,bank,lod),cf);
}
`;

const perturb = /* glsl */ `
// Base tangente por derivadas: a arquitetura não traz TANGENT no GLB.
vec3 perturbNormal(vec3 n, vec3 p, vec2 uv, vec3 mapN, float depth){
  vec3 dp1=dFdx(p), dp2=dFdy(p);
  vec2 du1=dFdx(uv), du2=dFdy(uv);
  vec3 dp2perp=cross(dp2,n), dp1perp=cross(n,dp1);
  vec3 T=dp2perp*du1.x+dp1perp*du2.x;
  vec3 B=dp2perp*du1.y+dp1perp*du2.y;
  float inv=inversesqrt(max(max(dot(T,T),dot(B,B)),1e-20));
  vec3 tn=mapN*2.0-1.0;
  tn.z=sqrt(max(0.0,1.0-dot(tn.xy,tn.xy)));
  vec3 mapped=normalize(T*inv*tn.x+B*inv*tn.y+n*tn.z);
  return normalize(mix(n,mapped,depth));
}
`;

// ---------- Arquitetura: render/stone.gdshader, ramo AUTHORED, com lightmap UV2 ----------
export const stoneVertex = /* glsl */ `
invariant gl_Position;
attribute vec2 uv1;
#ifdef HAS_COLOR
attribute vec4 color;
#endif
varying vec3 vWorld; varying vec3 vNormalW; varying vec2 vUv; varying vec2 vUv2; varying vec3 vColor;
void main(){
  ${worldVertex}
  vUv=uv; vUv2=uv1;
#ifdef HAS_COLOR
  // O importador glTF do Godot guarda COLOR_0 em sRGB; o shader lê o valor codificado.
  vec3 cl=clamp(color.rgb,0.,1.);
  vColor=mix(cl*12.92,1.055*pow(cl,vec3(1./2.4))-.055,step(.0031308,cl));
#else
  vColor=vec3(1.0);
#endif
  gl_Position=projectionMatrix*viewMatrix*wp;
}
`;

export const stoneFragment = /* glsl */ `
${lightingPars}
${bicubic}
${boxReflection}
${perturb}
uniform sampler2D uBase; uniform sampler2D uOrm; uniform sampler2D uNormal;
uniform sampler2D uBedding; uniform sampler2D uStains; uniform sampler2D uLightmap;
uniform vec4 uLmRect; uniform float uHasLm; uniform int uDbg;
uniform vec3 uAuthoredColor; uniform float uAuthRough; uniform float uAuthMetal;
uniform float uMinRough; uniform float uShore; uniform float uFloorWear;
uniform float uAlbedoScale; uniform float uMicro; uniform float uNormalStrength;
uniform float uWaterline; uniform float uGiGain; uniform vec3 uSkyIrr[6];
uniform float uLmGain; uniform float uDampGain; uniform float uLmSat;
varying vec3 vWorld; varying vec3 vNormalW; varying vec2 vUv; varying vec2 vUv2; varying vec3 vColor;

vec3 skyIrradiance(vec3 n){
  vec3 n2=n*n;
  return n2.x*(n.x>0.?uSkyIrr[0]:uSkyIrr[1])+n2.y*(n.y>0.?uSkyIrr[2]:uSkyIrr[3])+n2.z*(n.z>0.?uSkyIrr[4]:uSkyIrr[5]);
}

void main(){
  vec3 world=vWorld;
  vec3 n=normalize(vNormalW);
  if(!gl_FrontFacing) n=-n;
  vec3 pigment=texture(uBase,vUv).rgb*uAuthoredColor;
  vec3 orm=texture(uOrm,vUv).rgb;
  float rough=orm.g*uAuthRough;
  if(uShore>0.01){
    float dry=smoothstep(uWaterline+.28,uWaterline+1.45,world.y);
    rough=mix(rough,max(rough,.74),dry);
  }
  float wet=uShore*(1.-smoothstep(uWaterline+.12,uWaterline+1.05,world.y));
  float shoreBand=0.;
  if(world.y<uWaterline+.75){
    float wick=texture(uBedding,vec2(world.x+world.z*.73,world.y*.55)*.19).a;
    float seep=texture(uBedding,vec2(world.x*.61-world.z,world.y*1.7)*.83).b;
    wet=max(wet,1.-smoothstep(uWaterline+.05,uWaterline+.22+.50*wick+.14*seep,world.y));
    shoreBand=1.;
  }
  vec3 albedo=pigment*vColor*uAlbedoScale;
  vec2 microSlope=vec2(0.);
  if(uMicro>0.001){
    vec3 an=abs(n);
    vec2 wuv=an.y>max(an.x,an.z)?world.xz:(an.x>an.z?world.zy:world.xy);
    vec4 fine=texture(uBedding,wuv*.58);
    float macro=texture(uBedding,wuv*.082+vec2(.37,.19)).a;
    albedo*=mix(1.-.22*uMicro,1.+.16*uMicro,fine.b*.55+macro*.45);
    rough=clamp(rough+(fine.a-.5)*.16*uMicro,uMinRough,.98);
    microSlope=(fine.rg-.5)*uMicro*.42;
  }
  float pool=0., damp=0.;
  if(uFloorWear>0.){
    pool=(1.-smoothstep(.14,.40,rough))*uFloorWear;
    damp=(1.-smoothstep(.52,.93,rough))*uFloorWear;
    float drift=texture(uBedding,world.xz*.031+vec2(.21,.67)).a;
    float patchv=texture(uBedding,world.zx*.097+vec2(.53,.18)).a;
    float grit=texture(uBedding,world.xz*.31).b;
    float joint=1.-smoothstep(.72,.97,orm.r);
    float tone=drift*.6+patchv*.4;
    float dust=smoothstep(.40,.74,tone*.62+grit*.26+joint*.50)*(1.-damp)*uFloorWear;
    albedo*=mix(.60,1.16,smoothstep(.22,.80,tone));
    albedo=mix(albedo,vec3(.172,.150,.122),dust*.50);
    albedo*=1.-.46*joint*(1.-dust);
    rough=mix(rough,.97,dust*.7);
    albedo*=mix(1.,.50,damp);
    albedo=mix(albedo,vec3(.020,.027,.018),joint*damp*.75);
    rough=mix(rough,rough*.50,damp);
    albedo=mix(albedo,vec3(.010,.012,.013),pool*.82);
    rough=mix(rough,.035,pool);
  }
  albedo*=1.-wet*.70;
  float slime=wet*(1.-smoothstep(uWaterline+.03,uWaterline+.13,world.y))*shoreBand;
  albedo=mix(albedo,vec3(.012,.019,.013),slime*.7);
  vec2 residue=texture(uStains,(world.xz+vec2(46.,78.))/vec2(92.,216.)).rg;
  float low=1.-smoothstep(.9,3.2,world.y);
  albedo*=1.-residue.r*low*(.42+.30*orm.g)*(1.-pool);
  albedo=mix(albedo,vec3(.21,.16,.10),residue.g*low*.35*smoothstep(.5,.9,abs(n.y))*(1.-pool));
  float roughF=mix(max(min(uMinRough,1.-pool),rough),.24,wet);
  float metal=orm.b*uAuthMetal;
  float specLevel=mix(.5,.22,pool);
  float ao=orm.r;
  vec3 nm=texture(uNormal,vUv).rgb;
  nm.xy=clamp(nm.xy+microSlope,0.,1.);
  vec3 nn=perturbNormal(n,world,vUv,nm,uNormalStrength*(1.-pool));

  Surf s; s.albedo=albedo; s.rough=clamp(roughF,0.03,1.0); s.metal=metal; s.spec=specLevel;
  s.n=nn; s.v=normalize(cameraPosition-world); s.p=world;

  float sh=keyShadow(world,n);
  gSkipStatic=uHasLm;
  vec3 col=directLight(s,sh);
  vec3 indirect;
  if(uHasLm>0.5){
    vec2 luv=vUv2*uLmRect.zw+uLmRect.xy;
    indirect=textureBicubic(uLightmap,luv,vec2(1024.))*uLmGain;
    indirect=mix(vec3(dot(indirect,vec3(.2126,.7152,.0722))),indirect,uLmSat);
  } else {
    vec4 pr=probeAt(world);
    indirect=skyIrradiance(nn)*2.4+pr.rgb*pr.rgb*uGiGain;
  }
  col+=indirect*albedo*(1.-metal)*ao;
  float specOcc=clamp(dot(indirect,vec3(.2126,.7152,.0722))*6.0,0.15,1.0)*ao;
  col+=envSpec(s,specOcc);
  if(uBoxOn>0.5 && shoreBand*wet>.04 && n.y<.6){
    float fres=.05+.95*pow(1.-max(0.,dot(n,s.v)),4.);
    vec3 mir=reflect(-s.v,n); mir.y=abs(mir.y);
    col+=boxReflection(world,mir,3.2)*fres*wet*.55;
  }
  if(uBoxOn>0.5 && damp>.03 && n.y>.7){
    float fres=.03+.97*pow(1.-max(0.,dot(n,s.v)),5.);
    vec3 mir=reflect(-s.v,n); mir.y=abs(mir.y);
    col+=boxReflection(world,mir,mix(4.5,.4,pool))*fres*mix(.16*damp,1.25,pool)*uDampGain;
  }
  if(uDbg==1) col=directLight(s,sh);
  if(uDbg==2) col=indirect*albedo*(1.-metal)*ao;
  if(uDbg==3) col=envSpec(s,specOcc);
  if(uDbg==4) col=albedo;
  if(uDbg==5) col=uHasLm>0.5?vec3(0.,.3,0.):vec3(.3,0.,0.);
  if(uDbg==0) col=applyFog(col,world);
  gl_FragColor=vec4(col,1.0);
}
`;

// ---------- Peças da Tripo: render/prop_pbr.gdshader ----------
export const propVertex = /* glsl */ `
invariant gl_Position;
varying vec3 vWorld; varying vec3 vNormalW; varying vec2 vUv; varying vec3 vIndirect;
varying vec3 vLocal; varying float vFabric; varying float vBatch;
uniform highp sampler3D uProbe;
uniform vec3 uProbeLo; uniform vec3 uProbeSpan; uniform vec3 uProbeDim; uniform float uGiGain;
uniform mat3 uUvMat;
uniform float uTime; uniform float uSway;
void main(){
  vec3 pos=position;
#ifdef BANNER
  // Estandarte: o pano balança com a corrente de ar da nave (render/banner.gdshader).
  {
    mat4 mi=modelMatrix;
  #ifdef USE_INSTANCING
    mi=modelMatrix*instanceMatrix;
  #endif
    float batch=fract(sin(dot(mi[3].xz,vec2(2.17,3.91)))*1827.34);
    vLocal=pos; vBatch=batch;
    float pole=(1.-smoothstep(.10,.17,abs(pos.x)))*(1.-smoothstep(-.05,.02,pos.z));
    vFabric=smoothstep(4.04,3.88,pos.y)*smoothstep(.95,1.15,pos.y)*(1.-pole);
    float hang=smoothstep(4.02,3.25,pos.y)*smoothstep(.95,1.25,pos.y)*(1.-pole);
    float upright=step(.7,normalize(mi[1].xyz).y);
    float turn=batch*6.2831853;
    float lowv=smoothstep(4.0,1.2,pos.y);
    float swing=sin(uTime*.47+turn)*.050+sin(uTime*.83+turn*1.7)*.022;
    float ripple=sin(uTime*1.35+pos.y*2.1+pos.x*1.3+turn)*.020+sin(uTime*2.05-pos.y*3.4+pos.x*2.9+turn)*.008;
    float sway=hang*upright*(swing*lowv*lowv*1.5+ripple*(.25+lowv));
    pos.z+=sway; pos.x+=sway*.22*sin(pos.y*1.7+turn);
  }
#endif
  vec4 localPos=vec4(pos,1.0);
  mat4 mw=modelMatrix;
#ifdef USE_INSTANCING
  mw=modelMatrix*instanceMatrix;
#endif
  vec4 wp=mw*localPos;
  vWorld=wp.xyz;
  vNormalW=normalize(mat3(mw)*normal);
  vUv=(uUvMat*vec3(uv,1.0)).xy;
  vec3 uvw=((vWorld-uProbeLo)/uProbeSpan*(uProbeDim-1.0)+0.5)/uProbeDim;
  vec3 st=textureLod(uProbe,clamp(uvw,0.0,1.0),0.0).rgb;
  vIndirect=st*st*uGiGain;
  gl_Position=projectionMatrix*viewMatrix*wp;
}
`;

export const propFragment = /* glsl */ `
${lightingPars}
${boxReflection}
${perturb}
uniform sampler2D uAlbedo; uniform sampler2D uNormal; uniform sampler2D uOrm; uniform sampler2D uGrain;
uniform vec3 uTint; uniform float uLift; uniform float uMetalScale; uniform float uRoughScale;
uniform float uRoughMin; uniform float uRoughMax; uniform float uSpecLevel; uniform float uNormalStrength;
uniform float uMicroStrength; uniform float uMicroScale; uniform float uReflGain; uniform float uSkyAmbient;
uniform vec3 uWaxEmission; uniform float uWaxEnergy; uniform float uBacklight;
varying vec3 vWorld; varying vec3 vNormalW; varying vec2 vUv; varying vec3 vIndirect;
varying vec3 vLocal; varying float vFabric; varying float vBatch;
void main(){
  vec3 world=vWorld;
  vec4 alb=texture(uAlbedo,vUv);
#ifdef BANNER
  // render/banner.gdshader: tinta cor de vinho velha sobre o pano pendurado.
  {
    vec3 packed0=texture(uOrm,vUv).rgb;
    vec4 speck=texture(uGrain,vUv*21.);
    float cloth=smoothstep(.35,.65,vFabric);
    vec2 thread=vUv*vec2(1080.,760.);
    vec2 weave=sin(thread*6.2831853)*clamp(1.-fwidth(thread)*1.75,0.,1.);
    float lint=(weave.x*.6+weave.y*.4)*.095+speck.b*.13;
    float grey=dot(alb.rgb,vec3(.27,.59,.14));
    float shade=clamp(grey/.26,.45,1.30);
    float streak=texture(uGrain,vec2(vLocal.x*.23+vBatch*5.,vLocal.y*.055)).a;
    float blotch=texture(uGrain,vLocal.xy*.31+vec2(vBatch*3.,vBatch)).b;
    float worn=smoothstep(.34,.78,streak*.58+blotch*.42);
    vec3 wine=mix(vec3(.060,.024,.033),vec3(.150,.074,.078),worn);
    float bare=smoothstep(.62,.90,blotch*.6+speck.a*.4)*mix(.25,.60,vBatch);
    wine=mix(wine,vec3(.125,.108,.100),bare);
    float grime=(1.-smoothstep(.2,2.6,vLocal.y))*(.35+.45*speck.a);
    vec3 faded=wine*shade*(.82+lint)*mix(.86,1.12,vBatch)*(1.-.55*grime);
    vec3 fa=mix(alb.rgb*vec3(.30,.27,.25),faded*.88,cloth);
    float fringe=(1.-smoothstep(.25,1.9,vLocal.y))*cloth;
    if(alb.a*(1.-fringe*smoothstep(.71,.86,speck.a))<.65) discard;
    float rough=mix(packed0.g,.93+lint*.2,cloth);
    float metal=packed0.b*(1.-cloth);
    float fold=packed0.r*sqrt(packed0.r);
    float ao=mix(packed0.r,fold,cloth);
    vec3 wn0=normalize(vNormalW)*(gl_FrontFacing?1.0:-1.0);
    vec3 nm=texture(uNormal,vUv).rgb; nm.xy+=weave*.038*cloth;
    vec3 nn=perturbNormal(wn0,world,vUv,clamp(nm,0.,1.),mix(1.35,.80,cloth));
    Surf s; s.albedo=fa; s.rough=rough; s.metal=metal; s.spec=mix(.5,.10,cloth);
    s.n=nn; s.v=normalize(cameraPosition-world); s.p=world;
    float creases=mix(1.,mix(1.,fold,.85),cloth);
    float wsh=cloth;
    vec3 vv=s.v;
    // banner.gdshader light(): luz que envolve a dobra, fogo dessaturado, translucidez vermelha.
    #define BLIGHT(L,LC) { float facing=dot(nn,L); float wrap=.38*wsh; float lit=clamp((facing+wrap)/(1.+wrap),0.,1.);       float g=dot(LC,vec3(.2126,.7152,.0722)); vec3 tinted=mix(LC,vec3(g),.58*wsh);       col+=tinted*lit*creases/PI*fa;       float through=clamp(-facing*.85+.15,0.,1.)*thin; col+=tinted*through*vec3(.62,.25,.26)*creases/PI;       vec3 hw=normalize(L+vv); float gloss=mix(120.,6.,rough);       col+=LC*pow(max(0.,dot(nn,hw)),gloss)*(gloss+2.)/8.*max(0.,facing)*mix(.02+.20*metal,.004,wsh)/PI; }
    float thin=cloth*clamp(.10+.30*worn+.45*bare+.40*(1.-smoothstep(1.2,2.9,vLocal.y)),0.,1.)*(.35+.9*speck.b);
    vec3 col=vec3(0.);
    { vec3 L=uKeyDir; vec3 LC=uKeyCol*keyShadow(world,wn0); BLIGHT(L,LC) }
    if(uRimOn>0.5){ vec3 L=uRimDir; vec3 LC=uRimCol; BLIGHT(L,LC) }
    for(int i=0;i<NFIRE;i++){
      vec3 rel=uFirePos[i].xyz-world; float d=length(rel);
      if(d>uFirePos[i].w) continue;
      vec3 L=rel/d; vec3 LC=uFireCol[i].rgb*omniAtten(d,uFirePos[i].w,uFireCol[i].w); BLIGHT(L,LC)
    }
    for(int i=0;i<NSPOT;i++){
      vec4 sp=uSpotPos[i]; if(sp.w<=0.) continue;
      vec3 rel=sp.xyz-world; float d=length(rel); if(d>sp.w) continue;
      vec3 L=rel/d; float scos=dot(-L,uSpotDir[i].xyz); if(scos<=uSpotDir[i].w) continue;
      float rim=max(1e-4,(1.-scos)/(1.-uSpotDir[i].w));
      vec3 LC=uSpotCol[i].rgb*omniAtten(d,sp.w,uSpotCol[i].w)*(1.-pow(rim,abs(uSpotExp[i]))); BLIGHT(L,LC)
    }
    col+=fa*vIndirect*ao;
    gl_FragColor=vec4(applyFog(col,world),1.);
    return;
  }
#endif
  vec3 base=alb.rgb*uTint;
  vec3 packed=texture(uOrm,vUv).rgb;
  vec3 wn0=normalize(vNormalW)*(gl_FrontFacing?1.0:-1.0);
  vec3 wa=abs(wn0);
  vec2 muv=wa.y>max(wa.x,wa.z)?world.xz:(wa.x>wa.z?world.zy:world.xy);
  vec4 micro=texture(uGrain,muv*uMicroScale);
  float grit=(micro.b-.5)*2.;
  base=base*(1.+grit*uMicroStrength*.45)+vec3(uLift)*(.45+.55*packed.r);
  vec3 linAlbedo=max(base,vec3(0.));
  float rough=clamp(packed.g*uRoughScale+grit*.045,uRoughMin,uRoughMax);
  float metal=clamp(packed.b*uMetalScale,0.,.95);
  float ao=mix(.35,1.,packed.r);
  vec3 nm=texture(uNormal,vUv).rgb;
  nm.xy=clamp(nm.xy+(micro.rg-.5)*uMicroStrength*.35,0.,1.);
  vec3 nn=perturbNormal(wn0,world,vUv,nm,uNormalStrength);

  Surf s; s.albedo=linAlbedo; s.rough=rough; s.metal=metal; s.spec=uSpecLevel;
  s.n=nn; s.v=normalize(cameraPosition-world); s.p=world;
  float sh=keyShadow(world,wn0);
  // AO_LIGHT_AFFECT .35 do original: a oclusão pintada também fecha um pouco da luz direta.
  vec3 col=directLight(s,sh)*mix(1.0,ao,.35);
  if(uBacklight>0.0){
    // Cera translúcida: o fogo atravessa as velas.
    vec3 back=vec3(0.);
    for(int i=0;i<NFIRE;i++){
      vec3 rel=uFirePos[i].xyz-world; float d=length(rel);
      if(d>uFirePos[i].w) continue;
      back+=uFireCol[i].rgb*omniAtten(d,uFirePos[i].w,uFireCol[i].w)*max(0.,-dot(wn0,rel/d));
    }
    col+=back*vec3(.54,.23,.06)*uBacklight*linAlbedo/PI;
  }
  vec3 toEye=s.v;
  float facing=clamp(dot(wn0,toEye),0.,1.);
  float up=wn0.y*.5+.5;
  float skySide=mix(.60,1.15,up);
  vec3 skyFill=mix(vec3(.022,.024,.032),vec3(.088,.104,.145),up)*uSkyAmbient;
  vec3 room=vIndirect*skySide+skyFill;
  vec3 diffuseEnv=linAlbedo*(1.-metal*.85)*room*ao;
  float grazing=pow(1.-facing,4.5);
  vec3 f0=mix(vec3(.04*uSpecLevel*2.),linAlbedo,metal);
  vec3 fres=f0+(max(vec3(1.-rough),f0)-f0)*grazing*mix(.4,1.,metal);
  vec3 specEnv=room*.65;
  if(uBoxOn>0.5){
    vec3 refl=reflect(-toEye,wn0);
    specEnv=boxReflection(world,refl,1.8+rough*4.5);
  }
  vec3 rim=room*pow(1.-facing,3.4)*(1.-metal)*.14*ao;
  vec3 wax=uWaxEmission*uWaxEnergy*(.45+.55*up);
  col+=diffuseEnv+specEnv*fres*mix(uReflGain*.45,uReflGain,metal)*ao+rim+wax;
  col=applyFog(col,world);
  gl_FragColor=vec4(col,1.0);
}
`;
