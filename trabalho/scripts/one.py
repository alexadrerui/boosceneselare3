"""Renderiza poses escolhidas com vários conjuntos de parâmetros: python one.py <saida> <poses 1,3> <rotulo=extra> ..."""
import sys
from pathlib import Path
from playwright.sync_api import sync_playwright
from PIL import Image
import capture
out=Path(sys.argv[1]); out.mkdir(parents=True,exist_ok=True)
poses=[int(x) for x in sys.argv[2].split(',')]
with sync_playwright() as p:
    for spec in sys.argv[3:]:
        lab,extra=spec.split('=',1)
        b,page,logs=capture.open_page(p,extra)
        for i in poses:
            page.evaluate(f"() => window.__api.pose({i-1}, 0)")
            page.evaluate("() => new Promise(r => requestAnimationFrame(() => r()))")
            f=out/f"{lab}-p{i}.png"; capture.grab(page,f)
            Image.open(f).convert('RGB').resize((1280,720),Image.LANCZOS).save(out/f"{lab}-p{i}.jpg",quality=85)
        b.close(); print(lab,flush=True)
