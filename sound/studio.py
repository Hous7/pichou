"""Instruments, rooms and mastering for the game sound. No samples: every sound is made here."""
import functools
import json
import os
import shutil
import subprocess
import wave

import numpy as np

RATE = 48000
HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, '..', 'src', 'assets', 'sound')
rng = np.random.default_rng(1881)


# --- Tools ---

def times(seconds):
    return np.arange(int(round(seconds * RATE))) / RATE


def shape(sound, response):
    """Filters by a magnitude response, given as a function of frequency."""
    n = sound.shape[-1]
    return np.fft.irfft(np.fft.rfft(sound) * response(np.fft.rfftfreq(n, 1 / RATE)), n)


def low(fc, order=2):
    return lambda f: 1 / np.sqrt(1 + (f / fc) ** (2 * order))


def high(fc, order=2):
    return lambda f: 1 / np.sqrt(1 + (fc / np.maximum(f, 1e-3)) ** (2 * order))


def band(lo, hi, order=2):
    return lambda f: low(hi, order)(f) * high(lo, order)(f)


def peaks(*rows):
    """Resonances as (frequency, width, gain)."""
    return lambda f: sum(g / (1 + ((f - c) / w) ** 2) for c, w, g in rows)


def noise(seconds, lo, hi, order=2):
    s = shape(rng.standard_normal(len(times(seconds))), band(lo, hi, order))
    return s / np.sqrt(np.mean(s ** 2)) * 0.3


def fade(sound, a, b):
    n = sound.shape[-1]
    t = np.arange(n) / RATE
    return sound * np.clip(t / max(a, 1e-4), 0, 1) * np.clip((n / RATE - t) / max(b, 1e-4), 0, 1)


def unit(sound, level=1.0):
    return sound / max(1e-9, np.max(np.abs(sound))) * level


def hz(semitones):
    """Relative to D2."""
    return 73.42 * 2 ** (semitones / 12)


def saw(freq):
    """Band-limited sawtooth. `freq` holds one value per sample."""
    dt = freq / RATE
    ph = (np.cumsum(dt) + rng.random()) % 1
    s = 2 * ph - 1
    a = ph < dt
    t = ph[a] / dt[a]
    s[a] -= 2 * t - t * t - 1
    b = ph > 1 - dt
    t = (ph[b] - 1) / dt[b]
    s[b] -= t * t + 2 * t + 1
    return s


def spread(voices):
    """Seats a list of mono voices from left to right."""
    k = len(voices)
    out = np.zeros((2, max(map(len, voices))))
    for i, v in enumerate(voices):
        p = (i + 0.5) / k * 2 - 1
        out[0, :len(v)] += v * np.sqrt(0.5 * (1 - 0.8 * p))
        out[1, :len(v)] += v * np.sqrt(0.5 * (1 + 0.8 * p))
    return out / np.sqrt(k)


def ensemble(note, seconds, players, detune, vibrato, drift=0.012):
    t = times(seconds)
    voices = []
    for _ in range(players):
        wob = vibrato * np.sin(2 * np.pi * rng.uniform(4.7, 6.1) * t + rng.random() * 6) * np.clip(t * 2.5, 0, 1)
        f = hz(note) * (1 + rng.normal(0, detune) + wob)
        late = int(abs(rng.normal(0, drift)) * RATE)
        voices.append(np.concatenate([np.zeros(late), saw(f)])[:len(t)])
    return spread(voices)


# --- Orchestra. Each returns stereo, near unit level ---

BODY = peaks((290, 90, 0.5), (470, 120, 0.6), (1100, 400, 0.5), (2600, 900, 0.55))


@functools.lru_cache(None)
def strings(note, seconds, attack=0.35, bright=3800):
    s = ensemble(note, seconds + 0.5, 9, 0.0035, 0.0045)
    s = shape(s, lambda f: (0.55 + BODY(f)) * low(bright, 1)(f) * high(hz(note) * 0.7)(f))
    return fade(s, attack, 0.6) * 0.55


