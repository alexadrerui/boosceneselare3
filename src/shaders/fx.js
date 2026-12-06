// Fogo, fumaça, brasas, pavios, carvão, poeira e fachos de luz (render/*.gdshader).

const fogT = /* glsl */ `
uniform float uFogDensity;
float fogTrans(vec3 w){ return exp(-length(w-cameraPosition)*uFogDensity); }
`;

export const flameVertex = /* glsl */ `
uniform float uTime;
varying vec2 vUv; varying float vOffset; varying float vVigour; varying vec3 vWorld;
void main(){
  mat4 mw=modelMatrix*instanceMatrix;
  vOffset=mw[3].x*1.31+mw[3].z*.72;
  vVigour=.86+.14*sin(uTime*(1.7+fract(vOffset)*1.1)+vOffset*5.);
  vUv=vec2(uv.x,1.0-uv.y);
  vec4 wp=mw*vec4(position,1.0);
  vWorld=wp.xyz;
  gl_Position=projectionMatrix*viewMatrix*wp;
}
`;
export const flameFragment = /* glsl */ `
uniform sampler2D uTurb; uniform float uTime;
uniform sampler2D uLateDepth; uniform vec2 uLateRes;
${fogT}
varying vec2 vUv; varying float vOffset; varying float vVigour; varying vec3 vWorld;
void main(){
  if(gl_FragCoord.z>texture(uLateDepth,gl_FragCoord.xy/uLateRes).r+1e-6) discard;
  vec2 p=vec2((vUv.x-.5)*2.,1.-vUv.y);
  float t=uTime*.78+vOffset;
  float y=p.y/vVigour;
  float slow=texture(uTurb,vec2(p.x*.31+vOffset,y*.42-t*.46)).a;
  vec2 warp=vec2((slow-.5)*.34*(.25+y),0.);
  float fast=texture(uTurb,vec2(p.x*.74,y*.95-t*1.05)+warp+vOffset*.37).b;
  float fine=texture(uTurb,vec2(p.x*1.9,y*2.3-t*1.9)+warp*2.+vOffset).a;
  float sway=(slow-.5)*(.16+y*.62)+sin(y*6.3-t*3.1)*y*.07;
  float across=abs(p.x-sway);
  float body=mix(.66,.05,pow(clamp(y,0.,1.),.55));
  float fuel=1.-across/body;
  // Como no original: o corpo afina e as pontas se partem em línguas separadas.
  fuel+=(fast-.5)*(.75+2.1*y)+(fine-.5)*(.25+.7*y);
  fuel-=y*.38+y*y*.50;
  float tongues=smoothstep(.02,.42,fuel)*smoothstep(0.,.07,p.y)*(1.-smoothstep(.82,1.,y));
  float core=smoothstep(.55,1.05,fuel)*(1.-smoothstep(.10,.62,y));
  float heat=clamp(fuel*(1.15-y*.75),0.,1.);
  vec3 colour=mix(vec3(1.25,.085,.006),vec3(3.1,.70,.055),smoothstep(.10,.55,heat));
  colour=mix(colour,vec3(4.6,2.25,.62),core);
  float a=tongues*(.30+.36*heat);
  gl_FragColor=vec4(colour*a*fogTrans(vWorld),1.0);
}
`;

