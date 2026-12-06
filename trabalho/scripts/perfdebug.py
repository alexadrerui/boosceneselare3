import time, sys
sys.path.insert(0,'trabalho/scripts')
from capture import CHROME, ARGS
from playwright.sync_api import sync_playwright
with sync_playwright() as p:
    b=p.chromium.launch(executable_path=CHROME, headless=True, args=ARGS)
    pg=b.new_page(viewport={"width":1280,"height":720})
    logs=[]
    pg.on("console", lambda m: logs.append(m.type+": "+m.text[:300]))
    pg.on("pageerror", lambda e: logs.append("PAGEERROR "+str(e)[:500]))
    pg.goto("http://127.0.0.1:5180/?mode=perf", timeout=600000)
    for i in range(40):
        time.sleep(3)
        st=pg.evaluate("() => ({perf: !!window.__perf, err: window.__error||null, stats: document.getElementById('stats')?.textContent})")
        print(i, st, flush=True)
        if st['perf'] or st['err']: break
    print("\n".join(l for l in logs if 'X4000' not in l and 'X3595' not in l)[-3000:])
    b.close()
