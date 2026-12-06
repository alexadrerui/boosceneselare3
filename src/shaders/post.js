const VSTEPS = +(new URLSearchParams(location.search).get('vsteps') || 24);
// Névoa volumétrica (meia resolução), brilho (glow níveis 3 e 5) e tonemap ACES do Godot.

export const fullVertex = /* glsl */ `
varying vec2 vUv;
void main(){ vUv=uv; gl_Position=vec4(position.xy,0.,1.); }
`;

export const volumeFragment = /* glsl */ `
precision highp float;
#define NF 8
#define NS 12
#define PI 3.141592653589793
uniform sampler2D uDepth; uniform mat4 uInvProj; uniform mat4 uCamWorld; uniform vec3 uCam;
uniform vec2 uRes; uniform float uTime;
uniform sampler2DShadow uShadow; uniform mat4 uShadowMat;
uniform vec3 uKeyDir; uniform vec3 uKeyCol;
uniform vec4 uFirePos[NF]; uniform vec4 uFireCol[NF];
uniform vec4 uSpotPos[NS]; uniform vec4 uSpotDir[NS]; uniform vec4 uSpotCol[NS]; uniform float uSpotExp[NS];
uniform float uShaftEnergy[6]; uniform vec4 uShaftFoot[6]; uniform vec4 uShaftAxis[6]; uniform vec3 uShaftTint[6]; uniform vec3 uShaftCenter[6];
uniform sampler2D uDrift;
uniform float uWaterY; uniform vec3 uMistTint; uniform vec3 uHazeTint; uniform vec3 uCurtainTint; uniform vec3 uAlbedo;
uniform float uDensity; uniform float uAniso; uniform float uMaxDist; uniform float uShaftGain; uniform float uMistGlow;
uniform vec3 uAmbient;
varying vec2 vUv;

float hg(float c, float g){ float g2=g*g; return (1.-g2)/(4.*PI*pow(max(1.+g2-2.*g*c,1e-4),1.5)); }
float omniAtten(float d, float range, float decay){
  float nd=d/range; nd*=nd; nd*=nd; nd=max(1.0-nd,0.0); nd*=nd;
  return nd*pow(max(d,1e-4),-decay);
}
float ign(vec2 p){ return fract(52.9829189*fract(dot(p,vec2(0.06711056,0.00583715)))); }

// Névoa rasteira sobre a água, a via e a arena (render/mist.gdshader).
float mist(vec3 w, vec3 lens){
  vec3 lo=vec3(-42.,uWaterY+1.15-1.3,18.-84.);
  vec3 uvw=(w-lo)/vec3(84.,2.6,168.);
  if(any(lessThan(uvw,vec3(0.)))||any(greaterThan(uvw,vec3(1.)))) return 0.;
  vec2 p=w.xz;
  float wide=textureLod(uDrift,p*.017+vec2(.0026,.0014)*uTime,0.).a;
  float small=textureLod(uDrift,p*.049-vec2(.0038,.0021)*uTime,0.).b;
  float patches=smoothstep(.30,.74,wide*.62+small*.38);
  float rise=smoothstep(0.,.14,uvw.y)*pow(max(0.,1.-uvw.y),mix(3.2,1.5,patches));
  vec2 e=smoothstep(vec2(0.),vec2(.06),uvw.xz)*smoothstep(vec2(0.),vec2(.06),1.-uvw.xz);
  float near=smoothstep(2.5,12.,distance(w,lens));
  float dais=mix(.30,1.,smoothstep(16.,25.,length(p)));
  return .95*patches*rise*e.x*e.y*near*dais;
}
// Bancos de bruma entre os vãos (elipsóides de 80×15×40 m).
float haze(vec3 w){
  float d=0.;
  vec3 c[3]=vec3[3](vec3(-13.,27.,58.),vec3(12.,33.,6.),vec3(-4.,24.,-44.));
  for(int i=0;i<3;i++){
    vec3 q=(w-c[i])/vec3(40.,7.5,20.);
    float r=length(q);
    d+=.011*clamp((1.-r)*1.8,0.,1.);
  }
  return d;
}
// Cortinas laterais entre pilares e rocha (render/side_haze.gdshader).
float curtain(vec3 w){
  float side=sign(w.x);
  vec3 lo=vec3(side*32.-12.,uWaterY+17.-18.,14.-88.);
  vec3 uvw=(w-lo)/vec3(24.,36.,176.);
  if(any(lessThan(uvw,vec3(0.)))||any(greaterThan(uvw,vec3(1.)))) return 0.;
  if(side>0.) uvw.xz=1.-uvw.xz;
  float wide=textureLod(uDrift,w.zy*vec2(.0105,.019)+vec2(.0016,.0005)*uTime,0.).a;
  float small=textureLod(uDrift,w.zy*vec2(.031,.047)-vec2(.0021,.0003)*uTime+w.x*.013,0.).b;
  float banks=smoothstep(.22,.78,wide*.64+small*.36);
  vec3 e=smoothstep(vec3(0.),vec3(.22,.10,.05),uvw)*smoothstep(vec3(0.),vec3(.10,.30,.05),1.-uvw);
  float settle=mix(.30,1.,pow(max(0.,1.-uvw.y),1.5));
  return (side<0.?.038:.085)*mix(.35,1.,banks)*e.x*e.y*e.z*settle;
}
// Fachos que descem do núcleo pela abertura das nervuras (render/shaft.gdshader).
float shaft(vec3 w, int i, out float shape){
  vec3 axis=uShaftAxis[i].xyz; float len=uShaftAxis[i].w;
  vec3 rel=w-uShaftCenter[i];
  float along=dot(rel,axis)/len+.5;
  shape=0.;
  if(along<0.||along>1.) return 0.;
  vec3 radial=rel-axis*dot(rel,axis);
  float r=uShaftFoot[i].w;
  vec3 ax1=normalize(cross(axis,vec3(0.,0.,1.)));
  vec3 ax2=cross(axis,ax1);
  vec2 section=vec2(dot(radial,ax1),dot(radial,ax2))/r;
  if(max(abs(section.x),abs(section.y))>1.) return 0.;
  float height=1.-along;
  float radius=mix(.30,.99,height);
  float across=length(section)/radius;
  float sheets=textureLod(uDrift,vec2(section.x*.9+section.y*.35,.31+uTime*.0015),0.).a;
  float grain=textureLod(uDrift,w.xz*.045+vec2(0.,w.y*.03-uTime*.004),0.).b;
  float rays=mix(.45,1.,smoothstep(.30,.68,sheets))*mix(.70,1.,grain);
  float soft=pow(max(0.,1.-across*across),1.6)*rays;
  shape=soft*smoothstep(0.,.10,height)*(1.-smoothstep(.62,1.,height))*mix(1.,.55,height);
  return .030*shape;
}

void main(){
  vec2 uv=vUv;
  float depth=texture(uDepth,uv).r;
  vec4 ndc=vec4(uv*2.-1.,depth*2.-1.,1.);
  vec4 vp=uInvProj*ndc; vp/=vp.w;
  vec3 wp=(uCamWorld*vp).xyz;
  vec3 ro=uCam;
  vec3 rd=wp-ro;
  float sceneDist=length(rd);
  rd/=sceneDist;
  // volumetric_fog_sky_affect = 0: o céu fica limpo.
  if(depth>=1.0){ gl_FragColor=vec4(0.,0.,0.,1.); return; }
  float maxT=min(sceneDist,uMaxDist);
  const int N=${VSTEPS};
  float jitter=ign(gl_FragCoord.xy);
  vec3 inscatter=vec3(0.); float trans=1.;
  float prevT=0.;
  float cKey=dot(rd,uKeyDir);
  float phaseKey=hg(cKey,uAniso);
  // Só as luzes cuja esfera de alcance encosta no segmento do raio entram no laço.
  int fireIdx[NF]; int nFire=0;
  for(int k=0;k<NF;k++){
    vec3 c=uFirePos[k].xyz-ro; float tc=clamp(dot(c,rd),0.,maxT);
    vec3 q=c-rd*tc;
    if(dot(q,q)<uFirePos[k].w*uFirePos[k].w){ fireIdx[nFire]=k; nFire++; }
  }
  int spotIdx[NS]; int nSpot=0;
  for(int k=0;k<NS;k++){
    vec4 sp=uSpotPos[k]; if(sp.w<=0.) continue;
    vec3 c=sp.xyz-ro; float tc=clamp(dot(c,rd),0.,maxT);
    vec3 q=c-rd*tc;
    if(dot(q,q)<sp.w*sp.w){ spotIdx[nSpot]=k; nSpot++; }
  }
  int shaftIdx[6]; int nShaft=0;
  for(int k=0;k<6;k++){
    float hl=uShaftAxis[k].w*.5; float rr=uShaftFoot[k].w*1.42;
    float br=sqrt(hl*hl+rr*rr);
    vec3 c=uShaftCenter[k]-ro; float tc=clamp(dot(c,rd),0.,maxT);
    vec3 q=c-rd*tc;
    if(dot(q,q)<br*br){ shaftIdx[nShaft]=k; nShaft++; }
  }
  for(int i=0;i<N;i++){
    float f=(float(i)+jitter)/float(N);
    float t=maxT*f*f;
    float dt=t-prevT; prevT=t;
    if(dt<=0.) continue;
    vec3 p=ro+rd*t;
    float dm=mist(p,ro);
    float dh=haze(p);
    float dc=curtain(p);
    float ds=0.; vec3 emit=vec3(0.);
    for(int j=0;j<nShaft;j++){
      int s=shaftIdx[j];
      float shape; float d=shaft(p,s,shape);
      if(shape>0.){ ds+=d; emit+=uShaftTint[s]*uShaftEnergy[s]*3.0*shape*d; }
    }
    float inside=step(-46.,p.x)*step(p.x,46.)*step(p.y,62.)*step(-80.,p.z)*step(p.z,140.);
    float glob=uDensity*inside;
    float sigma=glob+dm+dh+dc+ds;
    vec3 alb=(uAlbedo*glob+uMistTint*dm+uHazeTint*dh+uCurtainTint*dc+vec3(.8)*ds)/max(sigma,1e-5);
    // Luz principal com a sombra estática do teto: os raios entre as nervuras.
    vec4 sc=uShadowMat*vec4(p,1.); vec3 c=sc.xyz/sc.w;
    float sh=1.;
    if(c.x>0.&&c.x<1.&&c.y>0.&&c.y<1.&&c.z<1.) sh=mix(.14,1.,textureGrad(uShadow,vec3(c.xy,c.z-.0006),vec2(0.),vec2(0.)));
    vec3 light=uKeyCol*sh*phaseKey;
    // Fogos: integral analítica de 1/d² no trecho [t0,t] (sem ruído de amostragem perto da
    // chama), corrigida para o expoente real e a janela de alcance no ponto mais próximo.
    float t0=t-dt;
    for(int j=0;j<nFire;j++){
      int k=fireIdx[j];
      vec3 c=uFirePos[k].xyz-ro;
      float tc=dot(c,rd);
      float h=max(sqrt(max(dot(c,c)-tc*tc,0.)),.05);
      float tcl=clamp(tc,t0,t);
      vec3 q=c-rd*tcl; float dcl=max(length(q),.05);
      float range=uFirePos[k].w;
      if(dcl>range) continue;
      float I=(atan((t-tc)/h)-atan((t0-tc)/h))/h;
      float nd=dcl/range; nd*=nd; nd*=nd; float wnd=max(1.-nd,0.); wnd*=wnd;
      float corr=pow(dcl,2.-uFireCol[k].w);
      light+=uFireCol[k].rgb*(I/dt)*corr*wnd*hg(dot(rd,q/dcl),uAniso);
    }
    for(int j=0;j<nSpot;j++){
      int k=spotIdx[j];
      vec4 sp=uSpotPos[k];
      vec3 rel=sp.xyz-p; float d=length(rel);
      if(d>sp.w) continue;
      vec3 l=rel/d; float cut=uSpotDir[k].w; float scos=dot(-l,uSpotDir[k].xyz);
      if(scos<=cut) continue;
      float rim=max(1e-4,(1.-scos)/(1.-cut));
      light+=uSpotCol[k].rgb*omniAtten(d,sp.w,uSpotCol[k].w)*(1.-pow(rim,uSpotExp[k]))*hg(dot(rd,l),uAniso);
    }
    vec3 src=sigma*alb*(light+uAmbient)+emit*uShaftGain+uMistTint*uMistGlow*dm;
    float ext=exp(-sigma*dt);
    // Integração analítica por passo (energia conservada mesmo com passos longos).
    inscatter+=trans*src*(1.-ext)/max(sigma,1e-5);
    trans*=ext;
    if(trans<.01) break;
  }
  gl_FragColor=vec4(inscatter,trans);
}
`;

