import fs from 'fs';
const f=process.argv[2]; const b=fs.readFileSync(f);
const len=b.readUInt32LE(12); const j=JSON.parse(b.slice(20,20+len).toString());
const mode=process.argv[3]||'summary';
console.log('nodes',j.nodes.length,'meshes',j.meshes.length,'materials',(j.materials||[]).length,'images',(j.images||[]).length,'textures',(j.textures||[]).length, 'ext',j.extensionsUsed);
let tris=0; const mt={};
j.meshes.forEach((m,i)=>{let t=0;m.primitives.forEach(p=>{const a=j.accessors[p.indices];t+=(a?a.count:j.accessors[p.attributes.POSITION].count)/3; const mn=j.materials?.[p.material]?.name; mt[mn]=(mt[mn]||0)+1;}); tris+=t; m._t=t;});
console.log('total tris (unique meshes)',tris);
console.log('materials', JSON.stringify((j.materials||[]).map(m=>[m.name, m.pbrMetallicRoughness?.baseColorTexture?.index, m.normalTexture?.index, JSON.stringify(m.pbrMetallicRoughness?.baseColorFactor), m.pbrMetallicRoughness?.metallicFactor,m.pbrMetallicRoughness?.roughnessFactor, m.extensions?Object.keys(m.extensions):null])));
console.log('images', JSON.stringify((j.images||[]).map(i=>i.uri||i.name||i.mimeType)));
if(mode==='nodes'){ j.nodes.forEach((n,i)=>{ if(n.mesh!==undefined){const m=j.meshes[n.mesh]; const at=Object.keys(m.primitives[0].attributes).join(','); console.log(n.name,'| mesh',n.mesh,m.name,'tris',m._t,'| attrs',at,'| t',JSON.stringify(n.translation||''),'s',JSON.stringify(n.scale||''),'r',JSON.stringify(n.rotation||''));} else console.log('GROUP',n.name,(n.children||[]).length, JSON.stringify(n.translation||''))});}
