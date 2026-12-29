"""Engines, tyres, weapons, explosions and crowds.

    python sound/effects.py [race] [flight]
"""
import sys

import numpy as np

from studio import (RATE, STREET, HALL, band, boom, fade, hz, in_room, high, loudness, low, noise, peaks, rng, save, saw, save_loops, shape, spread, times, unit)


def finish(folder, name, sound, level, kbps=96, loop=False, drive=1.1):
    s = np.atleast_2d(sound)
    s = s * 10 ** ((level - loudness(s)) / 20)
    s = np.tanh(s * drive) / drive
    save(name, s, kbps, loop=loop, folder=folder)


def round_noise(n, response, stereo=False):
    """Noise that repeats without a seam, because the filter runs round the whole loop."""
    s = shape(rng.standard_normal((2, n) if stereo else n), response)
    return s / np.sqrt(np.mean(s ** 2)) * 0.3


def slow(n, lo, hi):
    """A random curve from 0 to 1 that loops."""
    s = shape(rng.standard_normal(n), lambda f: ((f >= lo) & (f <= hi)).astype(float))
    return (s - s.min()) / (s.max() - s.min())


# --- Race car ---

def engine(rpm, load, seconds=1.6):
    """A V6 held at one speed: each firing rings the exhaust, on top of gear whine and combustion hiss."""
    cycles = int(round(seconds * rpm / 120))
    n = int(round(cycles * RATE * 120 / rpm))
    pulses = np.zeros(n)
    strength = np.array([1, 0.78, 0.94, 0.82, 1.02, 0.74])
    offset = np.array([0, 0.014, -0.008, 0.01, -0.012, 0.005])
    for c in range(cycles):
        for k in range(6):
            at = (c + (k + offset[k]) / 6) / cycles * n + rng.normal(0, 1.2 if load else 4)
            i, f = int(np.floor(at)), at % 1
            g = strength[k] * rng.normal(1, 0.05 if load else 0.22)
            pulses[i % n] += g * (1 - f)
            pulses[(i + 1) % n] += g * f
    exhaust = peaks((95, 40, 0.8), (165, 60, 1.2), (330, 90, 1.0), (640, 140, 0.95), (1180, 260, 0.75), (2300, 520, 0.5), (3900, 900, 0.26 if load else 0.12))
    tone = unit(shape(pulses, lambda f: exhaust(f) * high(70)(f) * low(9000)(f)))
    # Pressure waves that meet in the collector give the high, singing edge.
    t = np.arange(n) / n
    fire = 3 * cycles * 2
    sing = sum(np.sin(2 * np.pi * fire * k * t + p) * w for k, p, w in ((0.5, 2, 0.9), (1, 0, 1), (1.5, 1, 0.45), (2, 2, 0.75), (3, 1, 0.42), (4, 0, 0.24)))
    # No two firings are alike, or the engine turns into an organ.
    sing = sing * (0.45 + 0.9 * slow(n, 6, 70))
    env = np.abs(shape(pulses, low(rpm / 14)))
    hiss = round_noise(n, band(900, 8000)) * unit(env)
    s = tone + unit(sing) * (0.55 if load else 0.25) * (0.45 + 0.55 * rpm / 11000) + hiss * (0.55 if load else 0.8)
    s = np.tanh(unit(s) * (3.4 if load else 1.9))
    return shape(s, lambda f: high(55)(f) * low(11000 if load else 5200, 1)(f))


def metal(seconds, partials, decay):
    t = times(seconds)
    return sum(np.sin(2 * np.pi * f * rng.uniform(0.98, 1.02) * t + rng.random() * 6) * np.exp(-t * decay * rng.uniform(0.7, 1.6)) for f in partials) / np.sqrt(len(partials))


def crowd(n, voices=70):
    """Many throats, each with its own pitch and vowel, over a wash of far noise."""
    out = round_noise(n, lambda f: peaks((520, 260, 1), (1150, 420, 0.8), (2600, 900, 0.3))(f) * high(220)(f), stereo=True) * 0.8
    for _ in range(voices):
        length = int(rng.uniform(0.7, 2.2) * RATE)
        x = np.arange(length) / length
        f = rng.choice((170, 210, 260, 340, 420)) * rng.uniform(0.85, 1.2) * (1 + 0.16 * np.sin(np.pi * x) + 0.02 * np.sin(2 * np.pi * 5 * x * length / RATE))
        v = shape(saw(f), peaks((rng.uniform(550, 850), 120, 1), (rng.uniform(1100, 1500), 180, 0.7), (2700, 300, 0.25)))
        v = unit(v) * np.sin(np.pi * x) ** 0.7 * rng.uniform(0.05, 0.2)
        at, p = rng.integers(n), rng.uniform(-0.9, 0.9)
        idx = (at + np.arange(length)) % n
        out[0, idx] += v * np.sqrt(0.5 * (1 - p))
        out[1, idx] += v * np.sqrt(0.5 * (1 + p))
    return in_room(out, 0.4, STREET, loop=True)