// Reamostragem bilateral (profundidade) da névoa de meia resolução.
export const compositeFragment = /* glsl */ `
precision highp float;
uniform sampler2D uColor; uniform sampler2D uVolume; uniform sampler2D uDepth; uniform sampler2D uVolDepth;
uniform vec2 uVolRes; uniform float uNear; uniform float uFar;
varying vec2 vUv;
float lin(float d){ float z=d*2.-1.; return 2.*uNear*uFar/(uFar+uNear-z*(uFar-uNear)); }
void main(){
  vec3 col=texture(uColor,vUv).rgb;
  float d0=lin(texture(uDepth,vUv).r);
  vec2 px=1./uVolRes;
  vec2 base=vUv*uVolRes-.5; vec2 f=fract(base); vec2 b=(floor(base)+.5)*px;
  // 2×2 vizinhos com pesos bilineares × semelhança de profundidade; sem vizinho
  // compatível, usa o de profundidade mais próxima (bordas finas contra o céu).
  vec4 acc=vec4(0.); float wsum=0.;
  vec4 best=vec4(0.,0.,0.,1.); float bestD=1e9;
  for(int y=-1;y<=2;y++) for(int x=-1;x<=2;x++){
    vec2 suv=b+vec2(x,y)*px;
    float dv=lin(texture(uVolDepth,suv).r);
    vec2 o=vec2(x,y)-f;
    float wspace=exp(-dot(o,o)*0.7);
    float dd=abs(dv-d0);
    float w=wspace*exp(-dd/max(d0*0.05,0.03));
    vec4 sv=texture(uVolume,suv);
    // Amostra de um fundo mais distante: a névoa acumulada só vale até a profundidade do pixel.
    float r=clamp(d0/max(dv,1e-3),0.,1.);
    sv=vec4(sv.rgb*r,pow(max(sv.a,1e-4),r));
    acc+=sv*w; wsum+=w;
    float sc=dd+dot(o,o)*0.01*d0;
    if(sc<bestD){ bestD=sc; best=sv; }
  }
  vec4 v=wsum>1e-3 ? acc/wsum : best;
  vec3 o=col*v.a+v.rgb;
  // Um NaN aqui se espalharia pelo brilho inteiro.
  if(any(isnan(o))||any(isinf(o))) o=vec3(0.);
  gl_FragColor=vec4(o,1.);
}
`;

