"""Composes the adaptive scores.

    python sound/music.py [race] [flight]

Each score is one loop in four layers of the same length. The game starts all
four together and fades layers in and out with the action. Both are in D hijaz.
"""
import sys

import numpy as np

from studio import (Track, bass, boom, braam, brass, choir, cymbal, darbuka, hz, kick, loudness, nay, oud, riser, save, save_loops, shape,
                    shaker, snare, spiccato, strings, swell, taiko, unit, zokra, in_room, fade, times, noise)

# Semitones above D2.
CHORDS = {'D': (0, 4, 7), 'Eb': (1, 5, 8), 'Gm': (5, 8, 12), 'Cm': (-2, 1, 5)}

TAIKO = [taiko(f, p) for f, p in ((1, 1), (0.9, 1.02), (0.75, 1.32), (0.7, 1.36))]
DARBUKA = {k: [darbuka(k) for _ in range(4)] for k in 'Dtk'}


def pick(kit, i):
    return kit[i % len(kit)]


def melody(track, notes, play, start=0.0, **mix):
    at = start
    for note, beats in notes:
        if note is not None:
            track.put(play(note, beats * track.beat), at, **mix)
        at += beats
    return at


def drums(track, bar, pattern, gain, wet=0.12):
    """`pattern` holds sixteen steps: D, t, k or a dot."""
    for i, c in enumerate(pattern):
        if c != '.':
            track.put(pick(DARBUKA[c], bar * 5 + i), bar * 4 + i / 4 + 0.012 * (i % 2), gain * (1 if i % 4 == 0 else 0.82), wet=wet)


def master(name, tracks, levels):
    """Sets each layer to its own loudness, then saves all four at the same length."""
    whole = 0
    for (k, t), level in zip(tracks.items(), levels):
        # Less weight below the drums, more air on top, so small speakers carry it too.
        m = shape(t.mix(), lambda f: (0.6 + 0.4 / (1 + (70 / np.maximum(f, 1)) ** 4)) * (1 + 0.7 / (1 + (2200 / np.maximum(f, 1)) ** 2)))
        m = np.tanh(m * 10 ** ((level - loudness(m)) / 20) * 1.05) / 1.05
        whole = whole + m
        save(k, m, 80, loop=True, folder=name)
    print(f'{name}: all layers {loudness(whole):.1f}, crest {np.max(np.abs(whole)) / np.sqrt(np.mean(whole ** 2)):.1f}, {tracks["air"].n} samples')


# --- Grand Prix du Kef: 132 bpm, 32 bars ---

RACE_CHORDS = ['D', 'D', 'Eb', 'Cm', 'Gm', 'Eb', 'Cm', 'D', 'Gm', 'Gm', 'Eb', 'D', 'Cm', 'Cm', 'Eb', 'D']
RACE_THEME = [
    (12, 3), (13, 1), (12, 2), (7, 2), (12, 1.5), (13, 0.5), (16, 2), (13, 1), (12, 1), (10, 2),
    (13, 3), (12, 1), (10, 2), (8, 2), (10, 3), (8, 1), (7, 1), (8, 1), (10, 2),
    (12, 2), (17, 3), (16, 1), (17, 2), (20, 2), (19, 2), (17, 2), (13, 2),
    (17, 2), (13, 2), (12, 1), (13, 1), (10, 2), (12, 6), (None, 2),
    (17, 3), (19, 1), (20, 4), (19, 1), (17, 1), (16, 1), (17, 1), (19, 4),
    (20, 3), (19, 1), (17, 2), (13, 2), (16, 4), (12, 4),
    (13, 3), (12, 1), (10, 4), (10, 1), (12, 1), (13, 2), (17, 4),
    (19, 2), (20, 2), (19, 1), (17, 1), (13, 2), (12, 7), (None, 1)]


