import fs from 'fs';
const buf = fs.readFileSync(process.argv[2]);
const jl = buf.readUInt32LE(12); const json = JSON.parse(buf.slice(20, 20 + jl).toString());
const binStart = 20 + jl + 8;
let n = 0, sum = [0, 0, 0], mn = 1, hist = new Array(10).fill(0);
const seen = new Set();
for (const m of json.meshes) for (const p of m.primitives) {
  const ci = p.attributes.COLOR_0; if (ci == null || seen.has(ci)) continue; seen.add(ci);
  const a = json.accessors[ci]; const bv = json.bufferViews[a.bufferView];
  const comps = a.type === 'VEC4' ? 4 : 3; const stride = bv.byteStride || comps * (a.componentType === 5126 ? 4 : a.componentType === 5123 ? 2 : 1);
  for (let i = 0; i < a.count; i += 7) {
    const o = binStart + (bv.byteOffset || 0) + (a.byteOffset || 0) + i * stride;
    let r;
    if (a.componentType === 5126) r = [buf.readFloatLE(o), buf.readFloatLE(o + 4), buf.readFloatLE(o + 8)];
    else if (a.componentType === 5123) r = [buf.readUInt16LE(o) / 65535, buf.readUInt16LE(o + 2) / 65535, buf.readUInt16LE(o + 4) / 65535];
    else r = [buf[o] / 255, buf[o + 1] / 255, buf[o + 2] / 255];
    n++; sum = sum.map((s, k) => s + r[k]); mn = Math.min(mn, r[0]); hist[Math.min(9, Math.floor(r[0] * 10))]++;
  }
}
console.log({ n, mean: sum.map((s) => (s / n).toFixed(3)), mn, hist });
