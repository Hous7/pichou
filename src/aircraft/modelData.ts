// The models travel inside a script. Some hosts serve .glb files as downloads, which a page may not read.
import jet from '../assets/models/jet.glb?inline';
import raider from '../assets/models/raider.glb?inline';

const bytes = (uri: string): ArrayBuffer => Uint8Array.from(atob(uri.slice(uri.indexOf(',') + 1)), (c) => c.charCodeAt(0)).buffer;

export const jetData = (): ArrayBuffer => bytes(jet);
export const raiderData = (): ArrayBuffer => bytes(raider);