// Profundidade reduzida (mais próxima de 2×2) para a névoa de meia resolução.
export const depthDownFragment = /* glsl */ `
uniform sampler2D uDepth; uniform vec2 uSrcRes;
varying vec2 vUv;
void main(){
  vec2 px=1./uSrcRes;
  vec2 c=vUv;
  float a=texture(uDepth,c+px*vec2(-.5,-.5)).r, b=texture(uDepth,c+px*vec2(.5,-.5)).r;
  float d=texture(uDepth,c+px*vec2(-.5,.5)).r, e=texture(uDepth,c+px*vec2(.5,.5)).r;
  // xadrez min/max: preserva bordas finas dos dois lados
  float m=min(min(a,b),min(d,e));
  gl_FragColor=vec4(m,0.,0.,1.);
}
`;

export const brightFragment = /* glsl */ `
uniform sampler2D uSrc; uniform float uThreshold; uniform float uScale; uniform float uBloom; uniform float uExposure;
uniform vec2 uTexel;
varying vec2 vUv;
void main(){
  vec3 c=vec3(0.);
  c+=texture(uSrc,vUv+uTexel*vec2(-1.,-1.)).rgb; c+=texture(uSrc,vUv+uTexel*vec2(1.,-1.)).rgb;
  c+=texture(uSrc,vUv+uTexel*vec2(-1.,1.)).rgb;  c+=texture(uSrc,vUv+uTexel*vec2(1.,1.)).rgb;
  c*=.25*uExposure;
  float lum=max(c.r,max(c.g,c.b));
  vec3 g=c*uBloom+max(c-vec3(uThreshold),vec3(0.))*uScale;
  g=min(g,vec3(12.));
  gl_FragColor=vec4(g,1.);
}
`;

