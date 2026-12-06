// Trechos GLSL compartilhados. Convenções do Godot 4.7 (Forward+) reproduzidas à mão:
// energia de luz × PI, atenuação omni (1-(d/r)^4)^2 · d^-decay, cone de spot com rim^exp,
// lightmap somado como irradiância (sem 1/PI), névoa exponencial com perspectiva aérea.

export const NFIRE = 24;
export const NSPOT = 9;

export const lightingPars = /* glsl */ `
#define NFIRE ${NFIRE}
#define NSPOT ${NSPOT}
#ifndef PI
#define PI 3.141592653589793
#endif
uniform float uTime;
uniform vec3 uKeyDir;      // direção PARA a luz principal (núcleo da galáxia)
uniform vec3 uKeyCol;      // cor linear × energia × PI
uniform vec3 uRimDir;
uniform vec3 uRimCol;
uniform float uRimOn; uniform float uRimGain;      // luz de contorno só nas peças altas (camada 16 do original)
uniform sampler2DShadow uShadow;
uniform mat4 uShadowMat;
uniform vec4 uFirePos[NFIRE];   // xyz, alcance
uniform vec4 uFireCol[NFIRE];   // rgb já multiplicado, w = expoente de atenuação
uniform vec4 uSpotPos[NSPOT];   // xyz, alcance
uniform vec4 uSpotDir[NSPOT];   // direção do cone, cos do corte
uniform vec4 uSpotCol[NSPOT];   // rgb, w = expoente de atenuação
uniform float uSpotExp[NSPOT];  // expoente angular
uniform float uOwnFire;         // 1 = tigela de braseiro: o fogo não ilumina a própria tigela
uniform vec3 uFogCol;
uniform float uFogDensity;
uniform float uFogAerial;
uniform samplerCube uSkyRad;    // brilho difuso da galáxia (passo de cubemap do céu)

// Superfícies com lightmap ignoram as luzes BAKE_STATIC (spots das claraboias e marcadores).
float gSkipStatic=0.0;
float pow4(float x){ float y=x*x; return y*y; }

float D_GGX(float NoH, float a){
  float a2=a*a; float f=(NoH*a2-NoH)*NoH+1.0;
  return a2/(PI*f*f+1e-7);
}
float V_SmithGGX(float NoV, float NoL, float a){
  float a2=a*a;
  float gv=NoL*sqrt(NoV*NoV*(1.0-a2)+a2);
  float gl=NoV*sqrt(NoL*NoL*(1.0-a2)+a2);
  return 0.5/max(gv+gl,1e-5);
}
vec3 F_Schlick(vec3 f0, float VoH){
  float f=pow(1.0-VoH,5.0);
  return f0+(vec3(1.0)-f0)*f;
}

struct Surf { vec3 albedo; float rough; float metal; float spec; vec3 n; vec3 v; vec3 p; };

vec3 brdf(Surf s, vec3 l, vec3 lc){
  float NoL=dot(s.n,l);
  if(NoL<=0.0) return vec3(0.0);
  vec3 h=normalize(l+s.v);
  float NoV=max(dot(s.n,s.v),1e-4);
  float NoH=max(dot(s.n,h),0.0);
  float VoH=max(dot(s.v,h),0.0);
  float a=max(s.rough*s.rough,0.002);
  vec3 f0=mix(vec3(0.16*s.spec*s.spec),s.albedo,s.metal);
  vec3 F=F_Schlick(f0,VoH);
  vec3 specular=F*(D_GGX(NoH,a)*V_SmithGGX(NoV,NoL,a));
  vec3 diffuse=s.albedo*(1.0-s.metal)/PI;
  return (diffuse+specular)*lc*NoL;
}

float keyShadow(vec3 p, vec3 n){
  vec4 sc=uShadowMat*vec4(p+n*0.06+uKeyDir*0.05,1.0);
  vec3 c=sc.xyz/sc.w;
  if(c.x<0.0||c.x>1.0||c.y<0.0||c.y>1.0||c.z>1.0) return 1.0;
  vec2 texel=vec2(1.0/4096.0);
  float sum=0.0;
  // Disco de Poisson girado por pixel: penumbra larga como a do núcleo (fonte extensa).
  const vec2 k[12]=vec2[12](vec2(-.326,-.406),vec2(-.840,-.074),vec2(-.696,.457),vec2(-.203,.621),
    vec2(.962,-.195),vec2(.473,-.480),vec2(.519,.767),vec2(.185,-.893),vec2(.507,.064),vec2(.896,.412),
    vec2(-.322,-.933),vec2(-.792,-.598));
  float ang=fract(sin(dot(floor(gl_FragCoord.xy),vec2(12.9898,78.233)))*43758.5453)*6.2831;
  mat2 r=mat2(cos(ang),sin(ang),-sin(ang),cos(ang));
  // Metade dos pontos do disco por pixel, alternando em xadrez: o MSAA e a penumbra larga
  // escondem o padrão e o custo cai pela metade.
  int off=int(mod(floor(gl_FragCoord.x)+floor(gl_FragCoord.y),2.0));
  for(int i=0;i<6;i++){
    sum+=textureGrad(uShadow,vec3(c.xy+r*k[i*2+off]*texel*2.2,c.z-0.0006),vec2(0.),vec2(0.));
  }
  // shadow_opacity = .86 no original: a sombra deixa passar 14% da luz principal.
  return mix(0.14,1.0,sum/6.0);
}

float omniAtten(float d, float range, float decay){
  float nd=d/range; nd*=nd; nd*=nd; nd=max(1.0-nd,0.0); nd*=nd;
  return nd*pow(max(d,1e-4),-decay);
}

// Luz direta de todas as fontes de tempo real.
vec3 directLight(Surf s, float shadow){
  vec3 acc=brdf(s,uKeyDir,uKeyCol)*shadow;
  // uRimOn: 0 desliga; acima disso é a saturação do contorno (rocha azul de luar, alvenaria neutra).
  if(uRimOn>0.01) acc+=brdf(s,uRimDir,mix(vec3(dot(uRimCol,vec3(.2126,.7152,.0722))),uRimCol,uRimOn)*uRimGain);
  for(int i=0;i<NFIRE;i++){
    vec4 fp=uFirePos[i];
    vec3 rel=fp.xyz-s.p;
    float d2=dot(rel,rel);
    if(d2>fp.w*fp.w) continue;
    float d=sqrt(d2);
    vec3 l=rel/d;
    if(uOwnFire>0.5 && d<1.05) continue;
    float att=omniAtten(d,fp.w,uFireCol[i].w);
    // A tigela fica entre a chama e o próprio pé: cone negativo de 44° para baixo.
    float scos=max(dot(-l,vec3(0.,-1.,0.)),0.7193);
    float rim=max(1e-4,(1.0-scos)/(1.0-0.7193));
    att*=1.0-0.72*(1.0-pow(rim,0.34));
    acc+=brdf(s,l,uFireCol[i].rgb*att);
  }
  for(int i=0;i<NSPOT;i++){
    vec4 sp=uSpotPos[i];
    if(sp.w<=0.0) continue;
    if(uSpotExp[i]<0.0 && gSkipStatic>0.5) continue;
    vec3 rel=sp.xyz-s.p;
    float d=length(rel);
    if(d>sp.w) continue;
    vec3 l=rel/d;
    float cutoff=uSpotDir[i].w;
    float scos=dot(-l,uSpotDir[i].xyz);
    if(scos<=cutoff) continue;
    float rim=max(1e-4,(1.0-scos)/(1.0-cutoff));
    float att=omniAtten(d,sp.w,uSpotCol[i].w)*(1.0-pow(rim,abs(uSpotExp[i])));
    acc+=brdf(s,l,uSpotCol[i].rgb*att);
  }
  return acc;
}

// Reflexo do céu difuso (fonte de reflexo do ambiente no original).
vec3 envBrdf(Surf s, vec3 rad, float occlusion){
  float NoV=max(dot(s.n,s.v),1e-4);
  vec3 f0=mix(vec3(0.16*s.spec*s.spec),s.albedo,s.metal);
  // Aproximação analítica do BRDF de ambiente (Karis).
  vec4 c0=vec4(-1.,-0.0275,-0.572,0.022); vec4 c1=vec4(1.,0.0425,1.04,-0.04);
  vec4 rr=s.rough*c0+c1;
  float a004=min(rr.x*rr.x,exp2(-9.28*NoV))*rr.x+rr.y;
  vec2 ab=vec2(-1.04,1.04)*a004+rr.zw;
  return rad*(f0*ab.x+ab.y)*occlusion;
}
vec3 envSpec(Surf s, float occlusion){
  vec3 r=reflect(-s.v,s.n);
  return envBrdf(s,textureLod(uSkyRad,r,s.rough*6.0).rgb,occlusion);
}

vec3 applyFog(vec3 col, vec3 p){
  vec3 dv=p-cameraPosition;
  float dist=length(dv);
  float amt=1.0-exp(-dist*uFogDensity);
  vec3 sky=textureLod(uSkyRad,dv/dist,4.0).rgb;
  vec3 fc=mix(uFogCol,sky,uFogAerial);
  return mix(col,fc,amt);
}

// Volume de sondas assadas (render/probes.gd): rgb guardado em raiz quadrada.
uniform highp sampler3D uProbe;
uniform vec3 uProbeLo; uniform vec3 uProbeSpan; uniform vec3 uProbeDim;
vec4 probeAt(vec3 w){
  vec3 uvw=((w-uProbeLo)/uProbeSpan*(uProbeDim-1.0)+0.5)/uProbeDim;
  return textureLod(uProbe,clamp(uvw,0.0,1.0),0.0);
}
`;

