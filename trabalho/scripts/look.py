"""python look.py <saida.png> x,y,z tx,ty,tz [extra] [t1,t2,...] — renderiza uma câmera livre (vários tempos opcionais)."""
import sys
from playwright.sync_api import sync_playwright
import capture
out, pos, tgt = sys.argv[1], sys.argv[2], sys.argv[3]
extra = sys.argv[4] if len(sys.argv) > 4 else ""
times = [float(x) for x in sys.argv[5].split(',')] if len(sys.argv) > 5 else [0]
with sync_playwright() as p:
    b, pg, logs = capture.open_page(p, extra)
    for k, t in enumerate(times):
        pg.evaluate(f"() => window.__api.look([{pos}],[{tgt}],64,{t})")
        pg.evaluate("() => new Promise(r => requestAnimationFrame(() => r()))")
        capture.grab(pg, out.replace('.png', f'-{k}.png') if len(times) > 1 else out)
    b.close()