def race():
    # Eight held engine notes. The game blends between neighbours, so no loop is stretched far.
    for i, rpm in enumerate((4200, 6400, 8800, 11600)):
        finish('race', f'on{i}', engine(rpm, 1), -15, 80, loop=True)
        finish('race', f'off{i}', engine(rpm, 0), -18, 64, loop=True)
    n = 3 * RATE
    whine = sum(np.sin(2 * np.pi * np.round(f * 3) / 3 * np.arange(n) / RATE) * w for f, w in ((1800, 1), (1806.4, 0.6), (3600, 0.35), (5410, 0.12)))
    finish('race', 'turbo', unit(whine) * 0.8 + round_noise(n, band(3500, 9000)) * 0.5, -22, 64, loop=True)
    # Tyres: rubber sticks and slips a few hundred times a second, never evenly.
    wob = 1 + 0.03 * (slow(n, 2, 9) - 0.5) + 0.014 * (slow(n, 20, 60) - 0.5)
    ph = np.cumsum(wob) / np.sum(wob)
    cry = sum(np.sin(2 * np.pi * np.round(f * 3) * ph) * w for f, w in ((640, 0.6), (912, 1), (1288, 0.7), (1830, 0.4), (2730, 0.2)))
    finish('race', 'skid', np.tanh(cry * (0.35 + slow(n, 8, 40))) * 0.55 + round_noise(n, band(700, 4200)) * 1.5, -17, 80, loop=True)
    finish('race', 'road', round_noise(n, lambda f: band(45, 420, 1)(f) + 0.12 * band(900, 5000)(f), stereo=True) * (0.7 + 0.5 * slow(n, 3, 20)), -18, 64, loop=True)
    finish('race', 'wind', round_noise(n, lambda f: band(160, 1100, 1)(f) + 0.2 * band(2000, 7000)(f), stereo=True) * (0.6 + 0.7 * slow(n, 0.6, 6)), -18, 64, loop=True)
    # Kerb blocks at 20 a second. The game speeds this up with the car.
    kerb = np.zeros(RATE)
    for k in range(20):
        t = times(0.05)
        hit = (np.sin(2 * np.pi * (74 * t + 0.8 * (1 - np.exp(-t * 90)))) * np.exp(-t * 55) + noise(0.05, 300, 3000) * np.exp(-t * 130)) * rng.uniform(0.75, 1)
        kerb[(int(k * RATE / 20) + np.arange(len(t))) % RATE] += hit
    finish('race', 'kerb', kerb, -15, 80, loop=True)
    finish('race', 'crowd', crowd(6 * RATE), -18, 96, loop=True)

    t = times(0.4)
    crack = lambda: shape(rng.standard_normal(len(t)), lambda f: peaks((180, 90, 1), (520, 200, 0.9), (1700, 700, 0.8))(f) + 0.25 * band(2000, 9000)(f)) * np.exp(-t * 42)
    up = unit(crack()) * 0.9 + unit(np.sin(2 * np.pi * (95 * t + 1.2 * (1 - np.exp(-t * 60)))) * np.exp(-t * 26)) * 0.8
    finish('race', 'up', in_room(np.stack([up, up]), 0.2, STREET, tail=0.5), -15)
    for v in range(2):
        s = np.zeros((2, int(0.6 * RATE)))
        for k, at in enumerate(sorted(rng.uniform(0, 0.24, 5 + v))):
            i = int(at * RATE)
            c = unit(crack()) * rng.uniform(0.4, 1)
            m = min(len(c), s.shape[1] - i)
            s[k % 2, i:i + m] += c[:m]
            s[1 - k % 2, i:i + m] += c[:m] * 0.6
        finish('race', f'pop{v}', in_room(s, 0.25, STREET, tail=0.6), -16)
    t = times(0.55)
    valve = noise(0.55, 1500, 9000) * np.exp(-t * 7) * (1 + 0.7 * np.sign(np.sin(2 * np.pi * (34 * t - 16 * t * t)))) * np.clip(t / 0.01, 0, 1)
    finish('race', 'valve', valve, -22, 64)
    for v in range(3):
        t = times(1.3)
        body = np.sin(2 * np.pi * (58 * t + 2.2 * (1 - np.exp(-t * 30)))) * np.exp(-t * 9) * 1.1
        shell = np.stack([noise(1.3, 180, 3200) * np.exp(-t * 17) * 2 + metal(1.3, rng.uniform(420, 5200, 14), 13) * 0.5 for _ in range(2)])
        bits = np.zeros((2, len(t)))
        for _ in range(16):
            k = int(rng.exponential(0.22) * RATE) + 2400
            c = metal(0.12, rng.uniform(1800, 8000, 4), 60) * rng.uniform(0.05, 0.3)
            if k + len(c) < len(t):
                bits[rng.integers(2), k:k + len(c)] += c
        finish('race', f'crash{v}', in_room(np.tanh((body + shell) * 1.5) + bits, 0.3, STREET, tail=0.7), -13)
    n = 2 * RATE
    finish('race', 'scrape', round_noise(n, lambda f: band(900, 7000)(f) + peaks((1450, 60, 3), (2380, 80, 3), (3720, 90, 2))(f)) * (0.35 + slow(n, 12, 70)), -18, 64, loop=True)
    t = times(1.1)
    pan = np.clip((t - 0.45) / 0.3, -1, 1)
    air = noise(1.1, 140, 2600, 1) * np.exp(-((t - 0.45) / 0.15) ** 2) * 2
    finish('race', 'whoosh', np.stack([air * np.sqrt(0.5 * (1 - 0.7 * pan)), air * np.sqrt(0.5 * (1 + 0.7 * pan))]), -17)
    n = 5 * RATE
    cheer = crowd(n, 160) * np.interp(np.arange(n) / RATE, [0, 0.25, 1.2, 3.2, 5], [0, 0.8, 1, 0.55, 0])
    finish('race', 'cheer', cheer, -15)