export const downFragment = /* glsl */ `
uniform sampler2D uSrc; uniform vec2 uTexel;
varying vec2 vUv;
void main(){
  vec3 c=texture(uSrc,vUv).rgb*4.;
  c+=texture(uSrc,vUv+uTexel*vec2(-1.,-1.)).rgb; c+=texture(uSrc,vUv+uTexel*vec2(1.,-1.)).rgb;
  c+=texture(uSrc,vUv+uTexel*vec2(-1.,1.)).rgb;  c+=texture(uSrc,vUv+uTexel*vec2(1.,1.)).rgb;
  gl_FragColor=vec4(c/8.,1.);
}
`;

export const blurFragment = /* glsl */ `
uniform sampler2D uSrc; uniform vec2 uDir;
varying vec2 vUv;
void main(){
  // Gaussiana de 9 taps em 5 leituras lineares.
  vec3 c=texture(uSrc,vUv).rgb*.2270270270;
  c+=texture(uSrc,vUv+uDir*1.3846153846).rgb*.3162162162;
  c+=texture(uSrc,vUv-uDir*1.3846153846).rgb*.3162162162;
  c+=texture(uSrc,vUv+uDir*3.2307692308).rgb*.0702702703;
  c+=texture(uSrc,vUv-uDir*3.2307692308).rgb*.0702702703;
  gl_FragColor=vec4(c,1.);
}
`;

