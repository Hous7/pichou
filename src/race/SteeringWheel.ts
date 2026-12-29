import * as THREE from 'three';

const W = 256;
const H = 128;

/** Driver's hands and a turning wheel with a live display, for the cockpit camera. */
export class SteeringWheel {
  readonly group = new THREE.Group();
  private readonly wheel = new THREE.Group();
  private readonly ctx: CanvasRenderingContext2D;
  private readonly texture: THREE.CanvasTexture;
  private shown = '';

  constructor(accent: number) {
    const carbon = new THREE.MeshStandardMaterial({ color: 0x1b1c20, roughness: 0.5, metalness: 0.2 });
    const grip = new THREE.MeshStandardMaterial({ color: 0x0c0c0e, roughness: 0.9 });
    const glove = new THREE.MeshStandardMaterial({ color: accent, roughness: 0.75 });
    const add = (g: THREE.BufferGeometry, m: THREE.Material, x = 0, y = 0, z = 0) => {
      const mesh = new THREE.Mesh(g, m);
      mesh.position.set(x, y, z);
      this.wheel.add(mesh);
      return mesh;
    };

    const plate = new THREE.Shape();
    plate.moveTo(-0.1, -0.062).lineTo(0.1, -0.062).quadraticCurveTo(0.125, 0, 0.115, 0.055).quadraticCurveTo(0, 0.075, -0.115, 0.055).quadraticCurveTo(-0.125, 0, -0.1, -0.062);
    add(new THREE.ExtrudeGeometry(plate, { depth: 0.014, bevelSize: 0.004, bevelThickness: 0.004, bevelSegments: 2 }), carbon, 0, 0, -0.018);
    for (const side of [-1, 1]) {
      add(new THREE.CapsuleGeometry(0.017, 0.1, 6, 12), grip, side * 0.132).rotation.z = side * 0.1;
      // Fingers wrap the grip, the thumb rests on top.
      for (let i = 0; i < 4; i++) add(new THREE.CapsuleGeometry(0.0125, 0.034, 4, 10).rotateZ(Math.PI / 2), glove, side * 0.139, 0.034 - i * 0.024, 0.014);
      add(new THREE.CapsuleGeometry(0.013, 0.04, 4, 10).rotateZ(side * -0.9), glove, side * 0.118, 0.055, 0.016);
      add(new THREE.SphereGeometry(0.036, 14, 10).scale(0.8, 1.35, 0.8), glove, side * 0.163, -0.002, -0.004);
      // Forearm from the wrist back and down to the elbow.
      const wrist = new THREE.Vector3(side * 0.168, -0.02, 0.012);
      const elbow = new THREE.Vector3(side * 0.235, -0.17, 0.27);
      const arm = add(new THREE.CylinderGeometry(0.03, 0.044, wrist.distanceTo(elbow), 14), glove);
      arm.position.copy(wrist).add(elbow).multiplyScalar(0.5);
      arm.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), wrist.sub(elbow).normalize());
      for (const [k, color] of [0xff3b30, 0x2fd06f, 0x45c4f5].entries()) {
        add(new THREE.CylinderGeometry(0.0062, 0.0062, 0.008, 12).rotateX(Math.PI / 2), new THREE.MeshStandardMaterial({ color, roughness: 0.4, emissive: color, emissiveIntensity: 0.25 }), side * 0.092, 0.036 - k * 0.026, 0.004);
      }
    }
    for (const x of [-0.045, 0, 0.045]) add(new THREE.CylinderGeometry(0.011, 0.012, 0.012, 14).rotateX(Math.PI / 2), grip, x, -0.043, 0.004);

    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    this.ctx = canvas.getContext('2d')!;
    this.texture = new THREE.CanvasTexture(canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    add(new THREE.PlaneGeometry(0.136, 0.068), new THREE.MeshBasicMaterial({ map: this.texture, fog: false }), 0, 0.018, 0.002);

    this.group.position.set(0, 0.705, -0.46);
    this.group.rotation.x = -0.35;
    this.group.add(this.wheel);
    this.group.visible = false;
  }

  update(steer: number, gear: number, kmh: number, battery: number, revs: number): void {
    // Road-wheel angle, geared up to the turn of the driver's hands.
    this.wheel.rotation.z = -steer * 5.5;
    const lit = Math.round(revs * 12);
    const key = `${gear}|${Math.round(kmh)}|${Math.round(battery * 40)}|${lit}`;
    if (key === this.shown) return;
    this.shown = key;
    const { ctx } = this;
    ctx.fillStyle = '#06080b';
    ctx.fillRect(0, 0, W, H);
    for (let i = 0; i < 12; i++) {
      ctx.fillStyle = i >= lit ? '#22262c' : i < 4 ? '#2fd06f' : i < 8 ? '#ff3b30' : '#45c4f5';
      ctx.fillRect(8 + i * 20.2, 7, 16, 11);
    }
    ctx.fillStyle = '#f6f3ee';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.font = "800 92px 'Saira Condensed'";
    ctx.fillText(String(gear), W / 2, 100);
    ctx.font = "700 46px 'Saira Condensed'";
    ctx.fillText(String(Math.round(kmh)), 46, 80);
    ctx.fillText(String(Math.round(battery * 100)), W - 46, 80);
    ctx.fillStyle = '#45c4f5';
    ctx.fillRect(8, 110, (W - 16) * battery, 10);
    this.texture.needsUpdate = true;
  }
}