def race():
    air, pulse, drive, climax = (Track(132, 32) for _ in range(4))
    for i, name in enumerate(RACE_CHORDS):
        at, (root, third, fifth) = i * 8, CHORDS[name]
        long = 8 * air.beat
        # Air: held strings, a soft choir and a plucked figure.
        for n in (root, fifth, root + 12, third + 12):
            air.put(strings(n, long, 0.7, 2200), at, 0.2, wet=0.5)
        air.put(choir(root + 12, long, 0.9, 'oh'), at, 0.12, wet=0.6)
        air.put(choir(fifth + 12, long, 0.9, 'oh'), at, 0.09, wet=0.6)
        for k, n in enumerate((root, fifth, root + 12, third + 12, fifth + 12, third + 12, root + 12, fifth)):
            air.put(oud(n + 12, 1.8), at + k, 0.24 if k % 4 == 0 else 0.16, pan=0.25 * (-1) ** k, wet=0.35)
        # Pulse: the engine room. Bass in eighths with pushes, kick, shaker, light hand drums.
        for k in range(16):
            n = root - 12 if root >= 0 else root
            lift = 12 if k in (3, 11, 14) else 0
            pulse.put(bass(n + lift, pulse.beat * 0.42), at + k / 2, 0.5 if k % 2 == 0 else 0.36, wet=0.03)
        for b in range(2):
            bar = i * 2 + b
            for q in range(4):
                pulse.put(KICK, bar * 4 + q, 0.62, wet=0.04)
            for s in range(16):
                pulse.put(SHAKER[s % 4 == 2], bar * 4 + s / 4, 0.3 if s % 4 == 2 else 0.16, wet=0.08)
            drums(pulse, bar, 'D..t..k.D.t...k.' if b == 0 else 'D..t..k.D.t.tktk', 0.3)
        # Drive: bowed sixteenths, big drums, a street-band riff.
        cell = (0, 0, 12, 0, 0, 7, 0, 12, 0, 0, 13 if name == 'D' else 12, 0, 7, 0, 5 if name in ('D', 'Cm') else 7, 7)
        for k in range(32):
            n = root + cell[k % 16]
            hard = k % 16 in (0, 3, 6, 10, 13)
            drive.put(spiccato(n + 12, 1.0 if hard else 0.5), at + k / 4, 0.52 if hard else 0.3, pan=-0.25, wet=0.2)
            if hard:
                drive.put(spiccato(n, 1.0), at + k / 4, 0.5, pan=0.3, wet=0.2)
        for b in range(2):
            bar = i * 2 + b
            for j, (s, g, d) in enumerate(((0, 0.8, 0), (1.5, 0.5, 2), (2.5, 0.62, 1), (3.5, 0.42, 3))):
                drive.put(TAIKO[d], bar * 4 + s, g * 0.62, wet=0.2)
            for s in (1, 3):
                drive.put(pick(SNARE, bar), bar * 4 + s, 0.34, wet=0.22)
            drums(drive, bar, 'D.tkD.tkDktkt.tk' if bar % 4 != 3 else 'D.tkDtkttktktktk', 0.4)
        # Climax: brass chords on the off-beats and a full choir.
        for s, g in ((0, 0.42), (1.5, 0.34), (3, 0.36), (4, 0.4), (5.5, 0.34), (6.5, 0.36)):
            for n in (root, root + 12, third + 12, fifth + 12):
                climax.put(brass(n, 0.22, 0.9), at + s, g * 0.42, wet=0.3)
        for n in (root + 12, fifth + 12, root + 24):
            climax.put(choir(n, long, 0.15), at, 0.17, wet=0.45)
    for phrase, notes in ((0, ((12, 0.5), (13, 0.5), (16, 0.5), (13, 0.5), (12, 0.5), (10, 0.5), (12, 1))), (12, ((19, 0.5), (17, 0.5), (16, 0.5), (13, 0.5), (12, 2)))):
        for rep in (0, 4):
            melody(drive, notes, zokra, (phrase + rep * (phrase == 0)) + 0, gain=0.2, pan=0.15, wet=0.4)
    for start in (56, 88, 120):
        melody(drive, ((24, 0.5), (22, 0.5), (20, 0.5), (19, 0.5), (17, 0.5), (16, 0.5), (13, 0.5), (12, 1)), zokra, start, gain=0.22, pan=0.15, wet=0.4)
    melody(climax, RACE_THEME, lambda n, s: brass(n + 12, s * 0.94, 1.0), gain=0.4, wet=0.35)
    melody(climax, RACE_THEME, lambda n, s: strings(n + 24, s * 0.95, 0.06, 6500), gain=0.34, wet=0.4)
    for bar in range(0, 32, 8):
        climax.put(CYMBAL, bar * 4, 0.4, wet=0.3)
        climax.put(swell(4 * climax.beat), bar * 4 - 4, 0.24, wet=0.3)
        climax.put(TAIKO[0], bar * 4, 0.8, wet=0.4)
    for bar in range(32):
        for k in range(8):
            climax.put(TAIKO[2 + k % 2], bar * 4 + k / 2 + 0.25 * (bar % 2), 0.2, wet=0.2)
    master('race', {'air': air, 'pulse': pulse, 'drive': drive, 'climax': climax}, (-23, -20.5, -19, -20))


