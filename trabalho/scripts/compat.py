"""Reproduz static_lighting.source_keys do original: quais malhas casam com os manifestos."""
import json, struct, hashlib, sys
path, outp = sys.argv[1], sys.argv[2]
f = open(path, 'rb'); f.seek(12); ln = struct.unpack('<I', f.read(4))[0]; f.read(4)
g = json.loads(f.read(ln)); f.read(8); start = f.tell()
meshes = []
for m in g['meshes']:
    h = hashlib.md5()
    for s in m['primitives']:
        a = s['attributes']
        for idx in [a.get('POSITION'), a.get('NORMAL'), a.get('TEXCOORD_1'), s.get('indices')]:
            if idx is None: continue
            bv = g['bufferViews'][g['accessors'][idx]['bufferView']]
            f.seek(start + bv.get('byteOffset', 0)); h.update(f.read(bv['byteLength']))
    meshes.append(h.digest())
keys = {}
def place(i, prefix):
    e = g['nodes'][i]
    co = e.get('matrix', e.get('translation', [0, 0, 0]) + e.get('rotation', [0, 0, 0, 1]) + e.get('scale', [1, 1, 1]))
    pose = prefix + struct.pack('<%df' % len(co), *co)
    if 'mesh' in e:
        h = hashlib.md5(); h.update(meshes[e['mesh']]); h.update(pose); keys[e['name']] = h.hexdigest()
    for c in e.get('children', []): place(c, pose)
for i in g['scenes'][g.get('scene', 0)]['nodes']: place(i, b'')
res = {}
for man in ['cascas.json', 'lightmaps.json']:
    m = json.load(open('public/assets/render/' + man))
    comp = [k for k in m['keys'] if keys.get(k) == m['keys'][k]]
    bad = [k for k in m['keys'] if keys.get(k) != m['keys'][k]]
    res[man] = {'compatible': comp, 'incompatible': bad}
    print(man, len(comp), 'compat', len(bad), 'incompat', bad[:20])
json.dump(res, open(outp, 'w'), indent=1)