export const finalFragment = /* glsl */ `
precision highp float;
uniform sampler2D uSrc; uniform sampler2D uGlow3; uniform sampler2D uGlow5;
uniform float uExposure; uniform float uWhite; uniform float uGlowIntensity;
uniform float uContrast; uniform float uSaturation; uniform vec2 uRes;
varying vec2 vUv;
vec3 acesGodot(vec3 color, float white){
  const float eb=1.8;
  const float A=0.0245786, B=0.000090537, C=0.983729, D=0.432951, E=0.238081;
  const mat3 rgb_to_rrt=mat3(vec3(0.59719*eb,0.35458*eb,0.04823*eb),vec3(0.07600*eb,0.90834*eb,0.01566*eb),vec3(0.02840*eb,0.13383*eb,0.83777*eb));
  const mat3 odt_to_rgb=mat3(vec3(1.60475,-0.53108,-0.07367),vec3(-0.10208,1.10813,-0.00605),vec3(-0.00327,-0.07276,1.07602));
  color*=rgb_to_rrt;
  vec3 ct=(color*(color+A)-B)/(color*(C*color+D)+E);
  ct*=odt_to_rgb;
  white*=eb;
  float wt=(white*(white+A)-B)/(white*(C*white+D)+E);
  return ct/wt;
}
vec3 toSrgb(vec3 c){ c=clamp(c,0.,1.); return mix(c*12.92,1.055*pow(c,vec3(1./2.4))-.055,step(.0031308,c)); }
float softlight(float b, float g){ return g<=.5 ? b-(1.-2.*g)*b*(1.-b) : b+(2.*g-1.)*((b<=.25?((16.*b-12.)*b+4.)*b:sqrt(b))-b); }
// Bicúbico simples para subir o brilho sem degraus.
vec3 smoothSample(sampler2D t, vec2 uv){
  vec2 size=vec2(textureSize(t,0));
  vec2 p=uv*size+.5; vec2 i=floor(p); vec2 f=p-i;
  f=f*f*f*(f*(f*6.-15.)+10.);
  return texture(t,(i+f-.5)/size).rgb;
}
void main(){
  vec3 c=texture(uSrc,vUv).rgb*uExposure;
  c=toSrgb(acesGodot(max(c,vec3(0.)),uWhite));
  vec3 g=(smoothSample(uGlow3,vUv)+smoothSample(uGlow5,vUv))*uGlowIntensity;
  g=toSrgb(acesGodot(g,uWhite));
  c=vec3(softlight(c.r,g.r*.5+.5),softlight(c.g,g.g*.5+.5),softlight(c.b,g.b*.5+.5));
  c=mix(vec3(.5),c,uContrast);
  float l=dot(c,vec3(.2126,.7152,.0722));
  c=mix(vec3(l),c,uSaturation);
  // Desbanding (use_debanding do original).
  float n=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(0.06711056,0.00583715))));
  c+=(n-.5)/255.;
  gl_FragColor=vec4(c,1.);
}
`;

