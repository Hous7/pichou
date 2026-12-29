import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { createGlowMaterial, glowMesh } from '../effects/glowMaterial';

/** Models built by blender/build.py. */
export interface GameModels {
  jet: THREE.Group;
  raider: THREE.Group;
  missile: THREE.Mesh;
}

const LAMPS: Record<string, [color: number, intensity: number]> = {
  LampRed: [0xff1810, 7],
  LampGreen: [0x18ff50, 5],
  LampWhite: [0xfff2d8, 6],
  Strip: [0x9dff70, 1.1],
  Screen: [0x35d9a8, 1.6],
  Burner: [0xff5a18, 3.2],
  Eye: [0xff1a08, 9],
};

/** Swaps Blender's emissive placeholders for materials that feed the bloom pass, and sets shadows. */
function prepare(root: THREE.Object3D): void {
  const lamps: THREE.Mesh[] = [];
  root.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const m = o.material as THREE.MeshStandardMaterial;
    if (LAMPS[m.name]) {
      lamps.push(o);
    } else if (m.name === 'Glass') {
      // Gold-tinted canopy: mostly reflection, with the pilot visible inside.
      o.material = new THREE.MeshPhysicalMaterial({
        color: 0x8a5212, roughness: 0.04, clearcoat: 1, clearcoatRoughness: 0.02, specularColor: 0xffcf80,
        envMapIntensity: 2.2, transparent: true, opacity: 0.74,
      });
    } else {
      o.castShadow = o.receiveShadow = true;
      // At sunset a fully metallic skin mirrors the dark ground and turns black.
      m.metalness = 0.55;
      m.color.setScalar(1.5);
      m.envMapIntensity = 1.5;
      for (const t of [m.map, m.normalMap, m.roughnessMap]) if (t) t.anisotropy = 8;
    }
  });
  for (const lamp of lamps) {
    const [color, intensity] = LAMPS[(lamp.material as THREE.Material).name];
    const mesh = glowMesh(lamp.geometry, createGlowMaterial(color, intensity));
    mesh.position.copy(lamp.position);
    lamp.parent!.add(mesh);
    lamp.removeFromParent();
  }
}

export async function loadModels(): Promise<GameModels> {
  const { jetData, raiderData } = await import('./modelData');
  const loader = new GLTFLoader();
  // Textures load as <img>. The default fetches blob: URLs, which strict page policies block.
  loader.register((parser) => {
    parser.textureLoader = new THREE.TextureLoader(parser.options.manager);
    return { name: 'KEF_image_textures' };
  });
  const [jet, armed] = await Promise.all([loader.parseAsync(jetData(), ''), loader.parseAsync(raiderData(), '')]);
  prepare(jet.scene);
  prepare(armed.scene);
  const missile = armed.scene.getObjectByName('Missile') as THREE.Mesh;
  missile.removeFromParent();
  missile.position.set(0, 0, 0);
  return { jet: jet.scene, raider: armed.scene, missile };
}
