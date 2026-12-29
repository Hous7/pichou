import { Composition } from 'remotion';
import { Film, LENGTH } from './Film';
import { FPS } from './kit';
import { Race, RACE_LENGTH } from './Race';

const screen = { fps: FPS, width: 1280, height: 720 };

export const Root = () => (
  <>
    <Composition id="Film" component={Film} durationInFrames={LENGTH} {...screen} />
    <Composition id="Race" component={Race} durationInFrames={RACE_LENGTH} {...screen} />
  </>
);
