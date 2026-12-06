import sys, json
sys.path.insert(0,'trabalho/scripts')
from capture import open_page
from playwright.sync_api import sync_playwright
import os
POSES = json.loads(os.environ.get('POSES', '[0,1,2,3,4,5]'))
variants = sys.argv[1:] or [""]
with sync_playwright() as p:
    for v in variants:
        b, page, logs = open_page(p, v)
        page.evaluate("() => window.__api.bench(0, 90)")  # aquece a GPU (clocks)
        r = [page.evaluate(f"() => window.__api.bench({i}, 40)") for i in POSES]
        print(f"{v or 'base':30s} {r} avg {sum(x[0] for x in r)/len(r):.2f}", flush=True)
        b.close()
