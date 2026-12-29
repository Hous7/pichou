"""Synthesises the Grand Prix film's music and sound.

    python film/race_score.py        writes film/public/race-score.wav
"""
import numpy as np

from sound import BEAT, RATE, begin, boom, dum, fade, hz, noise, pad, put, reed, t_of, tek, write

FPS = 24
# Shot lengths in frames, as in src/Race.tsx.
CUTS = [48, 36, 36, 36, 48, 60, 48, 48, 48, 48, 48, 96]
starts = np.concatenate([[0], np.cumsum(CUTS)]) / FPS
END = float(starts[-1])
begin(END)


def engine(seconds, revs, load=1.0):
    """A V6 at `revs` (rpm over time, any number of points). Three firings a turn, with a rasp on top."""
    t = t_of(seconds)
    rpm = np.interp(t, np.linspace(0, seconds, len(revs)), revs)
    phase = 2 * np.pi * np.cumsum(rpm / 60) / RATE
    s = sum(np.sin(k * phase + 0.6 * np.sin(1.5 * phase)) * w for k, w in ((1.5, 0.5), (3, 1.0), (4.5, 0.35), (6, 0.6), (9, 0.34), (12, 0.18)))
    s = np.tanh(s * 1.1) + 0.12 * noise(seconds, 900, 6000) * load
    return fade(s, 0.03, 0.08) * 0.6


def tick(at, gain):
    """A metal click, as if a part locks into place."""
    t = t_of(0.35)
    put(sum(np.sin(2 * np.pi * f * t) * np.exp(-t * d) for f, d in ((2140, 26), (3420, 34), (5310, 48))) / 3, at, gain, 0.15)


# 0 to 8.5 s: the studio. Each part locks in on its cut over a held drone.
put(pad([0, 7, 12], 8.9), 0, 0.42)
put(pad([-12], END), 0, 0.26)
put(boom(), 0, 0.7)
for i in range(5):
    tick(starts[i], 0.3)
    put(dum(), starts[i], 0.7)
for i in range(17):
    put(tek(), 0.5 + i * BEAT, 0.12 + 0.012 * i, 0.35 * (-1) ** i)
for at, note, long in ((2.0, 12, 0.7), (2.75, 13, 0.25), (3.0, 16, 0.45), (3.5, 17, 1.4), (5.0, 16, 0.45), (5.5, 13, 0.45), (6.0, 12, 0.9)):
    put(reed(note, long), at, 0.2, -0.15)
# The engine wakes under the hero shot and is flat out at the cut to the street.
put(engine(2.0, [3800, 4200, 7000, 5200, 11800]), 6.5, 0.34)
rise = noise(1.6, 200, 5000) * (t_of(1.6) / 1.6) ** 2
put(rise, 6.9, 0.4)

# 8.5 s to the title: a faster saidi beat, a bass line and a hijaz tune.
go, title = float(starts[5]), float(starts[11])
put(boom(), go, 1.0)
bar = 4 * BEAT
at = go
while at < title - 0.01:
    for step, kind in ((0, 'D'), (0.5, 't'), (1, 'k'), (1.5, 'D'), (2, 'D'), (2.5, 'k'), (3, 't'), (3.25, 'k'), (3.5, 'k'), (3.75, 't')):
        w = at + step * BEAT
        if w < title:
            put(dum() if kind == 'D' else tek(), w, {'D': 0.85, 't': 0.5, 'k': 0.24}[kind], {'D': 0, 't': 0.3, 'k': -0.35}[kind])
    at += bar
for i, root in enumerate((0, 0, 1, -2, 0, 1, 0)):
    if go + i * bar >= title:
        break
    put(pad([root, root + 7, root + 12], bar + 0.3), go + i * bar, 0.34)
    for k in range(16):
        w = go + i * bar + k * BEAT / 4
        if w < title:
            tt = t_of(0.13)
            saw = sum(np.sin(2 * np.pi * hz(root - 12 + (12 if k % 4 == 3 else 0)) * h * tt) / h for h in range(1, 9))
            put(fade(saw * np.exp(-tt * 14), 0.004, 0.04), w, 0.26)
tune = [(24, 1), (22, 0.5), (20, 0.5), (19, 1), (20, 0.5), (19, 0.5), (17, 0.5), (16, 0.5), (13, 0.5), (16, 0.5), (12, 2),
        (19, 1), (20, 0.5), (22, 0.5), (24, 1.5), (25, 0.5), (24, 0.5), (22, 0.5), (20, 0.5), (22, 0.5), (19, 2)]
w = go + bar
for note, beats in tune:
    if w + 0.1 < title:
        put(reed(note, beats * BEAT * 0.94), w, 0.26, -0.12)
        put(reed(note, beats * BEAT * 0.9, 0.4), w + 0.25, 0.06, 0.5)
    w += beats * BEAT

# What each street shot sounds like.
put(engine(2.5, [8800, 9300, 9100, 9900]), starts[5], 0.24)
for k in range(9):
    # Kerb blocks under the right-hand wheels.
    tt = t_of(0.1)
    put(noise(0.1, 60, 700) * np.exp(-tt * 38), starts[5] + 0.75 + k * 0.045, 0.5, 0.4)
put(engine(2.0, [9800, 11600, 8800, 10400]), starts[6], 0.22)
put(engine(2.0, [11400, 9000, 10600, 7600, 9000, 6200, 5200], 0.4), starts[7], 0.3)
put(noise(1.2, 1800, 7000) * np.exp(-t_of(1.2) * 1.6), starts[7] + 0.25, 0.16)
by = engine(2.0, [11600, 11500, 10900, 9400, 9200]) * (0.25 + np.exp(-((t_of(2.0) - 1.0) / 0.45) ** 2))
put(by, starts[8], 0.4, 0.2)
put(engine(2.0, [9000, 11800]), starts[9], 0.2)
# The grid: ten engines held on the limiter.
for k in range(5):
    put(engine(2.0, [5200 + 300 * k, 9800 + 260 * k, 9200 + 350 * k, 11800], 0.6), starts[10] + 0.03 * k, 0.1, (k - 2) * 0.35)

put(boom(), title, 1.25)
put(pad([0, 7, 12, 16, 19], END - title), title, 0.62)
put(engine(3.6, [11000, 11800, 9400, 11200, 8000]) * np.exp(-t_of(3.6) * 0.9), title, 0.26, -0.2)
for at, note, long in ((0.25, 24, 0.9), (1.15, 22, 0.25), (1.4, 20, 0.25), (1.65, 19, 1.9)):
    put(reed(note, long), title + at, 0.22)

write('race-score.wav')
