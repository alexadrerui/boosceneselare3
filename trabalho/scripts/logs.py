import sys
sys.path.insert(0,'trabalho/scripts')
from capture import open_page
from playwright.sync_api import sync_playwright
with sync_playwright() as p:
    b,page,logs=open_page(p, sys.argv[2] if len(sys.argv)>2 else '')
    print("\n".join(l for l in logs if sys.argv[1] in l)); b.close()
