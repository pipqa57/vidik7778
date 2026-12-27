# -*- coding: utf-8 -*-
"""Синтез музыки и звуковых эффектов, сборка финального микса."""
import numpy as np, json, math, subprocess, io, wave

SR = 48000
TL = json.load(open('build/timeline.json'))
TOTAL = TL['total'] + 0.4
N = int(TOTAL * SR)
rng = np.random.default_rng(7)

def semis(n): return 440.0 * 2 ** ((n - 9) / 12.0)   # midi-нота → Гц
def midi(name):
    names = {'C':0,'C#':1,'Db':1,'D':2,'D#':3,'Eb':3,'E':4,'F':5,'F#':6,'Gb':6,'G':7,
             'G#':8,'Ab':8,'A':9,'A#':10,'Bb':10,'B':11}
    if len(name) == 3: p, o = name[:2], int(name[2])
    else: p, o = name[0], int(name[1])
    return 12 * (o + 1) + names[p]

def env(n, a=0.005, d=0.1, s=0.0, r=0.1, sus=0.6):
    t = np.arange(n) / SR
    e = np.exp(-t / max(d, 1e-4)) * s if s > 0 else np.exp(-t / max(d, 1e-4))
    e = np.minimum(e, 1.0)
    ai = int(a * SR)
    if ai > 0: e[:ai] *= np.linspace(0, 1, ai)
    return e

def lp(x, cut):
    """однополюсный ФНЧ, cut в Гц (переменный — массив или скаляр)"""
    a = np.exp(-2 * np.pi * np.clip(cut, 20, SR / 2 - 100) / SR)
    y = np.empty_like(x); acc = 0.0
    av = np.broadcast_to(a, x.shape)
    for i in range(len(x)):
        acc = av[i] * acc + (1 - av[i]) * x[i]
        y[i] = acc
    return y

def hp(x, cut): return x - lp(x, cut)

def noise(n): return rng.normal(0, 1, n)

class Bus:
    def __init__(self):
        self.L = np.zeros(N + SR * 2, np.float32)
        self.R = np.zeros(N + SR * 2, np.float32)
    def add(self, sig, t0, gain=1.0, pan=0.0):
        i = int(t0 * SR)
        if i >= len(self.L) or i < 0: return
        k = min(len(sig), len(self.L) - i)
        gl = gain * math.sqrt((1 - pan) / 2 + 0.5 * (1 - abs(pan)))
        gr = gain * math.sqrt((1 + pan) / 2 + 0.5 * (1 - abs(pan)))
        self.L[i:i + k] += (sig[:k] * gl).astype(np.float32)
        self.R[i:i + k] += (sig[:k] * gr).astype(np.float32)

# ── инструменты ───────────────────────────────────────────────────────────
def kick(dur=0.34, amp=1.0, punch=1.0):
    n = int(dur * SR); t = np.arange(n) / SR
    f = 118 * np.exp(-t * 26) + 44
    ph = 2 * np.pi * np.cumsum(f) / SR
    body = np.sin(ph) * np.exp(-t * 8.5)
    click = hp(noise(n), 2200) * np.exp(-t * 260) * 0.35
    return (body + click) * amp * punch

def snare(dur=0.26, amp=1.0):
    n = int(dur * SR); t = np.arange(n) / SR
    nz = noise(n)
    body = hp(lp(nz, 5200), 900) * np.exp(-t * 16)
    tone = np.sin(2 * np.pi * 186 * t) * np.exp(-t * 30) * 0.4
    return (body * 0.9 + tone) * amp

def hat(dur=0.06, amp=1.0, tone=1.0):
    n = int(dur * SR); t = np.arange(n) / SR
    s = hp(noise(n), 7000) * np.exp(-t * (60 * tone))
    return s * amp * 0.5

def bass(dur, f, amp=1.0, cut=380):
    n = int(dur * SR); t = np.arange(n) / SR
    saw = 2 * ((t * f) % 1) - 1
    sub = np.sin(2 * np.pi * f * t)
    sig = lp(0.55 * saw + 0.75 * sub, cut)
    e = np.minimum(1, t / 0.006) * np.exp(-t * 2.4)
    return sig * e * amp

def pluck(dur, f, amp=1.0):
    n = int(dur * SR); t = np.arange(n) / SR
    sig = np.sin(2 * np.pi * f * t) + 0.5 * np.sin(2 * np.pi * 2 * f * t) + 0.25 * np.sin(2 * np.pi * 3 * f * t)
    e = np.exp(-t * 9) * np.minimum(1, t / 0.004)
    return sig * e * amp * 0.35

def pad(dur, freqs, amp=1.0, cut=1400):
    n = int(dur * SR); t = np.arange(n) / SR
    sig = np.zeros(n)
    for f in freqs:
        for det in (-0.006, 0.0, 0.007):
            ph = (t * f * (1 + det)) % 1
            sig += (2 * ph - 1) * 0.2
    sig = lp(sig, cut)
    e = np.minimum(1, t / 0.35) * np.minimum(1, (dur - t) / 0.5)
    return sig * e * amp * 0.22

