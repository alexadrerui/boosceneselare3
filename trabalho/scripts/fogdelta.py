import sys
from PIL import Image
import numpy as np
def lin(p):
    a=np.asarray(Image.open(p).convert('RGB').resize((256,144),Image.BILINEAR)).astype(np.float32)/255
    return np.where(a<=.04045,a/12.92,((a+.055)/1.055)**2.4)
d=sys.argv[1]
for i in [1,2,4,5,6]:
    rf=lin(f'referencia/pose-{i}.png'); rn=lin(f'trabalho/ref_dbg/nofog/pose-{i}.png')
    of=lin(f'{d}/pose-{i}.png'); on=lin(f'{sys.argv[2] if len(sys.argv)>2 else "trabalho/nofog2"}/pose-{i}.png')
    print(i,' '.join(f"{name}:{(rf[sl]-rn[sl]).mean():+.4f}/{(of[sl]-on[sl]).mean():+.4f}" for name,sl in [('top',slice(0,48)),('mid',slice(48,96)),('bot',slice(96,144))]))
