import json, math, re, sys
src = open('src/route.js', encoding='utf-8').read()
start = json.loads(re.search(r"pos: (\[[^\]]*\])", src).group(1))
yaw0 = float(re.search(r"yaw: ([-\d.]+)", src).group(1)); pitch0 = float(re.search(r"pitch: ([-\d.]+)", src).group(1))
rows = [json.loads(m) for m in re.findall(r"^\s*(\[[-\d., ]+\]),", src.split('export const ROUTE =')[1].split('];')[0], re.M)]
m = json.load(open('public/assets/cenario/marcadores.json')); m = m.get('markers', m)
props = [(p['asset'], p['position']) for p in m['props']]
x, y, z = start; yaw, pitch = yaw0, pitch0
t = 0; worst = {}
for r in rows:
    n = round(r[0] * 60)
    for i in range(n):
        dt = 1 / 60; yaw += r[4] * dt; pitch += r[5] * dt
        sp = 10 if r[6] else 4; a = math.radians(yaw)
        fx, fz = -math.sin(a), -math.cos(a); rx, rz = math.cos(a), -math.sin(a)
        x += (fx * r[1] + rx * r[2]) * sp * dt; z += (fz * r[1] + rz * r[2]) * sp * dt; y += r[3] * sp * dt
        t += dt
        for name, p in props:
            d = math.hypot(p[0] - x, p[2] - z)
            if d < 1.8:
                worst.setdefault((name, tuple(round(v, 1) for v in p)), []).append(round(t, 1))
    print(f"t={t:5.1f} pos=({x:6.1f},{y:4.1f},{z:6.1f}) yaw={yaw:6.1f} pitch={pitch:5.1f}")
for k, v in worst.items(): print('PERTO', k, v[0], '-', v[-1])