export const smokeVertex = /* glsl */ `
uniform float uTime;
varying vec2 vUv; varying float vSeed; varying vec3 vWorld;
void main(){
  mat4 mw=modelMatrix*instanceMatrix;
  vec3 centre=mw[3].xyz;
  vec3 toward=cameraPosition-centre;
  vec3 right=normalize(vec3(toward.z,0.,-toward.x)+vec3(.0001,0.,0.));
  vSeed=centre.x*.37+centre.z*.82;
  float tall=6.4*length(mw[1].xyz);
  float wide=length(mw[0].xyz);
  vec2 guv=vec2(uv.x,1.0-uv.y);
  float h=(1.-guv.y)*tall*1.30;
  float t=uTime;
  float coil=sin(h*.92-t*.62+vSeed)*.085*h+sin(h*.41-t*.33+vSeed*2.3)*.11*h;
  vec3 lean=vec3(.030,0.,-.019)*h*sqrt(h)+vec3(-.6,0.,.8)*.03*sin(h*.27+t*.21+vSeed)*h;
  float across=position.x*wide*2.1;
  vec3 base=centre-vec3(0.,.5*tall,0.);
  vec3 world=base+vec3(0.,h,0.)+right*(across+coil)+lean;
  vUv=guv; vWorld=world;
  gl_Position=projectionMatrix*viewMatrix*vec4(world,1.);
}
`;
export const smokeFragment = /* glsl */ `
uniform sampler2D uTurb; uniform float uTime;
${fogT}
varying vec2 vUv; varying float vSeed; varying vec3 vWorld;
void main(){
  float y=clamp(1.-vUv.y,0.,1.);
  float t=uTime*.085+vSeed;
  float curl=texture(uTurb,vec2(vUv.x*.33+t*.11,y*.52-t)).a;
  float billow=texture(uTurb,vec2(vUv.x*.62-t*.17,y*.95-t*1.6)+curl*.21).b;
  float wisp=texture(uTurb,vec2(vUv.x*1.9+curl*.35,y*2.3-t*2.9)).a;
  float spread=.060+.44*pow(y,.82);
  float across=abs(vUv.x-.5-(curl-.5)*.30*y-(billow-.5)*.10)/spread;
  float column=exp(-across*across*2.6);
  float body=mix(.42,1.,smoothstep(.28,.72,billow*.66+wisp*.34));
  float fray=smoothstep(.10,.55,column+(wisp-.5)*.55*smoothstep(.2,.9,across));
  float fade=smoothstep(0.,.07,y)*pow(1.-y,1.25);
  float glow=exp(-y*9.5);
  vec3 smoke=mix(vec3(.085,.080,.082),vec3(.115,.122,.140),smoothstep(.12,.75,y));
  vec3 col=mix(smoke,vec3(.40,.13,.032),glow)+vec3(.9,.28,.05)*glow*glow*.45;
  float a=column*fray*body*fade*.52;
  float ft=fogTrans(vWorld);
  gl_FragColor=vec4(col*ft,a);
}
`;

// Brasas: partículas analíticas (determinísticas no tempo) por braseiro.
export const emberVertex = /* glsl */ `
uniform float uTime;
attribute vec4 aSeed;   // xyz aleatórios, w fase
attribute vec4 aHearth; // xyz origem, w escala
varying vec2 vUv; varying float vAlpha; varying vec3 vWorld;
void main(){
  float life=2.6;
  float age=fract(uTime/life+aSeed.w)*life;
  float k=age/life;
  vec3 dir=normalize(vec3((aSeed.x-.5)*.75,1.0,(aSeed.z-.5)*.75));
  float speed=mix(.55,2.1,aSeed.y);
  float damp=mix(.35,.9,fract(aSeed.x*7.13));
  float travel=speed*(1.-exp(-damp*age))/damp;
  vec3 start=(vec3(aSeed.x,fract(aSeed.y*3.7),aSeed.z)-.5)*2.*.24*aHearth.w;
  vec3 p=aHearth.xyz+start+dir*travel+vec3(.11,.42,-.07)*.5*age*age;
  p.x+=sin(age*2.3+aSeed.w*40.)*.08*age;
  float size=mix(.22,.95,fract(aSeed.z*5.1))*aHearth.w;
  float a= k<.12 ? k/.12 : (k<.55 ? mix(1.,.75,(k-.12)/.43) : mix(.75,0.,(k-.55)/.45));
  vAlpha=a;
  vec3 right=vec3(viewMatrix[0][0],viewMatrix[1][0],viewMatrix[2][0]);
  vec3 up=vec3(viewMatrix[0][1],viewMatrix[1][1],viewMatrix[2][1]);
  vec3 world=p+(right*position.x*.030+up*position.y*.065)*size;
  vUv=uv; vWorld=world;
  gl_Position=projectionMatrix*viewMatrix*vec4(world,1.);
}
`;
export const emberFragment = /* glsl */ `
${fogT}
varying vec2 vUv; varying float vAlpha; varying vec3 vWorld;
void main(){
  vec2 p=(vUv-.5)*2.;
  float glow=max(0.,1.-dot(p,p));
  vec3 c=mix(vec3(1.16,.23,.025),vec3(3.5,1.62,.39),glow*glow);
  gl_FragColor=vec4(c*glow*glow*vAlpha*fogTrans(vWorld),1.);
}
`;

