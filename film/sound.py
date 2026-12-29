"""Instruments and mixing for the film scores. No samples: every sound is made here."""
import os
import wave

import numpy as np

RATE = 48000
BEAT = 0.5
rng = np.random.default_rng(52)
left = right = np.zeros(0)
n = 0


def begin(seconds):
    global left, right, n
    n = int(RATE * seconds)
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


def write(name):
    """Adds a short hall, evens out the level and saves to film/public."""
    mix = np.stack([left, right])
    # A short hall.
    hall = np.zeros(int(1.6 * RATE))
    hall[1:] = (rng.standard_normal(len(hall) - 1) * np.exp(-np.arange(len(hall) - 1) / RATE * 4.2))
    size = n + len(hall)
    wet = np.fft.irfft(np.fft.rfft(mix, size) * np.fft.rfft(hall, size), size)[:, :n]
    mix = mix + 0.2 * wet / np.max(np.abs(wet)) * np.max(np.abs(mix))
    mix = np.tanh(mix / np.percentile(np.abs(mix), 99.5) * 0.95) * 0.84
    mix *= np.clip(((n - np.arange(n)) / RATE) / 1.1, 0, 1)
    out = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'public', name)
    with wave.open(out, 'wb') as f:
        f.setnchannels(2)
        f.setsampwidth(2)
        f.setframerate(RATE)
        f.writeframes((mix.T * 32767).astype('<i2').tobytes())
    print(out, 'peak', round(float(np.max(np.abs(mix))), 3), 'rms', round(float(np.sqrt(np.mean(mix ** 2))), 3))