# --- Le Kef Flight: 96 bpm, 24 bars ---

FLIGHT_CHORDS = ['D', 'Gm', 'Eb', 'D', 'Gm', 'Cm', 'Eb', 'D', 'Gm', 'Eb', 'Cm', 'D']
FLIGHT_THEME = [
    (7, 2), (12, 4), (13, 1), (12, 1), (12, 1), (10, 1), (8, 2), (7, 4), (8, 3), (10, 1), (13, 4), (12, 6), (None, 2),
    (17, 4), (16, 1), (17, 1), (19, 2), (17, 2), (13, 2), (10, 4), (13, 2), (17, 2), (20, 3), (19, 1), (19, 2), (16, 2), (12, 4),
    (20, 4), (19, 2), (17, 2), (20, 2), (19, 1), (17, 1), (13, 4), (17, 3), (13, 1), (12, 2), (10, 2), (12, 7), (None, 1)]


def flight():
    air, pulse, battle, climax = (Track(96, 24) for _ in range(4))
    for i, name in enumerate(FLIGHT_CHORDS):
        at, (root, third, fifth) = i * 8, CHORDS[name]
        long = 8 * air.beat
        # Air: wide strings, choir and a harp-like oud under the flute.
        for n in (root - 12, root, fifth, root + 12, third + 12, fifth + 12):
            air.put(strings(n, long, 1.1, 2600), at, 0.2 if n >= 0 else 0.26, wet=0.6)
        for n in (root + 12, third + 12, fifth + 12):
            air.put(choir(n, long, 1.3, 'oh'), at, 0.11, wet=0.7)
        for k, n in enumerate((root, fifth, root + 12, third + 12, fifth + 12, root + 24, fifth + 12, third + 12) * 2):
            air.put(oud(n + 12, 2.0, 0.8), at + k / 2, 0.17 if k % 8 == 0 else 0.1, pan=0.35 * (-1) ** k, wet=0.5)
        # Pulse: low strings that breathe in eighths, one deep drum a bar.
        for k in range(16):
            pulse.put(spiccato(root + (0, 0, 7, 0, 0, 12, 7, 0)[k % 8], 0.7), at + k / 2, 0.56 if k % 4 == 0 else 0.36, pan=0.2, wet=0.3)
            pulse.put(bass(root - 12 if root >= 0 else root, pulse.beat * 0.44, 1.4), at + k / 2, 0.34 if k % 2 == 0 else 0.22, wet=0.05)
        for b in range(2):
            pulse.put(TAIKO[0], at + b * 4, 0.5, wet=0.4)
            pulse.put(TAIKO[1], at + b * 4 + 2.75, 0.28, wet=0.4)
            drums(pulse, i * 2 + b, 'D.....t...D...t.', 0.22, wet=0.3)
        # Battle: galloping strings over a drum line.
        for k in range(32):
            hard = k % 8 in (0, 3, 6)
            n = root + 12 + (0, 0, 7, 0, 0, 1 if name == 'D' else 7, 12, 7)[k % 8]
            battle.put(spiccato(n, 1.0 if hard else 0.55), at + k / 4, 0.55 if hard else 0.32, pan=-0.3, wet=0.25)
            if hard:
                battle.put(spiccato(n + 12, 1.0), at + k / 4, 0.32, pan=0.1, wet=0.25)
                battle.put(spiccato(n - 12, 1.0), at + k / 4, 0.5, pan=0.3, wet=0.25)
        for b in range(2):
            bar = i * 2 + b
            for s, g, d in ((0, 1, 0), (0.75, 0.55, 2), (1.5, 0.75, 1), (2, 0.5, 3), (2.75, 0.6, 2), (3, 0.8, 0), (3.5, 0.5, 3), (3.75, 0.55, 2)):
                battle.put(TAIKO[d], bar * 4 + s, g * 0.62, wet=0.25)
            for s in range(16):
                battle.put(pick(SNARE, s), bar * 4 + s / 4, (0.2 if s % 4 == 0 else 0.09) + (0.012 * s if bar % 4 == 3 else 0), wet=0.2)
            drums(battle, bar, 'D.tkt.tkD.tktktk', 0.36)
        # Climax: choir and low brass hold the chord.
        for n in (root, fifth, root + 12, third + 12):
            climax.put(brass(n, long * 0.92, 0.55, 4), at, 0.17, wet=0.45)
        for n in (root + 12, fifth + 12, root + 24, third + 24):
            climax.put(choir(n, long, 0.25), at, 0.17, wet=0.5)
        climax.put(boom(4, 36.7 * 2 ** ((root if root < 6 else root - 12) / 12)), at, 0.4, wet=0.2)
    melody(air, FLIGHT_THEME, lambda n, s: nay(n + 24, s * 0.96), gain=0.3, wet=0.65)
    melody(climax, FLIGHT_THEME, lambda n, s: brass(n + 12, s * 0.96, 0.95, 6), gain=0.5, wet=0.45)
    melody(climax, FLIGHT_THEME, lambda n, s: strings(n + 24, s * 0.97, 0.12, 6000), gain=0.4, wet=0.5)
    for bar in range(0, 24, 8):
        climax.put(CYMBAL, bar * 4, 0.42, wet=0.4)
        climax.put(swell(4 * climax.beat), bar * 4 - 4, 0.26, wet=0.4)
    master('flight', {'air': air, 'pulse': pulse, 'battle': battle, 'climax': climax}, (-21.5, -21, -18.5, -20))