@functools.lru_cache(None)
def spiccato(note, accent=1.0):
    """A short bowed stroke by a section."""
    t = times(0.42)
    s = ensemble(note, 0.42, 7, 0.004, 0, 0.004)
    s = shape(s, lambda f: (0.5 + 1.2 * BODY(f)) * low(3000 + 2800 * accent, 1)(f))
    bow = noise(0.42, 1800, 7500) * np.exp(-t * 55)
    return (s * np.exp(-t * 11) + bow * 0.7 * accent) * np.clip(t / 0.006, 0, 1) * np.clip((0.42 - t) / 0.05, 0, 1) * 0.75


@functools.lru_cache(None)
def brass(note, seconds, force=1.0, players=5):
    """Horns and trombones. They get brighter as they get louder."""
    t = times(seconds + 0.25)
    raw = ensemble(note, seconds + 0.25, players, 0.0028, 0.0025)
    dark = shape(raw, lambda f: low(650, 2)(f) * (0.8 + peaks((420, 200, 0.7))(f)))
    lit = shape(raw, lambda f: low(1900 + 2600 * force, 2)(f) * (0.7 + peaks((520, 220, 0.8), (1400, 500, 0.6))(f)))
    env = np.clip(t / 0.07, 0, 1) * (0.72 + 0.28 * np.exp(-t * 5)) * np.clip((seconds + 0.25 - t) / 0.25, 0, 1)
    glow = np.clip(env ** 2 * force * (0.55 + 0.45 * np.clip(t / max(0.2, seconds), 0, 1)), 0, 1)
    return np.tanh((dark * (1 - 0.5 * glow) + lit * glow) * 1.5) * env * 0.6


@functools.lru_cache(None)
def choir(note, seconds, attack=0.5, vowel='ah'):
    rows = {'ah': ((700, 110, 1), (1120, 130, 0.7), (2600, 220, 0.22), (3300, 300, 0.12)), 'oh': ((430, 90, 1), (800, 110, 0.6), (2500, 220, 0.1))}[vowel]
    s = ensemble(note, seconds + 0.7, 12, 0.005, 0.0085, 0.03)
    s = shape(s, lambda f: (0.05 + peaks(*rows)(f)) * high(hz(note) * 0.7)(f))
    air = shape(rng.standard_normal((2, s.shape[1])), lambda f: peaks(*rows)(f) * high(600)(f)) * 0.02
    return fade(s + air, attack, 0.8) * 1.1


@functools.lru_cache(None)
def oud(note, seconds=2.2, force=1.0):
    """A plucked double string with a wooden body."""
    t = times(seconds)
    s = np.zeros(len(t))
    for detune in (0.9988, 1.0013):
        for k in range(1, 34):
            f = hz(note) * k * detune * np.sqrt(1 + 0.00009 * k * k)
            if f > 11000:
                break
            s += np.sin(2 * np.pi * f * t + rng.random()) * np.sin(np.pi * k * 0.13) / k ** 0.85 * np.exp(-t * (1.5 + 0.55 * k / force))
    s = shape(s, lambda f: 0.6 + peaks((190, 60, 0.7), (420, 120, 0.6), (900, 260, 0.4))(f))
    pick = noise(seconds, 1400, 5200) * np.exp(-t * 190)
    s = fade(unit(s) + pick * 0.9, 0.0015, 0.1)
    return np.stack([s, s]) * 0.7


@functools.lru_cache(None)
def nay(note, seconds):
    """A reed flute: breath, slow vibrato and a slide into the note."""
    t = times(seconds + 0.15)
    f = hz(note) * (1 - 0.035 * np.exp(-t * 16) + 0.007 * np.sin(2 * np.pi * 5.1 * t) * np.clip((t - 0.25) * 2.2, 0, 1))
    ph = 2 * np.pi * np.cumsum(f) / RATE
    s = sum(np.sin(k * ph + p) * w for k, w, p in ((1, 1, 0), (2, 0.42, 1), (3, 0.2, 2), (4, 0.07, 0), (5, 0.03, 1)))
    breath = shape(rng.standard_normal(len(t)), peaks((hz(note) * 1.0, 90, 1), (hz(note) * 2, 160, 0.8), (3800, 2200, 0.16)))
    s = s + unit(breath) * (0.24 + 0.5 * np.exp(-t * 14))
    s = fade(s, 0.07, min(0.22, seconds / 3)) * (0.86 + 0.14 * np.sin(2 * np.pi * 5.1 * t))
    return np.stack([s, s]) * 0.5


