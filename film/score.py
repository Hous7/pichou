"""Synthesises the flight film's music and sound.

    python film/score.py        writes film/public/score.wav
"""
import os

import numpy as np

from sound import BEAT, begin, boom, dum, fade, hz, jet, noise, pad, put, reed, t_of, tek, write

RATE = 48000
begin(24.0)

# 0 to 6.5 s: hangar. Low drone, slow heartbeat, engine start at 2 s.
put(pad([0, 7, 12], 6.9), 0, 0.42)
put(pad([-12], 24), 0, 0.3)
for at in (0, 2, 4):
    put(boom(), at, 0.62)
put(reed(12, 0.75), 0.75, 0.2, -0.2)
put(reed(13, 0.25), 1.5, 0.18, -0.2)
put(reed(12, 0.9), 1.75, 0.2, -0.2)
t = t_of(4.4)
whine = np.sin(2 * np.pi * np.cumsum(240 + 900 * (t / 4.4) ** 1.6) / RATE) * 0.5
put(fade(whine, 1.2, 0.3), 2.1, 0.09)
rise = noise(4.4, 50, 1800) * (t / 4.4) ** 2
put(fade(rise, 0.3, 0.12), 2.1, 0.85)
for i in range(8):
    put(tek(), 5.5 + i * 0.125, 0.12 + 0.05 * i, (-1) ** i * 0.4)

# 6.5 to 20 s: the drums play a saidi beat under a hijaz tune.
start, end = 6.5, 20.0
put(boom(), start, 1.0)
bar = 4 * BEAT
at = start
while at < end - 0.01:
    for step, kind in ((0, 'D'), (0.5, 't'), (1.5, 'D'), (2, 'D'), (3, 't'), (3.5, 'k'), (2.5, 'k'), (1, 'k')):
        w = at + step * BEAT
        if w < end:
            put(dum() if kind == 'D' else tek(), w, {'D': 0.85, 't': 0.5, 'k': 0.22}[kind], {'D': 0, 't': 0.3, 'k': -0.35}[kind])
    at += bar
for i, root in enumerate((0, 0, 1, 0, -2, 0, 0)):
    put(pad([root, root + 7, root + 12], bar + 0.4), start + i * bar, 0.4)
    for k in range(8):
        w = start + i * bar + k * BEAT / 2
        if w < end:
            tt = t_of(0.24)
            saw = sum(np.sin(2 * np.pi * hz(root - 12) * h * tt) / h for h in range(1, 9))
            put(fade(saw * np.exp(-tt * 9), 0.004, 0.05), w, 0.3)
# D hijaz: D, E flat, F sharp, G, A, B flat, C.
tune = [(12, 1), (13, 0.5), (16, 0.5), (17, 1), (16, 0.5), (13, 0.5), (12, 1.5), (16, 0.5), (17, 0.5), (19, 1.5), (20, 0.5), (19, 0.5), (17, 0.5), (16, 0.5),
        (19, 1), (20, 0.5), (22, 0.5), (24, 2), (22, 0.5), (20, 0.5), (19, 1), (20, 0.5), (19, 0.5), (17, 0.5), (16, 0.5), (13, 0.5), (16, 0.5), (12, 2)]
w = start + bar / 2
for note, beats in tune:
    if w + 0.1 < end:
        put(reed(note, beats * BEAT * 0.96), w, 0.3, -0.12)
        put(reed(note, beats * BEAT * 0.9, 0.4), w + 0.26, 0.07, 0.5)
    w += beats * BEAT

# Sounds that belong to the pictures. Cuts fall on 6.5, 9, 11, 13, 16, 18 and 20 s.
put(jet(2.6), 6.5, 0.42, -0.3)
pass_by = jet(2.2, 70, 2600) * np.exp(-((t_of(2.2) - 1.05) / 0.42) ** 2)
put(pass_by, 9.0, 1.5)
put(jet(2.2, 40, 500), 11.0, 0.5)
for shot in (13.5,):
    tt = t_of(1.4)
    put(noise(1.4, 500, 4200) * np.exp(-tt * 2.6), shot, 0.55, 0.2)
for i in range(int(2 / 0.0625)):
    tt = t_of(0.09)
    put(noise(0.09, 120, 2600) * np.exp(-tt * 40), 16.0 + i * 0.0625, 0.34, 0.1 * (-1) ** i)
for f in (10, 18, 26):
    tt = t_of(0.9)
    put(noise(0.9, 1400, 9000) * np.exp(-tt * 5), 18.0 + f / 24, 0.42, 0.3)
put(jet(2.2, 60, 1400), 18.0, 0.35)

# 20 s: title. One hit, one held chord.
put(boom(), 20.0, 1.25)
put(pad([0, 7, 12, 16, 19], 4.0), 20.0, 0.62)
put(reed(24, 0.9), 20.25, 0.2)
put(reed(22, 0.25), 21.15, 0.18)
put(reed(20, 0.25), 21.4, 0.18)
put(reed(19, 1.9), 21.65, 0.22)
put(jet(3.6, 50, 900), 20.0, 0.3)
if os.path.exists(cues := os.path.join(os.path.dirname(os.path.abspath(__file__)), 'cues.txt')):
    # Frames at which something explodes in the captured footage.
    for line in open(cues):
        if line.strip():
            put(boom(), int(line) / 24, 0.8)

write('score.wav')
