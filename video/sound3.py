# 영상 4판의 소리. 코드로만 만든다(저작권 있는 음원 없음). 100BPM. 바탕 화음, 베이스, 가벼운 박, 잘게 도는 건반.
# 장면이 넘어갈 때 바람 소리, 누를 때 작은 소리, 등록과 거절에는 짧은 음을 둔다.
import json, wave
import numpy as np
SR = 48000; BT = 0.6; BAR = 2.4
D = __file__.rsplit('/', 1)[0]
J = json.load(open(D + '/cues.json')); DUR = float(J['dur']); CUES = J['cues']; MK = J['marks']
A0, A1 = MK['app']; LV1 = MK.get('lv1', 9.6); LV2 = MK.get('lv2', A0); SAY = MK['say'][0] if MK['say'] else [-9, -9]; END = MK['end']; LAST = MK['last']
N = int(DUR * SR) + 2 * SR
rng = np.random.default_rng(7)
bus = {k: [np.zeros(N), np.zeros(N)] for k in ('mus', 'drm', 'fx')}
def lp(x, hi):
    X = np.fft.rfft(x); f = np.fft.rfftfreq(len(x), 1 / SR); return np.fft.irfft(X / (1 + (f / hi) ** 4), len(x))
def hp(x, lo): return x - lp(x, lo)
def put(b, t, mono, gain=1.0, pan=0.0):
    i = int(round(t * SR)); n = min(len(mono), N - i)
    if n <= 0 or i < 0: return
    bus[b][0][i:i + n] += mono[:n] * gain * (1 - max(pan, 0) * 0.6); bus[b][1][i:i + n] += mono[:n] * gain * (1 + min(pan, 0) * 0.6)
hz = lambda m: 440.0 * 2 ** ((m - 69) / 12)
def pad(notes, dur, att=0.5, rel=1.0):
    n = int(dur * SR); t = np.arange(n) / SR; x = np.zeros(n)
    for m in notes:
        f = hz(m)
        for det, g in ((-0.3, .5), (0.3, .5), (0, .7)): x += g * np.sin(2 * np.pi * f * (1 + det / 100) * t + rng.uniform(0, 6.28))
        x += 0.2 * np.sin(2 * np.pi * 2 * f * t + rng.uniform(0, 6.28))
    a = int(att * SR); r = int(rel * SR); e = np.ones(n); e[:a] = np.sin(np.linspace(0, np.pi / 2, a)) ** 2; e[-r:] = np.cos(np.linspace(0, np.pi / 2, r)) ** 2
    return x * e / len(notes)
def key(m, dur=2.4, bright=0.3, dec=1.8):
    n = int(dur * SR); t = np.arange(n) / SR; f = hz(m)
    x = np.sin(2 * np.pi * f * t) + bright * np.sin(2 * np.pi * 2 * f * t) * np.exp(-3 * t) + 0.12 * np.sin(2 * np.pi * 3 * f * t) * np.exp(-6 * t)
    return x * np.exp(-dec * t) * np.minimum(t / 0.006, 1)
def pluck(m, dur=0.5):
    n = int(dur * SR); t = np.arange(n) / SR; f = hz(m)
    x = np.sin(2 * np.pi * f * t) + 0.35 * np.sin(2 * np.pi * 2 * f * t) * np.exp(-14 * t) + 0.15 * np.sin(2 * np.pi * 3 * f * t) * np.exp(-22 * t)
    return x * np.exp(-9 * t) * np.minimum(t / 0.004, 1)
def bass(m, dur=0.5):
    n = int(dur * SR); t = np.arange(n) / SR; f = hz(m)
    x = np.sin(2 * np.pi * f * t) + 0.45 * np.sin(2 * np.pi * 2 * f * t) + 0.16 * np.sin(2 * np.pi * 3 * f * t)
    return x * np.exp(-4.5 * t) * np.minimum(t / 0.008, 1) * np.minimum((dur - t) / 0.03, 1)