// Amostragem bicúbica (B-spline) de um atlas com 4 leituras bilineares: o lightmap do
// original tem ladrilhos de 64 px por peça e o Godot o filtra em bicúbico.
export const bicubic = /* glsl */ `
vec4 cubicW(float v){
  vec4 n=vec4(1.0,2.0,3.0,4.0)-v; vec4 s=n*n*n;
  float x=s.x; float y=s.y-4.0*s.x; float z=s.z-4.0*s.y+6.0*s.x; float w=6.0-x-y-z;
  return vec4(x,y,z,w)*(1.0/6.0);
}
vec3 textureBicubic(sampler2D t, vec2 uv, vec2 size){
  vec2 inv=1.0/size; uv=uv*size-0.5; vec2 f=fract(uv); uv-=f;
  vec4 xc=cubicW(f.x); vec4 yc=cubicW(f.y);
  vec4 c=uv.xxyy+vec2(-0.5,1.5).xyxy;
  vec4 s=vec4(xc.xz+xc.yw,yc.xz+yc.yw);
  vec4 o=c+vec4(xc.yw,yc.yw)/s;
  o*=inv.xxyy;
  vec3 s0=texture(t,o.xz).rgb, s1=texture(t,o.yz).rgb, s2=texture(t,o.xw).rgb, s3=texture(t,o.yw).rgb;
  float sx=s.x/(s.x+s.y), sy=s.z/(s.z+s.w);
  return mix(mix(s3,s2,sx),mix(s1,s0,sx),sy);
}
`;

// Sistema de vértice comum: suporta instâncias.
export const worldVertex = /* glsl */ `
vec4 localPos=vec4(position,1.0);
mat4 mw=modelMatrix;
#ifdef USE_INSTANCING
mw=modelMatrix*instanceMatrix;
#endif
vec4 wp=mw*localPos;
vWorld=wp.xyz;
vNormalW=normalize(mat3(mw)*normal);
`;
