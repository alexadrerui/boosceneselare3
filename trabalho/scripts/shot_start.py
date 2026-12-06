import sys, time
from playwright.sync_api import sync_playwright
import capture
with sync_playwright() as p:
    b = p.chromium.launch(executable_path=capture.CHROME, headless=True, args=capture.ARGS)
    pg = b.new_page(viewport={"width": 1600, "height": 900})
    errs=[]; pg.on("pageerror", lambda e: errs.append(str(e)))
    pg.goto("http://127.0.0.1:5180/", timeout=600000)
    time.sleep(1.5); pg.screenshot(path="../inicio/carregando.png")
    pg.wait_for_function("() => window.__ready || window.__error", timeout=600000)
    time.sleep(2.5); pg.screenshot(path="../inicio/pronto.png")
    pg.keyboard.press("Enter"); time.sleep(2); pg.screenshot(path="../inicio/dentro.png")
    print("erros:", errs); b.close()
