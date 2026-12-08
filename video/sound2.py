# 영상 3판의 소리. 코드로만 만든다(저작권 있는 음원 없음). 차분한 바탕 화음과 드문 건반 소리, 누름에는 아주 작은 소리만 둔다.
# 쓰는 법: python3 sound2.py  (cues.json 을 읽어 sound.wav 를 쓴다)
import json, wave
import numpy as np
SR = 48000
D = __file__.rsplit('/', 1)[0]
J = json.load(open(D + '/cues.json'))
DUR, CUES = float(J['dur']), J['cues']
STRONG = J.get('marks', {}).get('strong', [])
N = int(DUR * SR) + SR
L = np.zeros(N); R = np.zeros(N)
rng = np.random.default_rng(11)
def lp(x, hi):
    X = np.fft.rfft(x); f = np.fft.rfftfreq(len(x), 1 / SR); return np.fft.irfft(X / (1 + (f / hi) ** 4), len(x))
def put(t, mono, gain=1.0, pan=0.0):
    i = int(t * SR); n = min(len(mono), N - i)
    if n <= 0 or i < 0: return
    L[i:i + n] += mono[:n] * gain * (1 - max(pan, 0) * 0.6); R[i:i + n] += mono[:n] * gain * (1 + min(pan, 0) * 0.6)
hz = lambda m: 440.0 * 2 ** ((m - 69) / 12)
def pad(notes, dur):
    n = int(dur * SR); t = np.arange(n) / SR; x = np.zeros(n)
    for m in notes:
        f = hz(m)
        for det, g in ((-0.35, .5), (0.35, .5), (0, .7)):
            x += g * np.sin(2 * np.pi * f * (1 + det / 100) * t + rng.uniform(0, 6.28))
        x += 0.18 * np.sin(2 * np.pi * 2 * f * t + rng.uniform(0, 6.28))
    a = int(2.6 * SR); e = np.ones(n); e[:a] = np.sin(np.linspace(0, np.pi / 2, a)) ** 2; e[-a:] = np.cos(np.linspace(0, np.pi / 2, a)) ** 2
    return x * e / len(notes)
def key(m, dur=3.2, bright=0.3):
    n = int(dur * SR); t = np.arange(n) / SR; f = hz(m)
    x = np.sin(2 * np.pi * f * t) + bright * np.sin(2 * np.pi * 2 * f * t) * np.exp(-3 * t) + 0.12 * np.sin(2 * np.pi * 3 * f * t) * np.exp(-6 * t)
    return x * np.exp(-1.5 * t) * np.minimum(t / 0.008, 1)
# 화음: 라장조. 8초마다 바뀌고 2.6초씩 겹친다
CH = [[50, 57, 62, 66, 69], [47, 54, 62, 66, 69], [43, 55, 59, 62, 66], [45, 57, 61, 64, 69]]
MEL = [[74, 78], [73, 78], [71, 74], [73, 76]]
t = 0.0; i = 0
while t < DUR:
    c = CH[i % 4]; strong = any(s <= t + 4 < s + 17 for s in STRONG)
    put(t, pad(c[1:], 10.6), 0.050 if not strong else 0.058, -0.2); put(t + 0.05, pad([c[0], c[0] + 12], 10.6), 0.050, 0.2)
    if strong: put(t, pad([c[2] + 12, c[3] + 12], 10.6), 0.014)
    m = MEL[i % 4]; put(t + 1.0, key(m[0]), 0.030, 0.25); put(t + 5.0, key(m[1]), 0.022, -0.25)
    t += 8.0; i += 1
# 자리 소리: 모두 작게
tick = lp(rng.standard_normal(int(0.03 * SR)) * np.exp(-np.arange(int(0.03 * SR)) / (0.004 * SR)), 2600)
for tc, kind in CUES:
    if kind == 'tap': put(tc, tick, 0.05); put(tc, key(86, 0.5, 0.1), 0.010)
    elif kind == 'tone': put(tc + 0.3, key(81, 4.0, 0.2), 0.030); put(tc + 0.3, key(69, 4.0, 0.2), 0.022)
    elif kind == 'soft': put(tc + 0.3, key(78, 3.0, 0.15), 0.020)
    elif kind == 'swell':
        n = int(2.4 * SR); e = np.sin(np.linspace(0, np.pi, n)) ** 2; put(tc - 0.8, lp(rng.standard_normal(n), 900) * e, 0.020)
# 잔향 조금: 짧은 되울림 몇 개
for buf in (L, R):
    dry = buf.copy()
    for dl, g in ((0.113, .22), (0.171, .17), (0.263, .13), (0.397, .09), (0.611, .06)):
        k = int(dl * SR); buf[k:] += dry[:-k] * g
L = lp(L, 7000); R = lp(R, 7000)
fi = int(1.5 * SR); fo = int(3.2 * SR); n = int(DUR * SR)
for buf in (L, R):
    buf[:fi] *= np.linspace(0, 1, fi) ** 2; buf[n - fo:n] *= np.linspace(1, 0, fo) ** 2; buf[n:] = 0
pk = max(np.abs(L).max(), np.abs(R).max()); g = 0.6 / pk
st = np.stack([L[:n] * g, R[:n] * g], 1); pcm = (np.clip(st, -1, 1) * 32767).astype('<i2')
w = wave.open(D + '/sound.wav', 'wb'); w.setnchannels(2); w.setsampwidth(2); w.setframerate(SR); w.writeframes(pcm.tobytes()); w.close()
print('소리', round(DUR, 1), '초')