# --- Jet and weapons ---

def blast(size, distance):
    """An explosion in parts: crack, fireball, sub, then debris and the valley's echo."""
    seconds = 3.2
    t = times(seconds)
    ch = []
    for _ in range(2):
        ball = noise(seconds, 40, 900, 1) * np.exp(-t * (2.4 / size)) * 2.4 + noise(seconds, 25, 160) * np.exp(-t * 1.5) * 2.2
        crackle = noise(seconds, 700, 7000) * np.exp(-t * 6) * (0.4 + 2.2 * np.clip(np.abs(noise(seconds, 3, 38)) * 3 - 0.3, 0, 2))
        ch.append(ball + crackle)
    s = np.stack(ch)
    s += np.sin(2 * np.pi * (31 * t + 4.2 * (1 - np.exp(-t * 13)))) * np.exp(-t * 1.9) * 1.5
    s[:, :] += noise(seconds, 900, 14000) * np.exp(-t * 48) * 3.4
    s = np.tanh(s * 1.5)
    if distance:
        s = shape(s, low(520, 1))
    return in_room(fade(s, 0.0008, 0.5), 0.35 if not distance else 0.8, tail=1.8)


def flight():
    n = 4 * RATE
    rumble = 0.75 + 0.5 * slow(n, 2, 14)
    finish('flight', 'jet', round_noise(n, lambda f: 0.8 * band(45, 260, 1)(f) + 0.5 * band(300, 1700, 1)(f) + 0.16 * band(2500, 9000)(f), stereo=True) * rumble, -16, 96, loop=True)
    # Afterburner: pressure spikes ride on deep noise, which the ear hears as crackle.
    deep = round_noise(n, lambda f: 0.95 * band(34, 170, 1)(f) + 0.6 * band(250, 2400, 1)(f), stereo=True)
    spikes = np.clip(np.abs(round_noise(n, band(24, 150), stereo=True)) * 3.2 - 0.9, 0, 3) * round_noise(n, band(500, 7000), stereo=True) * 2.4
    finish('flight', 'burner', np.tanh((deep * (0.8 + 0.4 * slow(n, 4, 22)) + spikes) * 1.7), -14, 96, loop=True)
    tn = np.arange(n) / RATE
    spin = sum(np.sin(2 * np.pi * np.round(f * 4) / 4 * tn + p) * w for f, w, p in ((1240, 1, 0), (1251.5, 0.8, 1), (1868, 0.5, 2), (2480, 0.4, 0), (3731, 0.22, 1), (5210, 0.1, 3)))
    finish('flight', 'turbine', unit(spin) + round_noise(n, band(1500, 6000)) * 0.35, -22, 64, loop=True)
    finish('flight', 'wind', round_noise(n, lambda f: band(220, 1400, 1)(f) + 0.35 * band(2500, 9000)(f), stereo=True) * (0.45 + slow(n, 0.5, 5)), -18, 64, loop=True)
    for v in range(4):
        t = times(0.5)
        k = rng.uniform(0.95, 1.06)
        s = np.sin(2 * np.pi * (72 * k * t + 2.3 * (1 - np.exp(-t * 70)))) * np.exp(-t * 34) * 0.75
        s = np.stack([s + noise(0.5, 420, 5200) * np.exp(-t * 34) * 3 + noise(0.5, 2500, 13000) * np.exp(-t * 130) * 2 + metal(0.5, (940 * k, 2210 * k, 3470), 60) * 0.35 for _ in range(2)])
        finish('flight', f'gun{v}', in_room(np.tanh(s * 1.7), 0.22, tail=0.5), -14, 80)
    t = times(2.6)
    x = np.clip(t / 2.6, 0, 1)
    burn = np.stack([noise(2.6, 120, 2400, 1) * (np.exp(-t * 1.5) * 1.5) + noise(2.6, 1500, 11000, 1) * np.exp(-t * 3) for _ in range(2)]) * (0.8 + 0.5 * np.abs(noise(2.6, 15, 90)) * 3)
    kick = np.sin(2 * np.pi * (44 * t + 2.4 * (1 - np.exp(-t * 22)))) * np.exp(-t * 6) * 1.6 + noise(2.6, 800, 9000) * np.exp(-t * 40) * 2
    hiss = np.sin(2 * np.pi * np.cumsum(1500 * np.exp(-x * 1.9) + 260) / RATE) * np.exp(-t * 3.4) * 0.12
    finish('flight', 'missile', in_room(np.tanh((burn + kick + hiss) * 1.3) * np.clip((2.6 - t) / 0.6, 0, 1), 0.35, tail=1.2), -13)
    s = np.zeros((2, int(1.5 * RATE)))
    for k in range(5):
        t = times(0.6)
        i = int(k * 0.075 * RATE)
        puff = np.sin(2 * np.pi * (120 * t + 1.6 * (1 - np.exp(-t * 60)))) * np.exp(-t * 28) + noise(0.6, 900, 9000) * (np.exp(-t * 60) * 2 + np.exp(-t * 7) * 0.5)
        s[k % 2, i:i + len(t)] += puff
        s[1 - k % 2, i:i + len(t)] += puff * 0.5
    finish('flight', 'flares', in_room(np.tanh(s), 0.3, tail=0.8), -16)
    for v, size in enumerate((1, 1.25, 1.1)):
        finish('flight', f'blast{v}', blast(size, 0), -11)
    finish('flight', 'far', blast(1.2, 1), -15, 64)
    for v in range(2):
        t = times(0.7)
        s = np.sin(2 * np.pi * (62 * t + 2.6 * (1 - np.exp(-t * 50)))) * np.exp(-t * 15) * 1.6
        s = np.stack([s + metal(0.7, rng.uniform(260, 3400, 16), 16) * 0.8 + noise(0.7, 500, 8000) * np.exp(-t * 55) * 2 for _ in range(2)])
        finish('flight', f'hit{v}', in_room(np.tanh(s * 1.4), 0.2, tail=0.5), -13)
    # Afterburner light-up, and a raider tearing past.
    t = times(2.0)
    s = np.stack([noise(2.0, 60, 1400, 1) * np.clip(t / 0.05, 0, 1) * np.exp(-t * 2.4) * 2 for _ in range(2)]) + np.sin(2 * np.pi * (36 * t + 2.2 * (1 - np.exp(-t * 12)))) * np.exp(-t * 3) * 1.2
    finish('flight', 'ignite', in_room(np.tanh(s * 1.4), 0.3, tail=1), -14)
    t = times(2.2)
    pan = np.clip((t - 0.85) / 0.5, -1, 1)
    near = np.exp(-np.abs(t - 0.85) / np.where(t < 0.85, 0.16, 0.42))
    roar = noise(2.2, 70, 1300, 1) * 1.6 + noise(2.2, 1200, 6000, 1) * np.where(t < 0.85, 1, 0.35) + np.sin(2 * np.pi * np.cumsum(np.where(t < 0.85, 760, 760 * np.exp(-(t - 0.85) * 1.2))) / RATE) * 0.12
    s = np.tanh(roar * near * 1.7)
    finish('flight', 'pass', in_room(np.stack([s * np.sqrt(0.5 * (1 - 0.8 * pan)), s * np.sqrt(0.5 * (1 + 0.8 * pan))]), 0.3, tail=1), -14)

    # Cockpit warnings: soft-edged tones that cut through without hurting.
    def tone(f, seconds, edge=0.012):
        t = times(seconds)
        return fade(np.sin(2 * np.pi * f * t) + 0.3 * np.sin(4 * np.pi * f * t) + 0.12 * np.sin(6 * np.pi * f * t), 0.003, edge)
    finish('flight', 'seek', tone(hz(36), 0.07), -21, 64)
    finish('flight', 'locked', np.concatenate([tone(hz(43), 0.08), tone(hz(48), 0.1)]), -19, 64)
    finish('flight', 'alarm', np.concatenate([tone(hz(41), 0.09), tone(hz(37), 0.09)]), -17, 64)


if __name__ == '__main__':
    for part in sys.argv[1:] or ['race', 'flight']:
        {'race': race, 'flight': flight}[part]()
    save_loops()