export const wickVertex = /* glsl */ `
uniform float uTime;
varying float vTip;
void main(){
  mat4 mw=modelMatrix*instanceMatrix;
  vec3 v=position;
  vTip=clamp(v.y/.095+.5,0.,1.);
  float phase=dot(mw[3].xz,vec2(54.7,77.1));
  float alight=step(.38,fract(sin(phase*.731+float(gl_InstanceID)*12.9898)*43758.5453));
  v*=alight;
  v.xz*=1.-vTip*.72;
  v.x+=vTip*vTip*(.009*sin(uTime*9.+phase)+.004*sin(uTime*17.+phase));
  v.y*=.95+.10*sin(uTime*11.+phase);
  gl_Position=projectionMatrix*viewMatrix*mw*vec4(v,1.);
}
`;
export const wickFragment = /* glsl */ `
varying float vTip;
void main(){ gl_FragColor=vec4(mix(vec3(7.4,4.5,1.7),vec3(4.9,.83,.055),vTip),1.); }
`;

export const coalVertex = /* glsl */ `
attribute float aHeat;
varying vec3 vLocal; varying vec3 vFacing; varying float vHeat;
void main(){
  mat4 mw=modelMatrix*instanceMatrix;
  vec4 wp=mw*vec4(position,1.);
  vLocal=wp.xyz; vFacing=normalize(mat3(mw)*normal); vHeat=aHeat;
  gl_Position=projectionMatrix*viewMatrix*wp;
}
`;
export const coalFragment = /* glsl */ `
uniform sampler2D uRelief; uniform float uTime;
${fogT}
varying vec3 vLocal; varying vec3 vFacing; varying float vHeat;
void main(){
  vec3 local=vLocal; vec3 facing=normalize(vFacing);
  vec4 field=texture(uRelief,local.xz*2.3+local.y*.91);
  float ash=smoothstep(.42,.70,field.b);
  float underside=smoothstep(.55,-.45,facing.y);
  float vein=smoothstep(.50,.69,field.a+.12*field.b);
  float breath=.78+.22*sin(uTime*(2.1+field.b*2.6)+local.x*13.+local.z*9.);
  float grain=texture(uRelief,local.xz*17.+local.y*11.).a;
  float raw=clamp(underside*.70+vein*.62+(grain-.5)*.5-ash*.40-.34*smoothstep(.25,.9,facing.y),0.,1.);
  float burn=smoothstep(mix(.70,.34,vHeat),1.,raw)*breath*vHeat;
  vec3 alb=mix(vec3(.010,.009,.008),vec3(.105,.098,.092),ash*(.35+.65*smoothstep(.2,.9,facing.y)));
  vec3 em=mix(vec3(.80,.10,.008),vec3(2.3,.52,.045),burn*burn)*burn;
  vec3 col=alb*vec3(.9,.45,.2)*.4+em;
  gl_FragColor=vec4(col*fogTrans(local),1.);
}
`;