@functools.lru_cache(None)
def zokra(note, seconds):
    """The bright reed of Tunisian street bands."""
    t = times(seconds + 0.06)
    f = hz(note) * (1 - 0.03 * np.exp(-t * 24) + 0.006 * np.sin(2 * np.pi * 5.8 * t) * np.clip(t * 3, 0, 1))
    s = saw(f) - 0.6 * saw(f * 1.0015)
    s = shape(s, lambda q: (0.08 + peaks((950, 260, 0.9), (1900, 420, 1), (3100, 600, 0.5))(q)) * high(300)(q))
    s = fade(np.tanh(unit(s) * 1.6), 0.025, 0.08)
    return np.stack([s, s]) * 0.4


@functools.lru_cache(None)
def bass(note, seconds, drive=2.2):
    t = times(seconds + 0.05)
    f = np.full(len(t), hz(note))
    s = saw(f) + 0.7 * saw(f * 1.004)
    growl = shape(s, low(1500, 2)) * np.exp(-t * 9) + shape(s, low(330, 2))
    s = np.tanh(growl * drive * 0.5) * 0.6 + 0.7 * np.sin(2 * np.pi * np.cumsum(f) / RATE)
    s = fade(s, 0.004, 0.05) * (0.55 + 0.45 * np.exp(-t * 7))
    return np.stack([s, s]) * 0.6


# --- Drums ---

def taiko(force=1.0, pitch=1.0):
    """Four players on big drums, never exactly together."""
    voices = []
    for _ in range(4):
        t = times(2.0)
        p = pitch * rng.uniform(0.97, 1.04)
        ph = 2 * np.pi * (58 * p * t + 3.4 * (1 - np.exp(-t * 19)))
        s = np.sin(ph) * np.exp(-t * 3.6) + 0.42 * np.sin(1.59 * ph) * np.exp(-t * 7) + 0.25 * np.sin(2.14 * ph) * np.exp(-t * 11)
        s += noise(2.0, 90, 1500) * np.exp(-t * 34) * 1.7 * force + noise(2.0, 1800, 6500) * np.exp(-t * 120) * 0.9 * force
        late = int(abs(rng.normal(0, 0.007)) * RATE)
        voices.append(np.concatenate([np.zeros(late), s])[:len(t)] * force)
    return np.tanh(spread(voices) * 0.9) * 0.95


def darbuka(kind):
    t = times(0.5)
    if kind == 'D':
        s = np.sin(2 * np.pi * (88 * t + 1.5 * (1 - np.exp(-t * 40)))) * np.exp(-t * 11) + noise(0.5, 200, 2200) * np.exp(-t * 90)
    else:
        ring = sum(np.sin(2 * np.pi * f * rng.uniform(0.99, 1.01) * t + rng.random()) * w for f, w in ((540, 0.5), (870, 0.6), (1310, 0.5), (2150, 0.4), (3240, 0.25)))
        s = ring * np.exp(-t * (30 if kind == 't' else 52)) * 0.55 + noise(0.5, 2200, 9500) * np.exp(-t * 95) * 1.5
        s *= 0.75 if kind == 't' else 0.42
    p = {'D': 0, 't': 0.3, 'k': -0.35}[kind]
    return np.stack([s * np.sqrt(0.5 * (1 - p)), s * np.sqrt(0.5 * (1 + p))]) * 1.1


def kick():
    t = times(0.5)
    s = np.sin(2 * np.pi * (46 * t + 3.6 * (1 - np.exp(-t * 48)))) * np.exp(-t * 8) + noise(0.5, 1500, 8000) * np.exp(-t * 260) * 0.6
    return np.stack([np.tanh(s * 1.6)] * 2) * 0.75


def snare(force=1.0):
    t = times(0.45)
    v = [(noise(0.45, 260, 9000) * np.exp(-t * 17) * 1.5 + np.sin(2 * np.pi * 196 * t) * np.exp(-t * 26) * 0.6) * force for _ in range(3)]
    return spread(v) * 0.8


def shaker(force=1.0):
    t = times(0.13)
    s = noise(0.13, 5200, 14000) * np.sin(np.pi * np.clip(t / 0.1, 0, 1)) ** 2 * force
    return np.stack([s * 0.6, s])


