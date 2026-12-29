import * as THREE from 'three';

export interface Contact {
  position: THREE.Vector3;
  distance: number;
  health: number;
  kind: 'hunter' | 'striker' | 'ace';
}

export interface OverlayFrame {
  camera: THREE.PerspectiveCamera;
  position: THREE.Vector3;
  heading: number;
  /** Point straight ahead of the nose. */
  aim: THREE.Vector3;
  contacts: Contact[];
  target?: Contact;
  lead?: THREE.Vector3;
  lock: number;
  threat?: THREE.Vector3;
  city: THREE.Vector3;
  time: number;
}

const CREAM = '#fff4de';
const AMBER = '#ffb14a';
const RED = '#ff5038';
const RADAR_RANGE = 3200;

/** Canvas layer for everything tied to a point in the world: gunsight, target boxes and radar. */
export class Overlay {
  readonly canvas = document.createElement('canvas');
  private readonly ctx = this.canvas.getContext('2d')!;
  private width = 1;
  private height = 1;
  private readonly p = new THREE.Vector3();

  constructor() {
    this.canvas.className = 'overlay';
    this.canvas.setAttribute('aria-hidden', 'true');
  }

  resize(width: number, height: number): void {
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    this.width = width;
    this.height = height;
    this.canvas.width = width * ratio;
    this.canvas.height = height * ratio;
    this.ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  }

  clear(): void {
    this.ctx.clearRect(0, 0, this.width, this.height);
  }

  /** Screen position, and whether the point is in front of the lens. */
  private project(at: THREE.Vector3, camera: THREE.PerspectiveCamera) {
    this.p.copy(at).applyMatrix4(camera.matrixWorldInverse);
    const front = this.p.z < 0;
    this.p.applyMatrix4(camera.projectionMatrix);
    return { x: (this.p.x * 0.5 + 0.5) * this.width, y: (0.5 - this.p.y * 0.5) * this.height, front };
  }

