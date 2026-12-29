// Travels inside a script, like the aircraft models. Some hosts serve .glb files as downloads.
import car from '../assets/models/car.glb?inline';

export const carData = (): ArrayBuffer => Uint8Array.from(atob(car.slice(car.indexOf(',') + 1)), (c) => c.charCodeAt(0)).buffer;
