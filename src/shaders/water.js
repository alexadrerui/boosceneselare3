import { lightingPars } from './common.js';
import { boxReflection } from './surfaces.js';

// render/water.gdshader no modo "sonda" (caixa projetada), com espelho analítico dos
// pilares e das margens, rastros dos fogos e película de pó.
export const waterVertex = /* glsl */ `
varying vec3 vWorld;
void main(){
  vec4 wp=modelMatrix*vec4(position,1.0);
  vWorld=wp.xyz;
  gl_Position=projectionMatrix*viewMatrix*wp;
}
`;

export const waterFragment = /* glsl */ `
${lightingPars}
${boxReflection}
uniform sampler2D uWaves; uniform sampler2D uShore; uniform float uReflGain;
uniform vec4 uPillars[14];
uniform vec3 uHearth[6];
uniform vec3 uKeyFrom; uniform vec3 uKeyLight; uniform vec3 uFillFrom; uniform vec3 uFillLight;
varying vec3 vWorld;

vec4 pillarMirror(vec3 origin, vec3 ray){
  vec2 d=ray.xz; float a=dot(d,d);
  if(a<.00002) return vec4(0.);
  float nearest=1e6; vec2 nrm=vec2(0.); float cover=0.;
  for(int i=0;i<14;i++){
    vec2 oc=origin.xz-uPillars[i].xy;
    float b=dot(oc,d);
    if(b>=0.) continue;
    float reach=dot(oc,oc);
    for(int part=0;part<2;part++){
      float r=uPillars[i].z*(part==0?1.:1.56);
      float disc=b*b-a*(reach-r*r);
      if(disc<=0.) continue;
      float root=sqrt(disc);
      float t=(-b-root)/a;
      float y=origin.y+ray.y*t;
      if(t>0. && t<nearest && y<(part==0?uPillars[i].w:6.2)){
        nearest=t; nrm=(oc+d*t)/r; cover=smoothstep(0.,.30,root/(r*sqrt(a)));
      }
    }
  }
  if(nearest>1e5) return vec4(0.);
  vec3 n=vec3(nrm.x,0.,nrm.y);
  float height=origin.y+ray.y*nearest;
  vec3 lit=uKeyLight*max(0.,dot(n,uKeyFrom))*.28+uFillLight*max(0.,dot(n,uFillFrom))*.025+vec3(.028,.030,.035);
  float mottle=texture(uWaves,vec2(atan(n.z,n.x)*.55,height*.085)).r;
  float course=.88+.12*smoothstep(.42,.58,fract(height*.52+mottle*.4));
  vec3 stone=vec3(.24,.23,.24)*mix(.26,1.,smoothstep(-.7,8.5,height))*(.72+.56*mottle)*course;
  vec3 seen=mix(vec3(.006,.008,.013),stone*lit,exp(-nearest*.016));
  return vec4(seen,cover*.82);
}

vec4 bankMirror(vec3 origin, vec3 ray){
  float run=length(ray.xz);
  if(run<.05) return vec4(0.);
  vec2 dir=ray.xz/run; float rise=ray.y/run; float t=.22;
  for(int i=0;i<7;i++){
    vec2 at=origin.xz+dir*t;
    float stone=textureLod(uShore,(at+vec2(46.,78.))/vec2(92.,216.),0.).b*4.;
    float y=rise*t;
    if(stone>y+.03){
      if(stone>3.85) return vec4(0.);
      vec3 point=vec3(at.x,origin.y+y,at.y);
      vec3 lit=vec3(.040,.044,.054);
      for(int f=0;f<4;f++){
        vec3 tf=uHearth[f]-point; float d2=dot(tf,tf);
        lit+=vec3(1.,.46,.20)*(.34/(1.+d2*.34))*(.35+.65*smoothstep(-.2,1.2,tf.y));
      }
      vec3 body=vec3(.20,.18,.16)*mix(.36,1.,smoothstep(.05,.42,y));
      float edge=smoothstep(.03,.20,stone-y);
      return vec4(body*lit,edge);
    }
    t*=1.72;
  }
  return vec4(0.);
}

void main(){
  vec3 world=vWorld;
  vec2 p=world.xz; float t=uTime;
  float distant=smoothstep(5.,60.,distance(cameraPosition.xz,p));
  vec2 breath=texture(uWaves,p*.061+vec2(.0031,-.0022)*t).rg-.5;
  vec2 fine=texture(uWaves,p*.57+vec2(.011,-.016)*t).rg-.5;
  fine+=(texture(uWaves,p.yx*.93+vec2(-.014,.009)*t).gr-.5)*.7;
  float away=distance(cameraPosition,world);
  vec2 swell=texture(uWaves,p*.173+vec2(-.0052,.0037)*t).rg-.5;
  vec2 chop=texture(uWaves,p*1.63+vec2(.019,-.025)*t).rg-.5;
  chop+=(texture(uWaves,p.yx*2.41+vec2(-.023,.016)*t).gr-.5)*.8;
  float close=1.-smoothstep(3.,30.,away);
  vec2 grad=breath*.030+swell*.026+fine*mix(.034,.012,distant)+chop*.040*close;
  vec3 n=normalize(vec3(grad.x,1.,grad.y));
  vec3 eye=normalize(cameraPosition-world);
  vec3 refl=reflect(-eye,n); refl.y=abs(refl.y);
  float facing=max(0.,dot(eye,n));
  float fresnel=.045+.955*pow(1.-facing,4.2);
  vec3 calm=normalize(vec3(breath.x*.055+fine.x*.006,1.,breath.y*.055+fine.y*.006));
  vec3 trails=vec3(0.);
  for(int i=0;i<4;i++){
    vec3 src=uHearth[i]-world; float reach=length(src);
    vec3 ray=src/max(.03,reach);
    vec3 hw=normalize(ray+eye);
    vec2 miss=hw.xz/max(.02,hw.y)-calm.xz/calm.y;
    float lobe=exp(-dot(miss,miss)/(.0011+.0016*distant));
    float flick=.86+.14*sin(t*(8.3+float(i)*1.7)+float(i)*4.1);
    trails+=vec3(3.1,.86,.13)*lobe*flick/(1.+reach*reach*.006);
  }
  vec3 shoreS=texture(uShore,(p+vec2(46.,78.))/vec2(92.,216.)).rgb;
  vec2 banks=shoreS.rg;
  float bank=smoothstep(.62,.97,banks.r);
  vec3 waterColor=mix(vec3(.022,.030,.026),vec3(.004,.008,.011),smoothstep(.04,.75,banks.g));
  vec3 albedo=mix(waterColor,vec3(.050,.055,.048),.55*bank);
  float stoneNear=banks.r;
  vec2 drift=vec2(p.x*.94+p.y*.31,p.y*.33-p.x*.11);
  float lines=texture(uWaves,vec2(drift.x*.61,drift.y*.115)+vec2(.0004,-.0011)*t).b*.62+texture(uWaves,p*.071+vec2(.37,.11)).b*.38;
  float grains=texture(uWaves,p*1.07+vec2(.0030,.0014)*t).b*.6+texture(uWaves,p.yx*3.9-vec2(.004,.002)*t).b*.4;
  float lip=smoothstep(.92,.995,stoneNear)*smoothstep(.020,.08,shoreS.b);
  float film=smoothstep(.58,.64,lines+.04*stoneNear)*smoothstep(.48,.62,grains)*.22;
  float scum=lip*smoothstep(.46,.62,grains+.10*lip)*.20;
  film=max(film,scum);
  film*=1.-.6*distant;
  vec3 wAlb=mix(albedo,mix(vec3(.062,.060,.056),vec3(.020,.022,.021),smoothstep(0.,.2,scum)),film);
  float rough=mix(.040+.045*distant,.58,film);
  float mirror=1.-.65*film;
  vec3 emission=trails*(.35+.65*fresnel)*mirror;
  float blur=.15+1.1*length(fine)*6.+.9*distant;
  vec4 pil=pillarMirror(world,refl);
  vec3 image=mix(boxReflection(world,refl,blur),pil.rgb*1.65,pil.a);
  vec4 sh=bankMirror(world,refl);
  image=mix(image,sh.rgb*2.4,sh.a);
  emission+=image*fresnel*1.55*uReflGain*mirror;
  // Luz direta sobre a água: o albedo quase negro só devolve um brilho especular fraco.
  Surf s; s.albedo=wAlb; s.rough=rough; s.metal=0.; s.spec=.32*mirror; s.n=n; s.v=eye; s.p=world;
  vec3 col=directLight(s,keyShadow(world,vec3(0.,1.,0.)))+emission;
  col=applyFog(col,world);
  gl_FragColor=vec4(col,1.0);
}
`;
