import loops from '../assets/sound/race/loops.json';
import { named } from './Stage';

// The sounds travel inside a script, like the car. sound/ holds the code that makes them.
export const sounds = named(import.meta.glob('../assets/sound/race/*.mp3', { query: '?inline', import: 'default', eager: true }), loops);