def kick():
    n = int(0.32 * SR); t = np.arange(n) / SR; f = 46 + 84 * np.exp(-t / 0.035); ph = 2 * np.pi * np.cumsum(f) / SR
    return np.sin(ph) * np.exp(-t / 0.11) * np.minimum(t / 0.002, 1)
def hat(d=0.045):
    n = int(d * SR * 3); t = np.arange(n) / SR; return hp(rng.standard_normal(n), 6500) * np.exp(-t / (d * 0.45))
def clap():
    n = int(0.16 * SR); t = np.arange(n) / SR; x = lp(hp(rng.standard_normal(n), 900), 3200); e = sum(np.exp(-np.maximum(t - d, 0) / 0.03) * (t >= d) for d in (0, 0.011, 0.023)); return x * e / 3
def whoosh(d=0.75):
    n = int(d * SR); e = np.sin(np.linspace(0, np.pi, n)) ** 3; x = rng.standard_normal(n); lo = lp(x, 900); hi = lp(x, 4200) - lo; m = np.linspace(0, 1, n); return (lo * (1 - m) + hi * m) * e
def blip(f0, f1, d=0.1):
    n = int(d * SR); t = np.arange(n) / SR; f = np.linspace(f0, f1, n); return np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-t / (d * 0.4)) * np.minimum(t / 0.004, 1)
KICK, HAT, CLAP = kick(), hat(), clap()
TICK = lp(rng.standard_normal(int(0.03 * SR)) * np.exp(-np.arange(int(0.03 * SR)) / (0.004 * SR)), 2800)
# 화음: 라장조. 한 마디(2.4초)에 하나
CH = [[38, 57, 62, 66, 69], [35, 54, 59, 62, 66], [31, 55, 59, 62, 67], [33, 57, 61, 64, 69]]
MEL = [74, 78, 81, 78, 73, 78, 74, 71, 71, 74, 79, 74, 73, 76, 81, 76]
def level(t):   # 0 고요, 1 가벼운 박, 2 온 박
    if SAY[0] - 0.3 <= t < SAY[1] - 0.05: return 0
    if LV2 <= t < LAST: return 2
    if LV1 <= t < LV2: return 1
    return 0
