import loops from '../assets/sound/flight/loops.json';
import { named } from './Stage';

// The sounds travel inside a script, like the aircraft. sound/ holds the code that makes them.
export const sounds = named(import.meta.glob('../assets/sound/flight/*.mp3', { query: '?inline', import: 'default', eager: true }), loops);
