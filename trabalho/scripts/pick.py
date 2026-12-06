import sys, json
sys.path.insert(0, 'trabalho/scripts')
from capture import open_page
from playwright.sync_api import sync_playwright
pose = int(sys.argv[1]); pts = json.loads(sys.argv[2]); fn = sys.argv[3] if len(sys.argv) > 3 else 'pick'
with sync_playwright() as p:
    import os
    b, page, logs = open_page(p, os.environ.get('EXTRA', ''))
    print(json.dumps(page.evaluate(f"() => window.__api.{fn}({pose}, {json.dumps(pts)})"), ensure_ascii=False))
    b.close()
