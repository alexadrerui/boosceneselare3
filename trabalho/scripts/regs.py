import sys, json
sys.path.insert(0,'trabalho/scripts')
from capture import open_page
from playwright.sync_api import sync_playwright
import numpy as np, io
from PIL import Image
REGS={1:[('nev1',1000,1000,1600,1200),('inf1',0,720,2560,1440)],5:[('chao5',600,1200,2000,1440),('inf5',0,720,2560,1440)],4:[('inf4',0,720,2560,1440)]}
with sync_playwright() as p:
    for v in sys.argv[1:]:
        b,page,logs=open_page(p,v)
        out=[]
        for pose,rs in REGS.items():
            page.evaluate(f"() => window.__api.pose({pose-1})")
            img=np.asarray(Image.open(io.BytesIO(page.locator('canvas').screenshot())).convert('RGB').resize((2560,1440))).astype(float)
            for n,x0,y0,x1,y1 in rs: out.append((n,img[y0:y1,x0:x1].reshape(-1,3).mean(0).round(1).tolist()))
        print(v or 'base', out, flush=True); b.close()