def riser(dur, amp=1.0, f0=200, f1=6000):
    n = int(dur * SR); t = np.arange(n) / SR
    nz = noise(n)
    sweep = f0 * (f1 / f0) ** (t / dur)
    out = np.zeros(n); acc = 0.0
    k = np.exp(-2 * np.pi * sweep / SR)
    for i in range(n):
        acc = k[i] * acc + (1 - k[i]) * nz[i]
        out[i] = acc - 0.6 * nz[i] * 0
    e = (t / dur) ** 2.2
    return out * e * amp * 0.9

def whoosh(dur=0.5, amp=1.0, up=True):
    n = int(dur * SR); t = np.arange(n) / SR
    nz = noise(n)
    if not up: nz = nz[::-1].copy()
    out = np.zeros(n); acc = 0.0
    sweep = np.linspace(300, 4200, n) if up else np.linspace(4200, 300, n)
    k = np.exp(-2 * np.pi * sweep / SR)
    for i in range(n):
        acc = k[i] * acc + (1 - k[i]) * nz[i]
        out[i] = acc
    e = np.sin(np.pi * np.clip(t / dur, 0, 1)) ** 1.3
    return out * e * amp

def impact(amp=1.0, dur=1.4):
    n = int(dur * SR); t = np.arange(n) / SR
    f = 92 * np.exp(-t * 5) + 32
    ph = 2 * np.pi * np.cumsum(f) / SR
    low = np.sin(ph) * np.exp(-t * 3.4)
    crack = hp(noise(n), 3000) * np.exp(-t * 26) * 0.5
    return (low + crack) * amp * 0.9

def tick(amp=1.0):
    n = int(0.04 * SR); t = np.arange(n) / SR
    return hp(noise(n), 4200) * np.exp(-t * 120) * amp

def reverb(sig, wet=0.25, dur=1.1, pre=0.02):
    n = int(dur * SR)
    ir = noise(n) * np.exp(-np.arange(n) / (SR * 0.28))
    ir = lp(ir, 5200)
    ir[:int(pre * SR)] = 0
    L = len(sig) + n
    size = 1 << (L - 1).bit_length()
    a = np.fft.rfft(sig, size); b = np.fft.rfft(ir, size)
    out = np.fft.irfft(a * b, size)[:len(sig)]
    out /= (np.abs(out).max() + 1e-9)
    return sig * (1 - wet) + out * wet * np.abs(sig).max()

# ── сборка ────────────────────────────────────────────────────────────────
BPM = 118.0
BEAT = 60 / BPM
BAR = BEAT * 4
mus = Bus(); sfx = Bus()

def bt(bar, beat=0, sub=0.0): return bar * BAR + beat * BEAT + sub * BEAT

# гармония: Fm — Db — Ab — Eb
prog = [['F1', 'Ab2', 'C3'], ['Db2', 'F2', 'Ab2'], ['Ab1', 'C2', 'Eb2'], ['Eb2', 'G2', 'Bb2']]
roots = ['F1', 'Db2', 'Ab1', 'Eb2']

# секции
sec = {'drop1': (1.55, 10.01), 'full': (10.01, 14.95), 'break': (14.95, 17.91),
       'build': (17.91, 22.70), 'drive': (22.70, 28.68), 'tension': (28.68, 31.0),
       'drop2': (31.0, 38.0), 'outro': (38.0, TOTAL)}

# пады — по всей длине
nbar = int(TOTAL / BAR) + 1
for b in range(nbar):
    t0 = b * BAR
    ch = prog[b % 4]
    amp = 1.0
    if sec['break'][0] <= t0 < sec['break'][1]: amp = 1.25
    if t0 >= sec['outro'][0]: amp = 0.8
    mus.add(pad(BAR * 1.05, [semis(midi(n)) for n in ch], amp, cut=900 if t0 < 10 else 1500), t0, 0.55)

# драм-секция
def drums(t0, t1, kick_on=True, snare_on=True, hats=True, bass_on=True, arp=False):
    b0 = int(t0 / BAR); b1 = int(math.ceil(t1 / BAR))
    for b in range(b0, b1):
        for e8 in range(8):
            t = bt(b, 0, e8 * 0.5)
            if t < t0 - 0.01 or t >= t1: continue
            bar_in = b % 4
            if kick_on and (e8 in (0, 3, 4) or (e8 == 6 and bar_in == 3)):
                mus.add(kick(amp=0.95), t, 0.95)
            if hats and e8 % 2 == 1:
                mus.add(hat(amp=0.55 if e8 % 4 == 3 else 0.35), t, 0.55, pan=0.25)
            if snare_on and e8 in (2, 6):
                mus.add(snare(amp=0.5), t, 0.6, pan=-0.05)
            if bass_on and e8 in (0, 3, 4, 6):
                f = semis(midi(roots[b % 4]))
                mus.add(bass(BEAT * 0.46, f, 0.9, cut=300 + 260 * (bar_in == 3)), t, 0.85)
            if arp:
                f = semis(midi(prog[b % 4][(e8) % 3]) + 12)
                mus.add(pluck(BEAT * 0.4, f, 0.55), t, 0.42, pan=(-0.4 if e8 % 2 else 0.4))

