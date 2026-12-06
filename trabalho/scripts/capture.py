"""Renderiza as 6 poses e a volta roteirizada no Chrome sem janela, com GPU.

Uso:
  python capture.py poses <saida>
  python capture.py rota <saida>         (quadro a cada 0,5 s + 3 rajadas de 8 quadros)
  python capture.py check                (só informa o renderizador WebGL e erros)
Passo fixo de 1/60 s: a página expõe window.__api.routeStep(n).
"""
import base64, json, sys, time
from pathlib import Path
from playwright.sync_api import sync_playwright

CHROME = r"C:\Program Files\Google\Chrome\Application\chrome.exe"
URL = "http://127.0.0.1:5180/?mode=capture"
ARGS = ["--headless=new", "--use-angle=d3d11", "--enable-gpu", "--ignore-gpu-blocklist",
        "--enable-webgl", "--disable-gpu-sandbox", "--force-device-scale-factor=1",
        "--window-size=2560,1440", "--disable-background-timer-throttling"]
BURSTS = [9.0, 30.0, 47.0]


def grab(page, path, quality=None):
    data = page.evaluate("() => document.querySelector('canvas').toDataURL('image/png')")
    raw = base64.b64decode(data.split(',', 1)[1])
    Path(path).write_bytes(raw)


def open_page(p, extra=""):
    browser = p.chromium.launch(executable_path=CHROME, headless=True, args=ARGS)
    page = browser.new_page(viewport={"width": 2560, "height": 1440}, device_scale_factor=1)
    logs = []
    page.on("console", lambda m: logs.append(f"{m.type}: {m.text}"))
    page.on("pageerror", lambda e: logs.append(f"pageerror: {e}"))
    page.goto(URL + ("" if "&w=" in extra else "&w=2560&h=1440") + extra, timeout=600000)
    t0 = time.time()
    while True:
        st = page.evaluate("() => ({ready: !!window.__ready, err: window.__error || null})")
        if st["err"]:
            print("\n".join(logs[-40:])); raise SystemExit("ERRO: " + st["err"])
        if st["ready"]:
            break
        if time.time() - t0 > 600:
            print("\n".join(logs[-40:])); raise SystemExit("timeout")
        time.sleep(0.5)
    return browser, page, logs


def main():
    mode = sys.argv[1]
    out = Path(sys.argv[2]) if len(sys.argv) > 2 else None
    extra = sys.argv[3] if len(sys.argv) > 3 else ""
    if out: out.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as p:
        browser, page, logs = open_page(p, extra)
        info = page.evaluate("""() => { const gl=document.querySelector('canvas').getContext('webgl2');
            const d=gl.getExtension('WEBGL_debug_renderer_info');
            return {renderer: d?gl.getParameter(d.UNMASKED_RENDERER_WEBGL):gl.getParameter(gl.RENDERER),
                    timer: !!gl.getExtension('EXT_disjoint_timer_query_webgl2')}; }""")
        print("WebGL:", info)
        if mode == "check":
            page.evaluate("() => window.__api.pose(0)")
            print("\n".join(logs[-30:]))
        elif mode == "poses":
            for i in range(6):
                page.evaluate(f"() => window.__api.pose({i}, 0)")
                page.evaluate("() => new Promise(r => requestAnimationFrame(() => r()))")
                grab(page, out / f"pose-{i+1}.png")
                print("pose", i + 1, flush=True)
            print(page.evaluate("() => window.__api.info()"))
        elif mode == "previa":
            # volta inteira em baixa resolução, um quadro a cada 2 s, para conferir o trajeto
            page.evaluate("() => window.__api.routeReset()")
            for k in range(1, 31):
                page.evaluate("() => window.__api.routeStep(120)")
                grab(page, out / f"p{k*2:02d}.png")
        elif mode == "rota":
            (out / "volta").mkdir(exist_ok=True)
            page.evaluate("() => window.__api.routeReset()")
            total = 60 * 60
            burst_steps = {int(round(b * 60)) + k for b in BURSTS for k in range(8)}
            step = 0
            while step < total:
                step = page.evaluate("() => window.__api.routeStep(1)")
                names = []
                if step % 30 == 0:
                    names.append(f"t{step/60:05.1f}s.png")
                if step in burst_steps:
                    b = [x for x in BURSTS if 0 <= step - int(round(x * 60)) < 8][0]
                    names.append(f"rajada-{b:04.1f}s-{step - int(round(b*60)) + 1:02d}.png")
                for n in names:
                    grab(page, out / "volta" / n)
                if step % 300 == 0:
                    print("passo", step, flush=True)
        errs = [l for l in logs if "error" in l.lower() or "warn" in l.lower()]
        if errs:
            print("\n".join(errs[:30]))
        browser.close()


if __name__ == "__main__":
    main()