def cymbal(seconds=3.4):
    t = times(seconds)
    return np.stack([noise(seconds, 2600, 15000, 1) * (np.exp(-t * 2.1) + 0.6 * np.exp(-t * 22)) for _ in range(2)])


def swell(seconds):
    """A cymbal roll that ends on the next beat."""
    x = times(seconds) / seconds
    return np.stack([noise(seconds, 1800, 13000, 1) * x ** 3.2 for _ in range(2)]) * 1.2


def riser(seconds):
    t = times(seconds)
    x = t / seconds
    f = 90 * 2 ** (x * 3.2)
    tone = np.stack([saw(f * d) for d in (0.996, 1.005)])
    return (shape(tone, band(200, 3500)) * 0.4 + np.stack([noise(seconds, 500, 9000) for _ in range(2)]) * 0.8) * x ** 2.2 * np.clip((seconds - t) / 0.02, 0, 1)


def boom(seconds=4.5, deep=34):
    t = times(seconds)
    sub = np.sin(2 * np.pi * (deep * t + 2.6 * (1 - np.exp(-t * 11)))) * np.exp(-t * 1.3)
    s = [sub + noise(seconds, 28, 520) * np.exp(-t * 2.3) * 1.5 + noise(seconds, 700, 6000) * np.exp(-t * 26) * 0.9 for _ in range(2)]
    return np.tanh(np.stack(s) * 1.25) * 0.9


def braam(note=-12, seconds=3.6):
    """The low brass blast of film trailers."""
    t = times(seconds)
    raw = sum(ensemble(note + k, seconds, 6, 0.006, 0.001) * g for k, g in ((0, 1), (12, 0.8), (19, 0.45), (24, 0.35)))
    dark, lit = shape(raw, low(420, 2)), shape(raw, lambda f: low(2600, 2)(f) * (0.6 + peaks((620, 240, 1), (1500, 420, 0.6))(f)))
    bite = np.exp(-t * 1.6) * np.clip(t / 0.03, 0, 1)
    s = np.tanh((dark + lit * bite * 1.5) * 1.4) * np.clip(t / 0.02, 0, 1) * np.exp(-t * 0.75) * np.clip((seconds - t) / 0.8, 0, 1)
    return s * 0.75 + boom(seconds) * 0.6


# --- Rooms and mastering ---

def hall_response(seconds, bright=1.0, predelay=0.018):
    """Lows ring longer than highs, as in a large stone room."""
    t = times(seconds)
    out = np.zeros((2, len(t)))
    for lo, hi, life in ((60, 350, 1.0), (350, 1600, 0.85), (1600, 5000, 0.55 * bright), (5000, 12000, 0.3 * bright)):
        for c in range(2):
            out[c] += noise(seconds, lo, hi, 3) * np.exp(-t * 6.9 / (seconds * life)) * {60: 0.7, 350: 1, 1600: 0.8, 5000: 0.45}[lo]
    out *= np.clip((t - predelay) / 0.03, 0, 1)
    for _ in range(14):
        at = int(rng.uniform(0.008, 0.085) * RATE)
        out[rng.integers(2), at] += rng.choice((-1, 1)) * rng.uniform(1, 4)
    return out / np.sqrt(np.sum(out ** 2, axis=1, keepdims=True))


HALL = hall_response(3.0)
STREET = hall_response(1.3, 1.2, 0.03)