// Suavização da névoa no espaço da tela, no lugar da grade grossa de froxels do Godot
// (volume_size 64 + detail_spread): cones estreitos viram bruma larga e some o ruído.
export const volBlurFragment = /* glsl */ `
precision highp float;
uniform sampler2D uSrc; uniform sampler2D uVolDepth; uniform vec2 uDir; uniform float uNear; uniform float uFar; uniform float uSigma;
varying vec2 vUv;
float lin(float d){ float z=d*2.-1.; return 2.*uNear*uFar/(uFar+uNear-z*(uFar-uNear)); }
void main(){
  float dr=texture(uVolDepth,vUv).r;
  vec4 c0=texture(uSrc,vUv);
  if(dr>=1.0){ gl_FragColor=c0; return; }
  float d0=lin(dr);
  vec4 acc=c0; float ws=1.;
  for(int i=1;i<=12;i++){
    float fi=float(i);
    float g=exp(-fi*fi/(2.*uSigma*uSigma));
    for(int sgn=-1;sgn<=1;sgn+=2){
      vec2 uv=vUv+uDir*fi*float(sgn);
      float dvr=texture(uVolDepth,uv).r;
      if(dvr>=1.0) continue;
      float dv=lin(dvr);
      vec4 v=texture(uSrc,uv);
      float w=g;
      if(dv>d0){ float r=d0/dv; v=vec4(v.rgb*r,pow(max(v.a,1e-4),r)); w*=mix(1.,.35,smoothstep(.0,.6,1.-r)); }
      else w*=.5*exp(-(d0-dv)/max(d0*.5,.5));
      acc+=v*w; ws+=w;
    }
  }
  gl_FragColor=acc/ws;
}
`;