// Poeira suspensa: acende quando atravessa um facho (render/dust.gdshader).
export const dustVertex = /* glsl */ `
uniform float uTime;
uniform vec4 uBeamFoot[6]; uniform vec3 uBeamAxis[6];
attribute vec4 aSeed;
varying vec2 vUv; varying float vLit; varying float vNear; varying float vFade;
void main(){
  float life=26.;
  float age=fract(uTime/life+aSeed.w)*life;
  vec3 ext=vec3(22.,9.,70.);
  vec3 p=vec3(0.,8.,24.)+(aSeed.xyz*2.-1.)*ext;
  vec3 dir=normalize(vec3(.1,-1.,0.)+(fract(aSeed.zxy*13.1)-.5)*1.6);
  float v0=mix(.05,.20,fract(aSeed.y*9.3));
  p+=dir*v0*age+vec3(.012,-.012,.005)*.5*age*age;
  p.x+=sin(age*.31+aSeed.w*20.)*.35; p.z+=cos(age*.27+aSeed.x*17.)*.35;
  float k=age/life;
  vFade=smoothstep(0.,.08,k)*(1.-smoothstep(.85,1.,k));
  float scale=mix(.30,1.35,fract(aSeed.z*3.3));
  float lit=0.;
  for(int i=0;i<6;i++){
    vec3 rel=p-uBeamFoot[i].xyz;
    float along=dot(rel,uBeamAxis[i]);
    float off=length(rel-uBeamAxis[i]*along)/max(1.,uBeamFoot[i].w*mix(1.,.35,clamp(along/70.,0.,1.)));
    lit=max(lit,(1.-smoothstep(.35,1.,off))*step(0.,along));
  }
  vLit=lit;
  scale*=1.+.55*lit;
  vNear=smoothstep(2.4,6.5,length(cameraPosition-p));
  vec3 right=vec3(viewMatrix[0][0],viewMatrix[1][0],viewMatrix[2][0]);
  vec3 up=vec3(viewMatrix[0][1],viewMatrix[1][1],viewMatrix[2][1]);
  vec3 world=p+(right*position.x*.024+up*position.y*.030)*scale;
  vUv=uv;
  gl_Position=projectionMatrix*viewMatrix*vec4(world,1.);
}
`;
export const dustFragment = /* glsl */ `
uniform vec3 uBeamTint;
varying vec2 vUv; varying float vLit; varying float vNear; varying float vFade;
void main(){
  float r=length(vUv-.5)*2.;
  vec3 c=mix(vec3(.24,.28,.34),uBeamTint*1.35,vLit);
  float a=(1.-smoothstep(.08,1.,r))*mix(.18,.48,vLit)*vNear*vFade;
  gl_FragColor=vec4(c*a,1.);
}
`;

// Lâminas de luz ao longo de cada facho (render/shaft_slice.gdshader).
export const shaftVertex = /* glsl */ `
uniform vec3 uCenter; uniform vec3 uAxis; uniform float uWidth;
varying vec2 vUv; varying float vAlign; varying vec3 vWorld;
void main(){
  vec3 eye=normalize(cameraPosition-uCenter);
  vec3 ca=cross(normalize(uAxis),eye);
  vAlign=length(ca);
  vec3 side=ca/max(.001,vAlign);
  vec2 guv=vec2(uv.x,1.0-uv.y);
  vec3 world=uCenter+uAxis*position.y+side*position.x*uWidth*mix(.42,1.,guv.y);
  vUv=guv; vWorld=world;
  gl_Position=projectionMatrix*viewMatrix*vec4(world,1.);
}
`;
export const shaftFragment = /* glsl */ `
uniform vec3 uTint; uniform sampler2D uDust; uniform float uTime; uniform float uGain;
${fogT}
varying vec2 vUv; varying float vAlign; varying vec3 vWorld;
void main(){
  float s=abs(vUv.x*2.-1.);
  float feather=pow(max(0.,1.-s*s),2.2);
  float height=smoothstep(.01,.30,vUv.y)*(1.-smoothstep(.55,1.,vUv.y));
  float wide=texture(uDust,vec2(vUv.x*.23+uTime*.0005,vUv.y*.05)).a;
  float narrow=texture(uDust,vec2(vUv.x*.71-uTime*.0008,vUv.y*.09)).b;
  float breakup=.42+.58*smoothstep(.30,.70,wide*.7+narrow*.3);
  float a=.150*uGain*height*feather*breakup*smoothstep(.16,.72,vAlign);
  gl_FragColor=vec4(uTint*a*fogTrans(vWorld),1.);
}
`;