def in_room(dry, wet, room=HALL, loop=False, tail=None):
    """Adds a room. A loop wraps its own tail round to its start, so it never clicks."""
    n = dry.shape[1]
    size = n if loop else n + int((tail if tail is not None else room.shape[1] / RATE) * RATE)
    m = size if loop else size + room.shape[1]
    ir = np.zeros((2, max(m, room.shape[1])))
    ir[:, :room.shape[1]] = room
    if loop and room.shape[1] > n:
        k = -(-room.shape[1] // n) * n
        ir = np.pad(room, ((0, 0), (0, k - room.shape[1]))).reshape(2, -1, n).sum(axis=1)
    ir = ir[:, :m] if not loop else ir[:, :n]
    padded = np.zeros((2, m))
    padded[:, :n] = dry
    rev = np.fft.irfft(np.fft.rfft(padded) * np.fft.rfft(ir), m)
    return (padded + wet * rev)[:, :size]


class Track:
    """A loop of whole bars. Notes that ring past the end come back in at the start."""

    def __init__(self, bpm, bars):
        self.beat = 60 / bpm
        self.beats = bars * 4
        self.n = int(round(self.beats * self.beat * RATE))
        self.dry = np.zeros((2, self.n))
        self.wet = np.zeros((2, self.n))

    def put(self, sound, beat, gain=1.0, pan=0.0, wet=0.3):
        if sound.ndim == 1:
            sound = np.stack([sound, sound])
        side = np.sqrt([[1 - pan], [1 + pan]])
        s = sound * gain * side
        at = int(round(beat * self.beat * RATE)) % self.n
        while s.shape[1]:
            k = min(s.shape[1], self.n - at)
            self.dry[:, at:at + k] += s[:, :k]
            self.wet[:, at:at + k] += s[:, :k] * wet
            s, at = s[:, k:], 0

    def mix(self):
        room = np.zeros((2, max(self.n, HALL.shape[1])))
        room[:, :HALL.shape[1]] = HALL
        return self.dry + np.fft.irfft(np.fft.rfft(self.wet) * np.fft.rfft(room[:, :self.n]), self.n)


def loudness(s):
    """Roughly LUFS: energy after the ear's own curve, quiet gaps left out."""
    e = np.atleast_2d(shape(np.atleast_2d(s), lambda f: high(60)(f) * (1 + 0.58 * f ** 2 / (f ** 2 + 1500 ** 2))))
    k = int(0.4 * RATE)
    m = e.shape[1] // k
    if m == 0:
        return -0.7 + 10 * np.log10(np.mean(e ** 2) * 2 + 1e-12)
    p = (e[:, :m * k].reshape(e.shape[0], m, k) ** 2).mean(axis=2).sum(axis=0) * (2 / e.shape[0])
    p = p[p > p.max() * 0.03]
    return -0.7 + 10 * np.log10(p.mean() + 1e-12)


LEAD = 0.12
LOOPS = {}


def save_loops():
    """Exact loop lengths, because decoders disagree on the padding of an MP3."""
    for folder, loops in LOOPS.items():
        path = os.path.join(OUT, folder, 'loops.json')
        old = json.load(open(path)) if os.path.exists(path) else {}
        with open(path, 'w') as f:
            json.dump(dict(sorted({**old, **loops}.items())), f, indent=1)
            f.write('\n')


def save(name, sound, kbps, loop=False, folder=''):
    """Writes an MP3. Loops get a little of themselves on both sides, which hides the codec's own gap."""
    s = np.atleast_2d(sound)
    seconds = s.shape[1] / RATE
    if loop:
        k = int(LEAD * RATE)
        s = np.take(s, np.arange(-k, s.shape[1] + k), axis=1, mode='wrap')
    peak = np.max(np.abs(s))
    assert peak <= 1.0, f'{name} clips: {peak:.2f}'
    os.makedirs(os.path.join(OUT, folder), exist_ok=True)
    if loop:
        LOOPS.setdefault(folder, {})[name] = round(seconds, 7)
    tmp = os.path.join(os.environ.get('TMPDIR', '/tmp'), f'kef-{os.getpid()}.wav')
    with wave.open(tmp, 'wb') as f:
        f.setnchannels(s.shape[0])
        f.setsampwidth(2)
        f.setframerate(RATE)
        f.writeframes((s.T * 32767).astype('<i2').tobytes())
    path = os.path.join(OUT, folder, f'{name}.mp3')
    ffmpeg = os.environ.get('FFMPEG') or shutil.which('ffmpeg')
    subprocess.run([ffmpeg, '-y', '-loglevel', 'error', '-i', tmp, '-c:a', 'libmp3lame', '-b:a', f'{kbps}k', '-map_metadata', '-1', path], check=True)
    os.remove(tmp)
    print(f'{folder}/{name:10s} {seconds:6.2f} s  peak {peak:.2f}  loudness {loudness(sound):6.1f}  {os.path.getsize(path) // 1024} KB', flush=True)
