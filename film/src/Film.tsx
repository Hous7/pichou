import '@fontsource/saira-condensed/latin-500.css';
import '@fontsource/saira-condensed/latin-800.css';
import type { CSSProperties, ReactNode } from 'react';
import { AbsoluteFill, Audio, Easing, Img, interpolate, Sequence, staticFile, useCurrentFrame } from 'remotion';

export const FPS = 24;
const CREAM = '#fff4de';
const AMBER = '#ffb14a';

/** Shots in order. Lengths are multiples of 12 frames, which is one beat of score.py at 120 bpm. */
const CUT = [
  { shot: 'nose', frames: 48, source: 48 },
  { shot: 'tail', frames: 48, source: 48 },
  { shot: 'hero', frames: 60, source: 60 },
  { shot: 'valley', frames: 60, source: 60 },
  { shot: 'flyby', frames: 48, source: 48 },
  { shot: 'raiders', frames: 48, source: 48 },
  { shot: 'lock', frames: 72, source: 72 },
  { shot: 'gun', frames: 48, source: 48 },
  { shot: 'flares', frames: 48, source: 48 },
  { shot: 'away', frames: 96, source: 96 },
] as const;
type Shot = (typeof CUT)[number]['shot'];

const START = Object.fromEntries(CUT.map((c, i) => [c.shot, CUT.slice(0, i).reduce((sum, d) => sum + d.frames, 0)])) as Record<Shot, number>;
export const LENGTH = CUT.reduce((sum, c) => sum + c.frames, 0);

const clamp = { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' } as const;
const settle = { ...clamp, easing: Easing.out(Easing.cubic) };

/** One shot, played from its captured or rendered frames, with a slow push in. */
const Footage = ({ shot, source, frames }: { shot: Shot; source: number; frames: number }) => {
  const frame = useCurrentFrame();
  const index = Math.min(source - 1, frame);
  const push = interpolate(frame, [0, frames], [1.01, 1.045]);
  // Each cut lands a little bright, like a shutter opening.
  const light = interpolate(frame, [0, 7], [1.5, 1], settle);
  return (
    <AbsoluteFill style={{ filter: `brightness(${light})` }}>
      <Img src={staticFile(`shots/${shot}/${String(index).padStart(3, '0')}.jpg`)} style={{ width: '100%', height: '100%', objectFit: 'cover', transform: `scale(${push})` }} />
    </AbsoluteFill>
  );
};

/** Text that rises out of its own baseline. */
const Rise = ({ children, delay = 0, style }: { children: ReactNode; delay?: number; style?: CSSProperties }) => {
  const y = interpolate(useCurrentFrame() - delay, [0, 14], [108, 0], settle);
  return (
    <div style={{ overflow: 'hidden', ...style }}>
      <div style={{ transform: `translateY(${y}%)` }}>{children}</div>
    </div>
  );
};

const Caption = ({ frames, big, small }: { frames: number; big: string; small?: string }) => {
  const frame = useCurrentFrame();
  return (
    <AbsoluteFill style={{ opacity: interpolate(frame, [frames - 7, frames - 1], [1, 0], clamp), justifyContent: 'flex-end', padding: '0 72px 70px', background: 'linear-gradient(transparent 58%, rgb(20 10 6 / 0.62))' }}>
      <Rise delay={4} style={{ fontSize: 92, fontWeight: 800, lineHeight: 0.98 }}>{big}</Rise>
      {small && <Rise delay={9} style={{ fontSize: 32, lineHeight: 1.25, color: AMBER }}>{small}</Rise>}
    </AbsoluteFill>
  );
};

const Title = () => {
  const frame = useCurrentFrame();
  const shade = interpolate(frame, [0, 20], [0, 0.42], clamp);
  return (
    <AbsoluteFill style={{ alignItems: 'center', justifyContent: 'center', background: `rgb(33 16 9 / ${shade})`, textAlign: 'center' }}>
      <Rise delay={8} style={{ font: "700 64px/1.5 'Noto Sans Arabic', 'Geeza Pro', 'DejaVu Sans', sans-serif", color: AMBER }}>الكاف</Rise>
      <Rise delay={2} style={{ fontSize: 188, fontWeight: 800, lineHeight: 0.95, letterSpacing: '-0.01em' }}>Le Kef Flight</Rise>
      <Rise delay={16} style={{ marginTop: 16, fontSize: 40, lineHeight: 1.25 }}>Hold the sky over the city</Rise>
    </AbsoluteFill>
  );
};

export const Film = () => {
  const frame = useCurrentFrame();
  const black = interpolate(frame, [0, 14, LENGTH - 16, LENGTH - 2], [1, 0, 0, 1], clamp);
  // Wide bars open to the full frame when the film leaves the hangar.
  const bar = interpolate(frame, [START.valley - 3, START.valley + 9], [84, 0], { ...clamp, easing: Easing.inOut(Easing.cubic) });
  const at = (shot: Shot, node: (frames: number) => ReactNode) => {
    const { frames } = CUT.find((c) => c.shot === shot)!;
    return <Sequence from={START[shot]} durationInFrames={frames}>{node(frames)}</Sequence>;
  };
  return (
    <AbsoluteFill style={{ background: '#0d0705', color: CREAM, fontFamily: "'Saira Condensed', sans-serif", fontWeight: 500 }}>
      {CUT.map((c) => (
        <Sequence key={c.shot} from={START[c.shot]} durationInFrames={c.frames}>
          <Footage {...c} />
        </Sequence>
      ))}
      <AbsoluteFill style={{ background: `linear-gradient(#0d0705 ${bar}px, transparent ${bar}px, transparent ${720 - bar}px, #0d0705 ${720 - bar}px)` }} />
      {at('hero', (frames) => <Caption frames={frames} big="F-52" small="Twin engines, one city to defend" />)}
      {at('flyby', (frames) => <Caption frames={frames} big="Le Kef, Tunisia" />)}
      {at('raiders', (frames) => <Caption frames={frames} big="Five waves" small="They want the Kasbah" />)}
      {at('away', () => <Title />)}
      <AbsoluteFill style={{ background: '#0d0705', opacity: black }} />
      <Audio src={staticFile('score.wav')} />
    </AbsoluteFill>
  );
};
