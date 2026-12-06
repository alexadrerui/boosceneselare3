import sys, json, os
sys.path.insert(0,'trabalho/scripts')
from capture import open_page
from playwright.sync_api import sync_playwright
POSES = json.loads(os.environ.get('POSES', '[0,1,2,3,4,5]'))
with sync_playwright() as p:
    for v in (sys.argv[1:] or [""]):
        b, page, logs = open_page(p, v)
        page.evaluate("() => window.__api.passes(0, 60)")
        for i in POSES:
            r = page.evaluate(f"() => window.__api.passes({i}, 30)")
            print(v or 'base', i, r, 'total', round(sum(r.values()), 2), flush=True)
        b.close()
