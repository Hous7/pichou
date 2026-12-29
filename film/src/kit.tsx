import '@fontsource/saira-condensed/latin-500.css';
import '@fontsource/saira-condensed/latin-800.css';
import type { CSSProperties, ReactNode } from 'react';
import { AbsoluteFill, Easing, Img, interpolate, staticFile, useCurrentFrame } from 'remotion';

export const FPS = 24;
export const clamp = { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' } as const;
export const settle = { ...clamp, easing: Easing.out(Easing.cubic) };

/** One shot, played from its captured or rendered frames, with a slow push in. */
export const Footage = ({ shot, frames }: { shot: string; frames: number }) => {
  const frame = useCurrentFrame();
  const push = interpolate(frame, [0, frames], [1.01, 1.045]);
  // Each cut lands a little bright, like a shutter opening.
  const light = interpolate(frame, [0, 7], [1.5, 1], settle);
  return (
    <AbsoluteFill style={{ filter: `brightness(${light})` }}>
      <Img src={staticFile(`shots/${shot}/${String(frame).padStart(3, '0')}.jpg`)} style={{ width: '100%', height: '100%', objectFit: 'cover', transform: `scale(${push})` }} />
    </AbsoluteFill>
  );
};

/** Text that rises out of its own baseline. */
export const Rise = ({ children, delay = 0, style }: { children: ReactNode; delay?: number; style?: CSSProperties }) => {
  const y = interpolate(useCurrentFrame() - delay, [0, 14], [108, 0], settle);
  return (
    <div style={{ overflow: 'hidden', ...style }}>
      <div style={{ paddingBottom: '0.14em', transform: `translateY(${y}%)` }}>{children}</div>
    </div>
  );
};