duck = np.ones(N)
nb = int(np.ceil(DUR / BAR))
for b in range(nb):
    t0 = b * BAR; c = CH[b % 4]
    if t0 >= DUR - 0.5: break
    lv = level(t0 + 0.01); fin = t0 >= END
    put('mus', t0 - 0.25, pad(c[1:], BAR + 1.3, 0.45, 1.1), 0.10 if lv < 2 else 0.085, -0.15); put('mus', t0 - 0.25, pad([c[0] + 12, c[0] + 24], BAR + 1.3, 0.45, 1.1), 0.06, 0.15)
    if lv == 2: put('mus', t0 - 0.25, pad([c[2] + 12, c[4] + 12], BAR + 1.3, 0.6, 1.1), 0.022)
    for s in range(16):          # 16분음표 자리
        t = t0 + s * 0.15; lv = level(t + 0.01)
        if t >= DUR - 0.6: break
        if lv == 0:
            if s in (0, 6, 10) and not fin: put('mus', t, key(MEL[(b * 3 + s // 5) % 16], 2.6, 0.25, 1.5), 0.05, 0.3 if s == 6 else -0.2)
            if s == 0: put('mus', t, bass(c[0] + 12, 1.6) * np.exp(-np.arange(int(1.6 * SR)) / (0.9 * SR)), 0.10)
            continue
        if lv == 2 or s % 2 == 0: put('mus', t, pluck(c[1 + [0, 2, 3, 1, 2, 3, 2, 1][s % 8]] + (12 if lv == 2 and s % 4 == 2 else 0)), 0.032 if lv == 2 else 0.024, 0.45 if s % 2 else -0.45)
        if s % 2 == 0 and (lv == 2 or s % 4 == 0): put('mus', t, bass(c[0] + (12 if s in (6, 14) else 0), 0.29), 0.15 if lv == 2 else 0.11)
        if s % 4 == 0 and (lv == 2 or s % 8 == 0):
            put('drm', t, KICK, 0.30 if lv == 2 else 0.22); i = int(t * SR); k = int(0.28 * SR); duck[i:i + k] = np.minimum(duck[i:i + k], 0.5 + 0.5 * np.linspace(0, 1, k) ** 1.5)
        if s % 4 == 2: put('drm', t, HAT, 0.05 if lv == 2 else 0.032, 0.25)
        if lv == 2 and s % 2 == 1: put('drm', t, HAT, 0.018, -0.3)
        if lv == 2 and s in (4, 12): put('drm', t, CLAP, 0.085)
        if s == 0 and b % 2 == 0: put('mus', t, key(MEL[(b * 2) % 16] + 0, 2.2, 0.25, 1.9), 0.035, 0.2)
for buf in bus['mus']: buf *= duck
# 마지막 화음 하나
put('fx', END, pad([50, 57, 62, 66, 69, 74], 6.5, 0.05, 4.5), 0.10); put('fx', END, key(86, 4, 0.2, 1.0), 0.04); put('fx', END, key(74, 5, 0.3, 0.8), 0.06)
# 자리 소리
for tc, kind in CUES:
    if kind == 'wipe': put('fx', tc - 0.42, whoosh(), 0.085, 0.2)
    elif kind == 'tap': put('fx', tc, TICK, 0.07); put('fx', tc, blip(1500, 1100, 0.05), 0.022)
    elif kind == 'pop': put('fx', tc, blip(620, 990, 0.11), 0.03, -0.2)
    elif kind == 'ok': put('fx', tc, key(81, 0.9, 0.2, 5), 0.04, 0.2); put('fx', tc + 0.09, key(88, 1.1, 0.2, 4), 0.04, 0.2)
    elif kind == 'no': put('fx', tc, blip(170, 80, 0.4), 0.14); put('fx', tc, key(58, 1.2, 0.4, 3), 0.05); put('fx', tc + 0.12, key(57, 1.2, 0.4, 3), 0.05)
    elif kind == 'step': put('fx', tc, key(86, 1.2, 0.15, 3.5), 0.03, -0.2)
    elif kind == 'count':
        for q in range(6): put('fx', tc + q * 0.11, TICK, 0.03 + q * 0.004)
# 큰 글 앞: 올라가는 소리
n = int(2.6 * SR); e = np.linspace(0, 1, n) ** 2.4; put('fx', LV2 - 2.6, lp(rng.standard_normal(n), 2600) * e, 0.035); put('fx', SAY[1] - 2.6, lp(rng.standard_normal(n), 2600) * e, 0.04)
L = sum(b[0] for b in bus.values()); R = sum(b[1] for b in bus.values())
wet = [bus['mus'][i] * 0.5 + bus['fx'][i] for i in (0, 1)]
for i, buf in enumerate((L, R)):
    for dl, g in ((0.113, .2), (0.171, .15), (0.3, .16), (0.45, .1), (0.6, .07)):
        k = int(dl * SR); buf[k:] += wet[i][:-k] * g
L = lp(L, 9000); R = lp(R, 9000)
fi = int(0.4 * SR); fo = int(2.2 * SR); n = int(DUR * SR)
for buf in (L, R):
    buf[:fi] *= np.linspace(0, 1, fi) ** 2; buf[n - fo:n] *= np.linspace(1, 0, fo) ** 2; buf[n:] = 0
pk = max(np.abs(L).max(), np.abs(R).max()); g = 0.7 / pk
st = np.tanh(np.stack([L[:n] * g, R[:n] * g], 1) * 1.15) / 1.15
pcm = (np.clip(st, -1, 1) * 32767).astype('<i2')
w = wave.open(D + '/sound.wav', 'wb'); w.setnchannels(2); w.setsampwidth(2); w.setframerate(SR); w.writeframes(pcm.tobytes()); w.close()
print('소리', round(DUR, 1), '초')
