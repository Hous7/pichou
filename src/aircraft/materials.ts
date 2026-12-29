import * as THREE from 'three';
import { hash2 } from '../core/math';

function canvasTexture(size: number, paint: (ctx: CanvasRenderingContext2D) => void, srgb: boolean): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  paint(canvas.getContext('2d')!);
  const t = new THREE.CanvasTexture(canvas);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Fine scratches along U plus a grid of panel seams. Used for roughness and bump. */
function brushedMaps(): { roughness: THREE.Texture; bump: THREE.Texture } {
  const size = 1024;
  const scratches = (ctx: CanvasRenderingContext2D, base: number, spread: number) => {
    ctx.fillStyle = `rgb(${base},${base},${base})`;
    ctx.fillRect(0, 0, size, size);
    for (let i = 0; i < 5200; i++) {
      const v = Math.round(base + (hash2(i, 1) - 0.5) * spread);
      ctx.fillStyle = `rgba(${v},${v},${v},0.35)`;
      ctx.fillRect(hash2(i, 2) * size - 200, hash2(i, 3) * size, 120 + hash2(i, 4) * 500, 1);
    }
  };
  const seams = (ctx: CanvasRenderingContext2D, style: string) => {
    ctx.strokeStyle = style;
    ctx.lineWidth = 2;
    for (let i = 0; i < 8; i++) {
      const x = ((i + 0.5 * hash2(i, 5)) / 8) * size;
      ctx.strokeRect(x, -4, 0, size + 8);
      const y = (i / 8) * size;
      ctx.strokeRect(hash2(i, 6) * size * 0.4, y, size * 0.5, 0);
    }
  };
  return {
    roughness: canvasTexture(size, (c) => { scratches(c, 168, 170); seams(c, 'rgb(240,240,240)'); }, false),
    bump: canvasTexture(size, (c) => { scratches(c, 190, 36); seams(c, 'rgb(40,40,40)'); }, false),
  };
}

/** Fin roundel based on the Tunisian flag: white disc, red crescent and star. */
function roundelTexture(): THREE.Texture {
  return canvasTexture(256, (ctx) => {
    const disc = (x: number, y: number, r: number, fill: string) => {
      ctx.fillStyle = fill;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    };
    ctx.fillStyle = '#c8102e';
    ctx.fillRect(0, 0, 256, 256);
    disc(128, 128, 112, '#f7f3ea');
    disc(124, 128, 78, '#c8102e');
    disc(144, 128, 62, '#f7f3ea');
    ctx.fillStyle = '#c8102e';
    ctx.beginPath();
    for (let i = 0; i < 10; i++) {
      const r = i % 2 ? 15 : 38;
      const a = Math.PI + (i * Math.PI) / 5;
      ctx.lineTo(150 + Math.cos(a) * r, 128 + Math.sin(a) * r);
    }
    ctx.fill();
  }, true);
}

export function createAircraftMaterials() {
  const maps = brushedMaps();
  return {
    /** Bare brushed aluminium. Anisotropy stretches highlights across the grain. */
    skin: new THREE.MeshPhysicalMaterial({
      color: 0xd5d8dc,
      metalness: 1,
      roughness: 0.46,
      roughnessMap: maps.roughness,
      bumpMap: maps.bump,
      bumpScale: 0.6,
      anisotropy: 0.55,
      envMapIntensity: 1.25,
    }),
    /** Lacquered red trim. */
    paint: new THREE.MeshPhysicalMaterial({
      color: 0xa80f22,
      metalness: 0.25,
      roughness: 0.38,
      clearcoat: 1,
      clearcoatRoughness: 0.08,
      envMapIntensity: 1.1,
    }),
    /** Heat-stained steel for nozzles and intake lips. */
    steel: new THREE.MeshStandardMaterial({
      color: 0x6f6259,
      metalness: 1,
      roughness: 0.34,
      roughnessMap: maps.roughness,
      envMapIntensity: 1.2,
      side: THREE.DoubleSide,
    }),
    dark: new THREE.MeshStandardMaterial({ color: 0x17181b, metalness: 0.4, roughness: 0.6 }),
    /** Smoked canopy: mostly reflection, with the cockpit faintly visible. */
    glass: new THREE.MeshPhysicalMaterial({
      color: 0x0c1a22,
      metalness: 0,
      roughness: 0.03,
      ior: 1.52,
      clearcoat: 1,
      clearcoatRoughness: 0.02,
      specularIntensity: 1,
      envMapIntensity: 2.4,
      transparent: true,
      opacity: 0.62,
    }),
    roundel: new THREE.MeshStandardMaterial({
      map: roundelTexture(),
      roughness: 0.4,
      metalness: 0.1,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    }),
    propBlur: new THREE.MeshStandardMaterial({
      color: 0x9a9ea5,
      metalness: 0.6,
      roughness: 0.4,
      transparent: true,
      opacity: 0.1,
      side: THREE.DoubleSide,
      depthWrite: false,
    }),
  };
}

export type AircraftMaterials = ReturnType<typeof createAircraftMaterials>;
