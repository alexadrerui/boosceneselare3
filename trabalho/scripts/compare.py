"""Monta comparações lado a lado (referência | render) em JPG reduzido para inspeção."""
import sys
from pathlib import Path
from PIL import Image

ref = Path(sys.argv[1]); mine = Path(sys.argv[2]); out = Path(sys.argv[3])
out.mkdir(parents=True, exist_ok=True)
W = int(sys.argv[4]) if len(sys.argv) > 4 else 960
for i in range(1, 7):
    a = Image.open(ref / f"pose-{i}.png").convert("RGB")
    b = Image.open(mine / f"pose-{i}.png").convert("RGB")
    h = int(W * a.height / a.width)
    c = Image.new("RGB", (W * 2 + 8, h))
    c.paste(a.resize((W, h), Image.LANCZOS), (0, 0))
    c.paste(b.resize((W, h), Image.LANCZOS), (W + 8, 0))
    c.save(out / f"cmp-{i}.jpg", quality=88)
