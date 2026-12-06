"""Prepara os assets do Templo do Veu para o port Three.js.

Fonte: copia do projeto Godot com o ZIP de modelos da release extraido.
Saida: public/assets/ (GLBs com texturas externas, texturas JPG/PNG, dados assados).
Uso: python -I build_assets.py <pasta jogo/> <pasta public/assets>
"""
import json, struct, sys, shutil, zlib
from pathlib import Path
from PIL import Image

SRC = Path(sys.argv[1])
OUT = Path(sys.argv[2])
OUT.mkdir(parents=True, exist_ok=True)
Image.MAX_IMAGE_PIXELS = None


def read_glb(path):
    b = path.read_bytes()
    jl = struct.unpack('<I', b[12:16])[0]
    j = json.loads(b[20:20 + jl])
    off = 20 + jl
    bl = struct.unpack('<I', b[off:off + 4])[0]
    binary = b[off + 8:off + 8 + bl]
    return j, binary


def write_glb(path, j, binary):
    js = json.dumps(j, separators=(',', ':')).encode()
    js += b' ' * ((4 - len(js) % 4) % 4)
    binary += b'\0' * ((4 - len(binary) % 4) % 4)
    total = 12 + 8 + len(js) + 8 + len(binary)
    with open(path, 'wb') as f:
        f.write(struct.pack('<III', 0x46546C67, 2, total))
        f.write(struct.pack('<II', len(js), 0x4E4F534A)); f.write(js)
        f.write(struct.pack('<II', len(binary), 0x004E4942)); f.write(binary)


def externalize(src, dst, texdir_rel, kind_of):
    """Remove imagens embutidas e aponta para arquivos externos; reconstroi o buffer."""
    j, binary = read_glb(src)
    image_views = set()
    for i, img in enumerate(j.get('images', [])):
        name = img.get('name') or Path(img.get('uri', f'img{i}')).stem
        if 'bufferView' in img:
            image_views.add(img['bufferView'])
            data = binary[j['bufferViews'][img['bufferView']].get('byteOffset', 0):][:j['bufferViews'][img['bufferView']]['byteLength']]
            yield ('embedded', name, data)
        else:
            yield ('uri', name, img['uri'])
        ext = '.png' if kind_of(name) == 'normal' else '.jpg'
        j['images'][i] = {'uri': f'{texdir_rel}/{Path(name).stem}{ext}', 'name': Path(name).stem}
    # reconstroi bin sem as imagens
    remap = {}
    out = bytearray()
    views = []
    for i, bv in enumerate(j['bufferViews']):
        if i in image_views:
            continue
        start = bv.get('byteOffset', 0)
        chunk = binary[start:start + bv['byteLength']]
        while len(out) % 4: out.append(0)
        nbv = dict(bv); nbv['byteOffset'] = len(out)
        out += chunk
        remap[i] = len(views); views.append(nbv)
    j['bufferViews'] = views
    for a in j.get('accessors', []):
        if 'bufferView' in a: a['bufferView'] = remap[a['bufferView']]
        sp = a.get('sparse')
        if sp:
            sp['indices']['bufferView'] = remap[sp['indices']['bufferView']]
            sp['values']['bufferView'] = remap[sp['values']['bufferView']]
    j['buffers'] = [{'byteLength': len(out)}]
    write_glb(dst, j, bytes(out))


def kind(name):
    n = name.lower()
    if 'normal' in n: return 'normal'
    if 'orm' in n: return 'orm'
    return 'albedo'


def save_texture(im, dst, k, max_side=None):
    im = im.convert('RGB')
    if max_side and im.width > max_side:
        im = im.resize((max_side, max_side), Image.LANCZOS)
    if k == 'normal':
        im.save(dst.with_suffix('.png'), optimize=False, compress_level=4)
    else:
        im.save(dst.with_suffix('.jpg'), quality=93 if k == 'albedo' else 95, subsampling=0)


import io
# --- arquitetura ---
(OUT / 'cenario/texturas').mkdir(parents=True, exist_ok=True)
for item in externalize(SRC / 'assets/cenario/templo.glb', OUT / 'cenario/templo.glb', 'texturas', kind):
    _, name, uri = item
    k = kind(name)
    dst = OUT / 'cenario/texturas' / Path(uri).stem
    if not dst.with_suffix('.png' if k == 'normal' else '.jpg').exists():
        save_texture(Image.open(SRC / 'assets/cenario' / uri), dst, k)
shutil.copy(SRC / 'assets/cenario/marcadores.json', OUT / 'cenario/marcadores.json')

# --- pecas ---
(OUT / 'props/tex').mkdir(parents=True, exist_ok=True)
for glb in sorted((SRC / 'assets/props').glob('*.glb')):
    for _, name, data in externalize(glb, OUT / 'props' / glb.name, 'tex', kind):
        k = kind(name)
        dst = OUT / 'props/tex' / name
        if not dst.with_suffix('.png' if k == 'normal' else '.jpg').exists():
            save_texture(Image.open(io.BytesIO(data)), dst, k)
    print('peca', glb.name, flush=True)

# --- LODs de distancia (so geometria) e cascas de sombra ---
(OUT / 'distancia').mkdir(exist_ok=True)
for glb in (SRC / 'render/distancia').glob('*.glb'):
    shutil.copy(glb, OUT / 'distancia' / glb.name)
shutil.copy(SRC / 'render/texturas/cascas.glb', OUT / 'cascas.glb')

# --- dados assados e texturas de efeito ---
R = OUT / 'render'; R.mkdir(exist_ok=True)
for name in ['galaxia.jpg', 'estrelas.png', 'estrato.png', 'ondas.png', 'fumo.png', 'margens.png',
             'ceu.json', 'margens.json', 'lightmaps.json', 'irradiancia.bin', 'cascas.json']:
    shutil.copy(SRC / 'render/texturas' / name, R / name)
shutil.copy(SRC / 'render/claraboias.json', R / 'claraboias.json')
lm = json.loads((SRC / 'render/texturas/lightmaps.json').read_text())
size = lm['atlas']; pages = lm['pages']
raw = zlib.decompress((SRC / 'render/texturas/lightmaps.bin').read_bytes())
for p in range(pages):
    page = raw[p * size * size * 4:(p + 1) * size * size * 4]
    Image.frombytes('RGBA', (size, size), page).convert('RGB').save(R / f'lightmap_{p}.png')
print('ok')