# --- Short cues that play over the score ---

def cue(folder, name, seconds, parts, level=-13):
    """`parts` holds (sound, seconds, gain)."""
    out = np.zeros((2, int(seconds * 48000)))
    for sound, at, gain in parts:
        i = int(at * 48000)
        s = np.atleast_2d(sound)
        k = min(s.shape[1], out.shape[1] - i)
        out[:, i:i + k] += s[:, :k] * gain
    s = in_room(fade(out, 0.001, 0.05), 0.4, tail=1.6)
    s = s * 10 ** ((level - loudness(s)) / 20)
    s = fade(np.tanh(s * 1.1) / 1.1, 0.001, 0.4)
    save(name, s, 96, folder=folder)


def chord(notes, seconds, force=1.0):
    return sum(brass(n, seconds, force) for n in notes) / np.sqrt(len(notes))


def cues():
    fan = [(chord((0, 12, 16, 19), 0.18), 0, 0.8), (chord((0, 12, 16, 19), 0.18), 0.227, 0.7), (chord((5, 17, 20, 24), 0.4), 0.454, 0.9),
           (chord((1, 13, 17, 20), 0.4), 0.909, 0.9), (chord((0, 12, 16, 19, 24), 2.2), 1.364, 1.2), (TAIKO[0], 0, 0.8), (TAIKO[1], 0.454, 0.8), (TAIKO[0], 0.909, 0.8),
           (boom(3), 1.364, 0.8), (CYMBAL, 1.364, 0.7), (choir(24, 2.2, 0.1), 1.364, 0.5), (choir(19, 2.2, 0.1), 1.364, 0.4)]
    sad = [(chord((5, 12, 17, 20), 0.9, 0.6), 0, 0.8), (chord((1, 13, 17, 20), 0.9, 0.6), 0.95, 0.8), (chord((0, 7, 12), 2.2, 0.5), 1.9, 0.9), (boom(3), 1.9, 0.6), (strings(12, 2.4), 1.7, 0.6), (nay(24, 2.0), 1.9, 0.35)]
    rise = [(chord((7, 12, 16), 0.12), 0, 0.7), (chord((12, 16, 19), 0.5), 0.17, 0.9), (TAIKO[2], 0.17, 0.6)]
    t = times(1.2)
    for folder in ('race', 'flight'):
        cue(folder, 'win', 3.8, fan)
    cue('race', 'finish', 3.0, [(chord((5, 12, 17, 20), 0.4), 0, 0.8), (chord((0, 12, 16, 19), 1.8), 0.454, 1), (TAIKO[0], 0, 0.7), (TAIKO[0], 0.454, 0.8), (CYMBAL, 0.454, 0.5)])
    cue('flight', 'lose', 4.4, sad)
    # Start lights: a drum the size of a room, with a metal strike on top.
    ping = sum(np.sin(2 * np.pi * f * t) * np.exp(-t * d) for f, d in ((587.3, 5), (1174.6, 7), (1763, 11), (2920, 18))) * 0.16
    cue('race', 'light', 1.3, [(TAIKO[0], 0, 1), (ping, 0, 1), (boom(1.3), 0, 0.5)], -15)
    cue('race', 'go', 3.2, [(boom(3.2), 0, 1.1), (chord((0, 12, 16, 19, 24), 1.3), 0, 1.1), (CYMBAL, 0, 0.8), (TAIKO[0], 0, 1), (np.stack([noise(0.9, 300, 9000)] * 2) * np.exp(-times(0.9) * 4), 0, 0.8)], -12)
    cue('race', 'gain', 0.9, rise, -17)
    cue('race', 'lost', 0.9, [(chord((0, 7, 12), 0.14, 0.5), 0, 0.7), (chord((-2, 5, 10), 0.5, 0.4), 0.17, 0.8), (TAIKO[1], 0.17, 0.5)], -19)
    cue('race', 'record', 1.6, [(oud(n + 24, 1.4), i * 0.09, 0.9) for i, n in enumerate((0, 4, 7, 12, 16))] + [(choir(24, 1.0, 0.1), 0.36, 0.5), (CYMBAL, 0.36, 0.25)], -17)
    cue('race', 'final', 3.4, [(riser(1.0), 0, 0.5), (braam(-12, 2.4), 1.0, 1)], -13)
    cue('flight', 'start', 4.2, [(riser(1.25), 0, 0.5), (braam(-12, 2.9), 1.25, 1), (choir(12, 2.4, 0.1), 1.25, 0.6)], -13)
    cue('flight', 'wave', 3.4, [(braam(-12, 1.0), 0, 0.9), (braam(-11, 2.3), 1.25, 1)], -13)
    cue('flight', 'clear', 2.4, [(chord((5, 12, 17, 20), 0.5, 0.8), 0, 0.8), (chord((0, 12, 16, 19), 1.5, 0.9), 0.625, 1), (TAIKO[0], 0.625, 0.8), (CYMBAL, 0.625, 0.45), (choir(24, 1.4, 0.1), 0.625, 0.4)], -15)
    cue('flight', 'down', 2.6, [(braam(-14, 2.6), 0, 1)], -15)


KICK, CYMBAL = kick(), cymbal()
SHAKER = [shaker(0.7), shaker(1)]
SNARE = [snare(f) for f in (1, 0.9, 0.95, 0.85)]

if __name__ == '__main__':
    todo = sys.argv[1:] or ['race', 'flight', 'cues']
    for part in todo:
        {'race': race, 'flight': flight, 'cues': cues}[part]()
    save_loops()