  draw(f: OverlayFrame): void {
    const { ctx, width, height } = this;
    this.clear();
    ctx.lineWidth = 2;
    ctx.lineJoin = 'round';
    ctx.font = "700 15px 'Saira Condensed', 'Arial Narrow', sans-serif";
    ctx.textAlign = 'center';
    ctx.shadowColor = 'rgb(30 12 4 / 0.8)';
    ctx.shadowBlur = 4;

    // Gunsight.
    const sight = this.project(f.aim, f.camera);
    if (sight.front) {
      ctx.strokeStyle = CREAM;
      ctx.beginPath();
      for (const [a, b] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
        ctx.moveTo(sight.x + a * 9, sight.y + b * 9);
        ctx.lineTo(sight.x + a * 20, sight.y + b * 20);
      }
      ctx.stroke();
      ctx.fillStyle = CREAM;
      ctx.fillRect(sight.x - 1, sight.y - 1, 2, 2);
    }

    for (const c of f.contacts) {
      const s = this.project(c.position, f.camera);
      const chosen = c === f.target;
      const inside = s.front && s.x > 30 && s.x < width - 30 && s.y > 60 && s.y < height - 30;
      if (!inside) {
        if (chosen) this.arrow(s, RED);
        continue;
      }
      const r = Math.max(13, Math.min(46, 9000 / c.distance));
      ctx.strokeStyle = chosen ? RED : 'rgb(255 177 74 / 0.75)';
      this.brackets(s.x, s.y, r);
      if (!chosen) continue;
      ctx.fillStyle = CREAM;
      const name = { hunter: 'Raider', striker: 'Striker', ace: 'Leader' }[c.kind];
      ctx.fillText(`${name}  ${c.distance < 1000 ? `${Math.round(c.distance / 10) * 10} m` : `${(c.distance / 1000).toFixed(1)} km`}`, s.x, s.y + r + 19);
      ctx.fillStyle = 'rgb(0 0 0 / 0.45)';
      ctx.fillRect(s.x - 22, s.y - r - 13, 44, 5);
      ctx.fillStyle = RED;
      ctx.fillRect(s.x - 22, s.y - r - 13, 44 * c.health, 5);
      if (f.lock > 0) {
        // The ring closes on the target, then holds.
        ctx.strokeStyle = f.lock >= 1 ? RED : AMBER;
        ctx.lineWidth = f.lock >= 1 ? 3 : 2;
        ctx.beginPath();
        ctx.arc(s.x, s.y, r + 8 + 60 * (1 - f.lock), -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * f.lock);
        ctx.stroke();
        ctx.lineWidth = 2;
        if (f.lock >= 1 && f.time % 0.5 < 0.32) {
          ctx.fillStyle = RED;
          ctx.fillText('Lock', s.x, s.y - r - 21);
        }
      }
    }

    if (f.lead) {
      const l = this.project(f.lead, f.camera);
      if (l.front) {
        ctx.strokeStyle = AMBER;
        ctx.beginPath();
        ctx.arc(l.x, l.y, 9, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
    if (f.threat) this.arrow(this.project(f.threat, f.camera), f.time % 0.3 < 0.18 ? RED : CREAM, 0.3);
    this.radar(f);
  }

  private brackets(x: number, y: number, r: number): void {
    const { ctx } = this;
    const k = r * 0.5;
    ctx.beginPath();
    for (const sx of [-1, 1]) {
      for (const sy of [-1, 1]) {
        ctx.moveTo(x + sx * r, y + sy * (r - k));
        ctx.lineTo(x + sx * r, y + sy * r);
        ctx.lineTo(x + sx * (r - k), y + sy * r);
      }
    }
    ctx.stroke();
  }

  /** Points from the middle of the screen toward something out of view. */
  private arrow(s: { x: number; y: number; front: boolean }, color: string, reach = 0.36): void {
    const { ctx, width, height } = this;
    const flip = s.front ? 1 : -1;
    const a = Math.atan2((s.y - height / 2) * flip, (s.x - width / 2) * flip);
    const r = Math.min(width, height) * reach;
    ctx.save();
    ctx.translate(width / 2 + Math.cos(a) * r, height / 2 + Math.sin(a) * r);
    ctx.rotate(a);
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(18, 0);
    ctx.lineTo(-8, 11);
    ctx.lineTo(-2, 0);
    ctx.lineTo(-8, -11);
    ctx.fill();
    ctx.restore();
  }

  private radar(f: OverlayFrame): void {
    const { ctx, width, height } = this;
    const small = width < 760 || height < 520;
    const r = small ? 44 : 78;
    const x = width - r - (small ? 12 : 24);
    const y = small ? r + 12 : height - r - 24;
    ctx.save();
    ctx.shadowBlur = 0;
    ctx.translate(x, y);
    ctx.fillStyle = 'rgb(36 20 14 / 0.58)';
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgb(255 244 222 / 0.22)';
    ctx.lineWidth = 1;
    for (const k of [1, 0.5]) {
      ctx.beginPath();
      ctx.arc(0, 0, r * k, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(-r * 0.56, -r * 0.83);
    ctx.moveTo(0, 0);
    ctx.lineTo(r * 0.56, -r * 0.83);
    ctx.stroke();
    const cos = Math.cos(f.heading);
    const sin = Math.sin(f.heading);
    const plot = (at: THREE.Vector3) => {
      const dx = at.x - f.position.x;
      const dz = at.z - f.position.z;
      let px = (dx * cos - dz * sin) / RADAR_RANGE;
      let py = (dx * sin + dz * cos) / RADAR_RANGE;
      const m = Math.max(1, Math.hypot(px, py) / 0.94);
      px /= m;
      py /= m;
      return [px * r, py * r] as const;
    };
    const [cx, cy] = plot(f.city);
    ctx.strokeStyle = CREAM;
    ctx.lineWidth = 2;
    ctx.strokeRect(cx - 4, cy - 4, 8, 8);
    for (const c of f.contacts) {
      const [px, py] = plot(c.position);
      ctx.fillStyle = c.kind === 'striker' ? AMBER : RED;
      ctx.beginPath();
      ctx.arc(px, py, c === f.target ? 5 : 3.4, 0, Math.PI * 2);
      ctx.fill();
    }
    if (f.threat) {
      const [px, py] = plot(f.threat);
      ctx.fillStyle = CREAM;
      ctx.fillRect(px - 2.5, py - 2.5, 5, 5);
    }
    ctx.fillStyle = CREAM;
    ctx.beginPath();
    ctx.moveTo(0, -7);
    ctx.lineTo(5, 6);
    ctx.lineTo(0, 3);
    ctx.lineTo(-5, 6);
    ctx.fill();
    ctx.restore();
  }
}
