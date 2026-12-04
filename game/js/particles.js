// Canvas particle emitter for molten copper sparks and electric relay bursts.

export class SparkCanvas {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.particles = [];
    this.running = false;
    this._raf = null;
  }

  resize() {
    const rect = this.canvas.parentElement.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.max(1, Math.floor(rect.width * dpr));
    this.canvas.height = Math.max(1, Math.floor(rect.height * dpr));
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  burst(x, y, color = '#f59e0b', count = 18) {
    for (let i = 0; i < count; i++) {
      const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.4;
      const speed = 1.6 + Math.random() * 4.2;
      this.particles.push({
        x,
        y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 0.8,
        life: 1,
        decay: 0.022 + Math.random() * 0.02,
        size: 1.8 + Math.random() * 2.6,
        color,
      });
    }
    this._startLoop();
  }

  // Deterministic static spark ring for screenshot captures so sparks show crisply
  seedStaticSparks(points) {
    this.resize();
    this.particles = [];
    for (const pt of points) {
      for (let i = 0; i < 14; i++) {
        const angle = (Math.PI * 2 * i) / 14;
        const dist = 14 + (i % 3) * 10;
        this.particles.push({
          x: pt.x + Math.cos(angle) * dist,
          y: pt.y + Math.sin(angle) * dist,
          vx: Math.cos(angle) * 2.5,
          vy: Math.sin(angle) * 2.5,
          life: 0.85,
          decay: 0,
          size: 2.2 + (i % 2) * 1.1,
          color: pt.color || '#f59e0b',
        });
      }
    }
    this._drawFrame();
  }

  _startLoop() {
    if (this.running) return;
    this.running = true;
    const tick = () => {
      this._step();
      this._drawFrame();
      if (this.particles.length > 0) {
        this._raf = requestAnimationFrame(tick);
      } else {
        this.running = false;
      }
    };
    this._raf = requestAnimationFrame(tick);
  }

  _step() {
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.x += p.vx;
      p.y += p.vy;
      p.vy += 0.12;
      p.vx *= 0.96;
      p.life -= p.decay;
      if (p.life <= 0) this.particles.splice(i, 1);
    }
  }

  _drawFrame() {
    const ctx = this.ctx;
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    for (const p of this.particles) {
      ctx.save();
      ctx.globalAlpha = Math.max(0, p.life);
      ctx.fillStyle = p.color;
      ctx.shadowColor = p.color;
      ctx.shadowBlur = 8;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
      ctx.fill();
      // Short spark streak
      ctx.strokeStyle = p.color;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
      ctx.lineTo(p.x - p.vx * 2.2, p.y - p.vy * 2.2);
      ctx.stroke();
      ctx.restore();
    }
  }
}