drums(1.55, 14.95, arp=False)
drums(10.01, 14.95, arp=True)
drums(17.91, 22.70, arp=True)
drums(22.70, 28.68, arp=True)
drums(31.0, 38.0, arp=False)

# ночной бридж: пульс + тиканье
t = sec['break'][0]
while t < sec['break'][1]:
    mus.add(kick(amp=0.5, punch=0.7), t, 0.5)
    sfx.add(tick(0.5), t + BEAT * 0.5, 0.35, pan=0.3)
    t += BEAT * 2

# переходы и эффекты
CUTS = [1.55, 4.12, 7.49, 10.01, 14.95, 17.91, 22.70, 28.68, 33.90, 38.00]
sfx.add(impact(1.0), 0.0, 1.0)
sfx.add(whoosh(0.6, 0.55), 0.0, 0.8, pan=-0.2)
sfx.add(impact(0.55, 0.9), 0.62, 0.8)
for c in CUTS:
    sfx.add(whoosh(0.42, 0.5, up=True), c - 0.34, 0.7, pan=0.15)
    sfx.add(impact(0.42, 0.8), c, 0.62)
    sfx.add(riser(0.5, 0.35), c - 0.5, 0.4, pan=-0.1)

# акценты по словам
def word_time(idx, word):
    for cl in TL['clips']:
        for w in cl['words']:
            if w['w'].lower().startswith(word.lower()):
                return w['t0']
    return None

accents = [('Дважды', 1.0), ('три', 0.5), ('готов', 0.85), ('приложение', 1.0),
           ('осталось', 0.9), ('твоё', 0.8), ('здесь', 0.75)]
for w, a in accents:
    tt = word_time(0, w)
    if tt is None: continue
    sfx.add(impact(a, 1.2), tt, 0.75)
    sfx.add(whoosh(0.3, a * 0.35, up=False), max(0, tt - 0.3), 0.4)

# финальный «хлопок» и разворот в петлю
sfx.add(riser(1.6, 0.9, 300, 9000), 38.0, 0.55)
sfx.add(impact(1.0, 1.8), 39.55, 0.8)
sfx.add(whoosh(1.0, 0.5, up=False), 39.4, 0.5)

# реверб на музыку
mus.L[:N] = reverb(mus.L[:N], 0.22)
mus.R[:N] = reverb(mus.R[:N], 0.26)

# ── голос ─────────────────────────────────────────────────────────────────
def load_wav(path):
    with wave.open(path, 'rb') as w:
        a = np.frombuffer(w.readframes(w.getnframes()), dtype=np.int16).astype(np.float32) / 32768
        if w.getnchannels() > 1: a = a.reshape(-1, w.getnchannels()).mean(1)
    return a, w.getframerate()

voice, vsr = load_wav('build/voice.wav')
if vsr != SR:
    voice = np.interp(np.arange(int(len(voice) * SR / vsr)) / SR * vsr, np.arange(len(voice)), voice)
V = np.zeros(N, np.float32); V[:len(voice)] = voice[:N]

# ── дакинг музыки под голос ───────────────────────────────────────────────
hop = int(0.02 * SR)
env_ = np.array([np.sqrt(np.mean(V[i:i + hop] ** 2)) for i in range(0, N, hop)])
env_ = np.clip(env_ / (env_.max() + 1e-9) * 3.0, 0, 1)
kern = np.hanning(9); kern /= kern.sum()
env_ = np.convolve(env_, kern, mode='same')
duck = 1 - 0.55 * env_
duck = np.repeat(duck, hop)[:N]
if len(duck) < N: duck = np.pad(duck, (0, N - len(duck)), constant_values=1.0)

M_L = mus.L[:N] * duck * 0.52
M_R = mus.R[:N] * duck * 0.52
S_L = sfx.L[:N] * 0.62
S_R = sfx.R[:N] * 0.62

L = V * 0.95 + M_L + S_L
R = V * 0.95 + M_R + S_R

# фейды
fade_in = int(0.02 * SR); L[:fade_in] *= np.linspace(0, 1, fade_in); R[:fade_in] *= np.linspace(0, 1, fade_in)
fade_out = int(0.28 * SR); L[-fade_out:] *= np.linspace(1, 0, fade_out); R[-fade_out:] *= np.linspace(1, 0, fade_out)

# мягкий лимитер
def limit(x, thr=0.85):
    return np.tanh(x / thr) * thr * 1.02
L = limit(L); R = limit(R)
peak = max(np.abs(L).max(), np.abs(R).max())
g = 0.89 / peak
L *= g; R *= g
print('peak', round(float(peak), 3), 'gain', round(float(g), 3))

out = np.stack([L, R], 1)
with wave.open('build/mix.wav', 'wb') as w:
    w.setnchannels(2); w.setsampwidth(2); w.setframerate(SR)
    w.writeframes((np.clip(out, -1, 1) * 32767).astype(np.int16).tobytes())
print('mix', len(L) / SR, 'sec  rms', round(float(np.sqrt(np.mean(L ** 2))), 3))
