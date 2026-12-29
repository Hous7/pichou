import type { ReactNode } from 'react';
import { AbsoluteFill, Audio, Easing, Img, interpolate, Sequence, staticFile, useCurrentFrame } from 'remotion';
import { clamp, Footage, Rise } from './kit';

const PAPAYA = '#ff6a00';
const WHITE = '#f6f3ee';
const NIGHT = '#0b0c0f';

/**
 * The car is built up one technique at a time, then raced. Lengths are
 * multiples of 12 frames, which is one beat of race_score.py at 120 bpm.
 */
const CUT: readonly { shot: string; frames: number; big?: string; small?: string }[] = [
  { shot: 'cage', frames: 48, big: 'Subdivision surface', small: 'A few hundred points, smoothed twice' },
  { shot: 'bevel', frames: 36, big: 'Bevel', small: 'Every hard edge catches a line of light' },
  { shot: 'pbr', frames: 36, big: 'PBR materials', small: 'Rubber, steel, carbon and paint' },
  { shot: 'coat', frames: 36, big: 'Clear coat', small: 'Lacquer over papaya' },
  { shot: 'hero', frames: 48, big: 'Ray tracing', small: 'Light traced by Blender Cycles' },
  { shot: 'suspension', frames: 60, big: 'Rig and suspension', small: 'Four springs, 24 arms, one kerb' },
  { shot: 'mirror', frames: 48, big: 'HDRI', small: 'The street of Le Kef, mirrored in the paint' },
  { shot: 'brake', frames: 48, big: 'Emission', small: 'Rain light, side lamps, hot discs' },
  { shot: 'blur', frames: 48, big: 'Motion blur', small: 'The spokes vanish at 245 km/h' },
  { shot: 'tone', frames: 48, big: 'Tone mapping' },
  { shot: 'grid', frames: 48, big: 'Instancing', small: 'Ten cars, drawn together' },
  { shot: 'away', frames: 96 },
];

const starts = CUT.map((_, i) => CUT.slice(0, i).reduce((sum, d) => sum + d.frames, 0));
export const RACE_LENGTH = CUT.reduce((sum, c) => sum + c.frames, 0);

const Caption = ({ frames, big, small }: { frames: number; big: string; small?: string }) => {
  const frame = useCurrentFrame();
  return (
    <AbsoluteFill style={{ opacity: interpolate(frame, [frames - 6, frames - 1], [1, 0], clamp), justifyContent: 'flex-end', padding: '0 72px 64px', background: 'linear-gradient(transparent 60%, rgb(6 7 10 / 0.66))' }}>
      <Rise delay={3} style={{ fontSize: 88, fontWeight: 800, lineHeight: 0.98 }}>{big}</Rise>
      {small && <Rise delay={7} style={{ fontSize: 32, lineHeight: 1.25 }}>{small}</Rise>}
    </AbsoluteFill>
  );
};

/** The same frame before and after the tone curve, split by a moving line. */
const Wipe = ({ frames }: { frames: number }) => {
  const frame = useCurrentFrame();
  const x = interpolate(frame, [8, 34], [100, 0], { ...clamp, easing: Easing.inOut(Easing.cubic) });
  const src = staticFile(`shots/race/tone-raw/${String(frame).padStart(3, '0')}.jpg`);
  const push = interpolate(frame, [0, frames], [1.01, 1.045]);
  return (
    <AbsoluteFill>
      <AbsoluteFill style={{ clipPath: `inset(0 ${100 - x}% 0 0)` }}>
        <Img src={src} style={{ width: '100%', height: '100%', objectFit: 'cover', transform: `scale(${push})` }} />
      </AbsoluteFill>
      {x > 0 && x < 100 && <div style={{ position: 'absolute', top: 0, bottom: 0, left: `${x}%`, width: 4, marginLeft: -2, background: WHITE }} />}
    </AbsoluteFill>
  );
};

const Title = () => {
  const shade = interpolate(useCurrentFrame(), [0, 24], [0, 0.44], clamp);
  return (
    <AbsoluteFill style={{ alignItems: 'center', justifyContent: 'center', background: `rgb(8 9 12 / ${shade})`, textAlign: 'center' }}>
      <Rise delay={8} style={{ font: "700 64px/1.5 'Noto Sans Arabic', 'Geeza Pro', 'DejaVu Sans', sans-serif", color: PAPAYA }}>الكاف</Rise>
      <Rise delay={2} style={{ fontSize: 168, fontWeight: 800, lineHeight: 0.95, letterSpacing: '-0.01em' }}>Grand Prix du Kef</Rise>
      <Rise delay={16} style={{ fontSize: 40, lineHeight: 1.25 }}>3.54 km of city streets</Rise>
    </AbsoluteFill>
  );
};

export const Race = () => {
  const frame = useCurrentFrame();
  const black = interpolate(frame, [0, 12, RACE_LENGTH - 16, RACE_LENGTH - 2], [1, 0, 0, 1], clamp);
  return (
    <AbsoluteFill style={{ background: NIGHT, color: WHITE, fontFamily: "'Saira Condensed', sans-serif", fontWeight: 500 }}>
      {CUT.map(({ shot, frames, big, small }, i) => {
        let over: ReactNode = null;
        if (shot === 'tone') over = <Wipe frames={frames} />;
        if (shot === 'away') over = <Title />;
        return (
          <Sequence key={shot} from={starts[i]} durationInFrames={frames}>
            <Footage shot={`race/${shot}`} frames={frames} />
            {over}
            {big && <Caption frames={frames} big={big} small={small} />}
          </Sequence>
        );
      })}
      <AbsoluteFill style={{ background: NIGHT, opacity: black }} />
      <Audio src={staticFile('race-score.wav')} />
    </AbsoluteFill>
  );
};
