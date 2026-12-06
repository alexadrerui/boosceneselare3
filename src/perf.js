// Consultas de tempo de GPU (EXT_disjoint_timer_query_webgl2), uma por quadro.
export class GpuTimer {
  constructor(renderer) {
    this.gl = renderer.getContext();
    this.ext = this.gl.getExtension('EXT_disjoint_timer_query_webgl2');
    this.pending = [];
    this.results = new Map();
    this.lastMs = null;
    this.current = null;
  }
  get available() { return !!this.ext; }
  begin() {
    if (!this.ext) return;
    this.poll();
    const q = this.gl.createQuery();
    this.gl.beginQuery(this.ext.TIME_ELAPSED_EXT, q);
    this.current = q;
  }
  end(tag) {
    if (!this.ext || !this.current) return;
    this.gl.endQuery(this.ext.TIME_ELAPSED_EXT);
    this.pending.push({ q: this.current, tag });
    this.current = null;
  }
  poll() {
    const gl = this.gl;
    const disjoint = gl.getParameter(this.ext.GPU_DISJOINT_EXT);
    while (this.pending.length) {
      const p = this.pending[0];
      if (!gl.getQueryParameter(p.q, gl.QUERY_RESULT_AVAILABLE)) break;
      const ns = gl.getQueryParameter(p.q, gl.QUERY_RESULT);
      gl.deleteQuery(p.q);
      this.pending.shift();
      if (disjoint) continue;
      this.lastMs = ns / 1e6;
      if (p.tag >= 0) this.results.set(p.tag, this.lastMs);
    }
  }
  flush() {
    return new Promise((res) => {
      const tick = () => { this.poll(); if (this.pending.some((q) => q.tag >= 0)) requestAnimationFrame(tick); else res(); };
      tick();
    });
  }
  report(frames) {
    const stats = (arr) => {
      const s = [...arr].sort((a, b) => a - b);
      const mean = s.reduce((a, b) => a + b, 0) / Math.max(1, s.length);
      const pct = (q) => s[Math.min(s.length - 1, Math.floor(q * (s.length - 1)))];
      return { n: s.length, mean, p50: pct(0.5), p99: pct(0.99), max: s[s.length - 1], over16_7: s.filter((x) => x > 16.7).length, over11: s.filter((x) => x > 11).length };
    };
    const gpu = [];
    const rows = frames.map((f, i) => {
      const g = this.results.get(i);
      if (g != null) gpu.push(g);
      return [Number(f.t.toFixed(3)), Number(f.dt.toFixed(3)), g != null ? Number(g.toFixed(3)) : null];
    });
    return { columns: ['t_ms', 'frame_ms', 'gpu_ms'], rows, summary: { gpu: stats(gpu), frame: stats(frames.slice(1).map((f) => f.dt)), timerAvailable: this.available } };
  }
}
