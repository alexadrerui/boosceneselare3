// render/cosmos.gdshaderinc: a galáxia/nebulosa do teto e do céu, mesmas constantes.
export const cosmos = /* glsl */ `
uniform sampler2D uGalaxy; uniform sampler2D uStars;
uniform vec3 uSkyCentre; uniform vec3 uSkyAlong; uniform vec3 uSkyPole;
const float sky_gain=1.42, sky_contrast=1.16, sky_shoulder=.95;
const vec3 night_floor=vec3(.013,.016,.031);
const float show_gain=.66, show_knee=.15, show_shoulder=.46, show_floor=2.6;
#define TAU 6.283185307179586
vec2 galacticUv(vec3 ray){
  return vec2(.5+atan(dot(ray,uSkyAlong),dot(ray,uSkyCentre))/TAU,.5-asin(clamp(dot(ray,uSkyPole),-1.,1.))/3.141592653589793);
}
vec3 srgbToLin(vec3 c){ return mix(c/12.92,pow((c+.055)/1.055,vec3(2.4)),step(.04045,c)); }
vec3 cloudLight(vec3 e, float farArm){
  float l=dot(e,vec3(.2126,.7152,.0722));
  vec3 cloud=e*pow(max(l,.0004),sky_contrast-1.)*sky_gain*(1.+3.0*farArm);
  float peak=max(cloud.r,max(cloud.g,cloud.b));
  return cloud*(sky_shoulder/(sky_shoulder+max(0.,peak-.34)));
}
vec3 cloudShown(vec3 e, float farArm, vec3 dir){
  float l=dot(e,vec3(.2126,.7152,.0722));
  float lon=atan(dot(dir,uSkyAlong),dot(dir,uSkyCentre));
  float lat=asin(clamp(dot(dir,uSkyPole),-1.,1.));
  float core=exp(-.5*(lon*lon/.085+lat*lat/.030));
  float rim=smoothstep(.05,.24,abs(lat));
  vec3 cloud=e*pow(max(l,.0004),sky_contrast-1.)*show_gain*(1.+3.0*farArm);
  float grey=dot(cloud,vec3(.2126,.7152,.0722));
  cloud=max(vec3(0.),mix(vec3(grey),cloud,mix(1.55,1.12,core)));
  cloud*=mix(mix(vec3(.62,.80,1.26),vec3(.90,.66,1.24),rim),vec3(1.05,.90,.72),core);
  float peak=max(cloud.r,max(cloud.g,cloud.b));
  return cloud/(1.+max(0.,peak-show_knee)/show_shoulder);
}
// Amostragem da faixa sem a costura do atan: derivadas tomadas de uma longitude contínua.
vec3 galaxyTex(sampler2D t, vec2 uv){
  vec2 uvA=uv; vec2 uvB=vec2(fract(uv.x+.5)-.5,uv.y);
  vec2 dA=fwidth(uvA), dB=fwidth(uvB);
  vec2 dx=dFdx(uvA), dy=dFdy(uvA);
  if(dA.x>dB.x){ dx=dFdx(uvB); dy=dFdy(uvB); }
  return textureGrad(t,uv,dx,dy).rgb;
}
vec3 layeredSky(vec3 ray, float seconds, vec2 parallax){
  vec3 dir=normalize(ray);
  vec2 uv=galacticUv(dir);
  vec2 drift=vec2(seconds*.0000014,0.);
  float farArm=smoothstep(.55,-.85,dot(dir,uSkyCentre));
  vec3 emission=galaxyTex(uGalaxy,uv+drift+parallax);
  vec3 halo=textureLod(uGalaxy,uv+drift,5.5).rgb;
  vec3 star=galaxyTex(uStars,uv+drift);
  float peak=max(star.r,max(star.g,star.b));
  float glare=dot(emission,vec3(.2126,.7152,.0722));
  star*=smoothstep(.010,.085,peak)*(1.-.80*smoothstep(.10,.50,glare));
  float latitude=abs(dot(dir,uSkyPole));
  vec3 nf=srgbToLin(night_floor);
  vec3 depth=nf*show_floor*(1.+2.4*exp(-latitude*2.6));
  return cloudShown(emission,farArm,dir)+cloudShown(halo,0.,dir)*.30+depth+star*(1.75+3.1*peak*peak);
}
vec3 skyGlow(vec3 ray, float lod){
  vec3 dir=normalize(ray);
  float farArm=smoothstep(.55,-.85,dot(dir,uSkyCentre));
  return cloudLight(textureLod(uGalaxy,galacticUv(dir),lod).rgb,farArm)+srgbToLin(night_floor);
}
`;

export const skyVertex = /* glsl */ `
varying vec3 vWorld;
void main(){
  vec4 wp=modelMatrix*vec4(position,1.0);
  vWorld=wp.xyz;
  gl_Position=projectionMatrix*viewMatrix*wp;
#ifdef SKYDOME
  gl_Position.z=gl_Position.w*0.99999;
#endif
}
`;

export const skyFragment = /* glsl */ `
${cosmos}
uniform float uTime; uniform float uPulse;
varying vec3 vWorld;
void main(){
  vec3 ray=vWorld-cameraPosition;
#ifdef SKYDOME
  gl_FragColor=vec4(layeredSky(ray,0.0,vec2(0.)),1.0);
#else
  vec2 parallax=vec2(cameraPosition.x,-cameraPosition.z)*.000012;
  gl_FragColor=vec4(layeredSky(ray,uTime,parallax)*(1.+uPulse*.62),1.0);
#endif
}
`;

// Passo de cubemap do céu: o brilho borrado que alimenta ambiente e reflexos.
export const skyGlowFragment = /* glsl */ `
${cosmos}
varying vec3 vWorld;
void main(){
  gl_FragColor=vec4(skyGlow(vWorld-cameraPosition,5.5),1.0);
}
`;
