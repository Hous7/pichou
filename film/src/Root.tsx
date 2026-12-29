import { Composition } from 'remotion';
import { Film, FPS, LENGTH } from './Film';

export const Root = () => <Composition id="Film" component={Film} durationInFrames={LENGTH} fps={FPS} width={1280} height={720} />;
