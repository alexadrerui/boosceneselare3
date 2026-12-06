"""Volta roteirizada de 60 s em tempo real, janela visível em tela cheia (2560x1440).

Grava o log quadro a quadro (tempo de quadro e tempo de GPU por consulta de timer)
e o resumo (média, p99, máximo) em trabalho/desempenho/.
Uso: python perf.py [rótulo] [parâmetros extras de URL]
"""
import json, sys, time
from pathlib import Path
from playwright.sync_api import sync_playwright

CHROME = r"C:\Program Files\Google\Chrome\Application\chrome.exe"
label = sys.argv[1] if len(sys.argv) > 1 else "volta"
extra = sys.argv[2] if len(sys.argv) > 2 else ""
out = Path("trabalho/desempenho"); out.mkdir(parents=True, exist_ok=True)
ARGS = ["--use-angle=d3d11", "--enable-gpu", "--ignore-gpu-blocklist", "--start-fullscreen",
        "--force-device-scale-factor=1", "--disable-background-timer-throttling",
        "--disable-renderer-backgrounding", "--disable-backgrounding-occluded-windows"]
with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=CHROME, headless=False, args=ARGS)
    ctx = browser.new_context(no_viewport=True)
    page = ctx.new_page()
    logs = []
    page.on("console", lambda m: logs.append(m.text))
    page.on("crash", lambda: print("PAGE CRASH"))
    page.on("close", lambda: print("PAGE CLOSED", [l[:200] for l in logs[-6:]], flush=True))
    browser.on("disconnected", lambda: print("BROWSER DISCONNECTED", flush=True))
    page.goto("http://127.0.0.1:5180/?mode=perf&wait" + extra, timeout=600000)
    page.wait_for_function("() => window.__ready === true", timeout=600000)
    # tela cheia de verdade (o clique dá a ativação que requestFullscreen exige)
    page.mouse.click(5, 5)
    page.evaluate("() => document.documentElement.requestFullscreen().catch(() => {})")
    time.sleep(3)  # deixa a troca de modo de tela e o compositor assentarem
    page.evaluate("() => window.__startPerf()")
    t0 = time.time()
    while True:
        st = page.evaluate("() => ({perf: window.__perf || null, err: window.__error || null})")
        if st["err"]:
            raise SystemExit(st["err"])
        if st["perf"]:
            break
        if time.time() - t0 > 900:
            raise SystemExit("timeout")
        time.sleep(1)
        if int(time.time() - t0) % 10 == 0: print("aguardando", int(time.time() - t0), flush=True)
    info = page.evaluate("""() => { const c=document.querySelector('canvas');
        const gl=c.getContext('webgl2'); const d=gl.getExtension('WEBGL_debug_renderer_info');
        return {w:c.width,h:c.height,janela:[innerWidth,innerHeight],tela_cheia:!!document.fullscreenElement,
                renderer:gl.getParameter(d.UNMASKED_RENDERER_WEBGL)}; }""")
    rep = st["perf"]
    rep["info"] = info
    (out / f"{label}.json").write_text(json.dumps(rep))
    s = rep["summary"]
    ft = [r[1] for r in rep["rows"][1:]]
    s["quadros_perdidos"] = sum(1 for x in ft if x > 16.7 * 1.5)
    (out / f"{label}.json").write_text(json.dumps(rep))
    print(json.dumps({"info": info, "gpu": s["gpu"], "frame": s["frame"], "quadros_perdidos": s["quadros_perdidos"]}))
    browser.close()
