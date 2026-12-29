"""Synthesises the film's music and sound. No samples: every sound is made here.

    python film/score.py        writes film/public/score.wav
"""
import os
import wave

import numpy as np

RATE = 48000
LENGTH = 24.0
BEAT = 0.5
rng = np.random.default_rng(52)
n = int(RATE * LENGTH)
left, right = np.zeros(n), np.zeros(n)


def put(sound, at, gain=1.0, pan=0.0):
    i = int(at * RATE)
    if i >= n:
        return
    s = sound[: n - i] * gain
    left[i:i + len(s)] += s * np.sqrt(0.5 * (1 - pan))
    right[i:i + len(s)] += s * np.sqrt(0.5 * (1 + pan))


def t_of(seconds):
    return np.arange(int(seconds * RATE)) / RATE


def band(sound, low, high):
    f = np.fft.rfftfreq(len(sound), 1 / RATE)
    spectrum = np.fft.rfft(sound)
    spectrum *= 1 / (1 + (low / np.maximum(f, 1e-3)) ** 4) / (1 + (f / high) ** 4)
    return np.fft.irfft(spectrum, len(sound))


def noise(seconds, low, high):
    s = band(rng.standard_normal(int(seconds * RATE)), low, high)
    return s / np.max(np.abs(s))


def fade(sound, a, b):
    t = t_of(len(sound) / RATE)[: len(sound)]
    return sound * np.clip(t / a, 0, 1) * np.clip((len(sound) / RATE - t) / b, 0, 1)


def hz(semitones):
    """Relative to D2."""
    return 73.42 * 2 ** (semitones / 12)


def dum(deep=62):
    t = t_of(0.6)
    return np.sin(2 * np.pi * (deep * t + 26 * (1 - np.exp(-t * 26)) / 26 * 3)) * np.exp(-t * 7.5) + 0.25 * noise(0.6, 80, 900) * np.exp(-t * 60)


def tek():
    t = t_of(0.12)
    return noise(0.12, 1500, 7000) * np.exp(-t * 55) + 0.3 * np.sin(2 * np.pi * 620 * t) * np.exp(-t * 60)


def boom():
    t = t_of(3.2)
    return 1.1 * np.sin(2 * np.pi * (36 * t + 1.6 * (1 - np.exp(-t * 9)))) * np.exp(-t * 1.7) + 0.7 * noise(3.2, 25, 700) * np.exp(-t * 2.6)


def reed(semitone, seconds, bright=1.0):
    """A nasal reed, near the sound of a Tunisian zokra."""
    t = t_of(seconds)
    f = hz(semitone)
    vibrato = 0.006 * np.sin(2 * np.pi * 5.6 * t) * np.clip(t * 3, 0, 1)
    slide = -0.03 * np.exp(-t * 22)
    phase = 2 * np.pi * np.cumsum(f * (1 + vibrato + slide)) / RATE
    s = sum(np.sin(k * phase) * w for k, w in ((1, 0.5), (2, 0.8), (3, 0.7), (4, 0.5 * bright), (5, 0.35 * bright), (6, 0.2 * bright), (8, 0.1 * bright)))
    return fade(s, 0.03, min(0.12, seconds / 3)) / 3


def pad(notes, seconds):
    t = t_of(seconds)
    s = np.zeros(len(t))
    for note in notes:
        for detune in (-0.004, 0.0035):
            phase = 2 * np.pi * hz(note) * (1 + detune) * t + rng.random() * 6
            s += sum(np.sin(k * phase) / k ** 1.5 for k in range(1, 7))
    return fade(s, 0.4, 0.8) / (len(notes) * 2)


def jet(seconds, low=60, high=1500):
    return fade(noise(seconds, low, high), 0.3, 0.6)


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
for shot in (13.0 + 12 / 24,):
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

mix = np.stack([left, right])
# A short hall.
hall = np.zeros(int(1.6 * RATE))
hall[1:] = (rng.standard_normal(len(hall) - 1) * np.exp(-np.arange(len(hall) - 1) / RATE * 4.2))
size = n + len(hall)
wet = np.fft.irfft(np.fft.rfft(mix, size) * np.fft.rfft(hall, size), size)[:, :n]
mix = mix + 0.2 * wet / np.max(np.abs(wet)) * np.max(np.abs(mix))
mix = np.tanh(mix / np.percentile(np.abs(mix), 99.5) * 0.95) * 0.84
mix *= np.clip((LENGTH - np.arange(n) / RATE) / 1.1, 0, 1)
out = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'public', 'score.wav')
with wave.open(out, 'wb') as f:
    f.setnchannels(2)
    f.setsampwidth(2)
    f.setframerate(RATE)
    f.writeframes((mix.T * 32767).astype('<i2').tobytes())
print(out, 'peak', round(float(np.max(np.abs(mix))), 3), 'rms', round(float(np.sqrt(np.mean(mix ** 2))), 3))
