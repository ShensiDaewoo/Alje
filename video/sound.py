# 데모 영상 소리를 코드로 만든다(저작권 있는 음원 없음). node render.cjs 가 남긴 cues.json 을 읽어 sound.wav 를 쓴다.
# 소리 자리: whoosh(쇽), thud(쾅), pop(톡), swish(스윽), tick(딸깍). 바탕 음악은 120BPM, 사인파와 잡음만으로 만든다.
import json, sys, wave
import numpy as np

SR = 48000
D = __file__.rsplit('/', 1)[0]
J = json.load(open(D + '/cues.json'))
DUR, CUES, A0, A1 = float(J['dur']), J['cues'], float(J['marks']['a0']), float(J['marks']['a1'])
N = int(DUR * SR) + SR
rng = np.random.default_rng(7)
L = np.zeros(N); R = np.zeros(N)


def fft_filter(x, lo=None, hi=None, soft=0.25):
    X = np.fft.rfft(x); f = np.fft.rfftfreq(len(x), 1 / SR); g = np.ones_like(f)
    if hi: g *= 1 / (1 + (f / hi) ** 4)
    if lo: g *= 1 - 1 / (1 + (f / lo) ** 4)
    return np.fft.irfft(X * g, len(x))


def put(t, mono, gain=1.0, pan=0.0):
    i = int(t * SR); n = min(len(mono), N - i)
    if n <= 0 or i < 0: return
    L[i:i + n] += mono[:n] * gain * (1 - max(pan, 0)); R[i:i + n] += mono[:n] * gain * (1 + min(pan, 0))


def env(n, a=0.005, r=None):
    t = np.arange(n) / SR; e = np.minimum(t / a, 1.0)
    return e


def whoosh(dur=0.34, bright=1.0):
    n = int(dur * SR); x = rng.standard_normal(n)
    x = fft_filter(x, lo=500 * bright, hi=5200 * bright)
    t = np.linspace(0, 1, n); e = np.sin(np.pi * t ** 0.7) ** 2.2
    return x * e * 0.5


def thud(strength=1.0):
    n = int(0.36 * SR); t = np.arange(n) / SR
    f = 46 + 70 * np.exp(-t * 26); ph = 2 * np.pi * np.cumsum(f) / SR
    body = np.sin(ph) * np.exp(-t * 11)
    click = fft_filter(rng.standard_normal(n), lo=900, hi=4200) * np.exp(-t * 160) * 0.5
    return (body + click) * (0.6 + 0.4 * strength)


def pop(k=0):
    notes = [587.33, 659.25, 739.99, 880.0, 987.77, 1174.66]  # 라장조 다섯 음
    f0 = notes[k % len(notes)]; n = int(0.16 * SR); t = np.arange(n) / SR
    x = np.sin(2 * np.pi * f0 * t) * np.exp(-t * 34) + 0.35 * np.sin(2 * np.pi * f0 * 2 * t) * np.exp(-t * 55)
    return x * np.minimum(t / 0.002, 1) * 0.42


def tick():
    n = int(0.05 * SR); t = np.arange(n) / SR
    return (np.sin(2 * np.pi * 2300 * t) * np.exp(-t * 190) + 0.6 * np.sin(2 * np.pi * 1150 * t) * np.exp(-t * 120)) * 0.5


# ── 효과음 ──
pk = 0
last = {}
for t, kind in CUES:
    if t - last.get(kind, -9) < 0.045: continue  # 같은 소리가 겹쳐 뭉치지 않게
    last[kind] = t
    pan = float(rng.uniform(-0.25, 0.25))
    if kind == 'whoosh': put(t - 0.06, whoosh(), 0.55, pan)
    elif kind == 'swish': put(t - 0.04, whoosh(0.24, 1.5), 0.36, pan)
    elif kind == 'thud': put(t, thud(), 0.95, 0)
    elif kind == 'pop': put(t, pop(pk), 0.5, pan); pk += 1
    elif kind == 'tick': put(t, tick(), 0.8, 0)

# ── 바탕 음악: 패드(전 구간), 파도 소리(그림 장면), 박자(앱 구간) ──
ML = np.zeros(N); MR = np.zeros(N)
BEAT = 0.5; BAR = 2.0
CH = [  # 라장조: D, Bm, G, A (네 마디씩)
    [146.83, 220.00, 277.18, 369.99], [123.47, 185.00, 246.94, 293.66],
    [98.00, 196.00, 246.94, 293.66], [110.00, 220.00, 277.18, 329.63],
]
tt = np.arange(N) / SR
pad = np.zeros(N)
seg = int(4 * SR)  # 화음 하나에 4초(두 마디)
for ci in range(int(np.ceil(N / seg))):
    a = ci * seg; n = min(seg + int(0.6 * SR), N - a)
    if n <= 0: break
    t = np.arange(n) / SR; e = np.minimum(t / 0.7, 1) * np.minimum((n / SR - t) / 0.6, 1).clip(0, 1)
    x = np.zeros(n)
    for f in CH[ci % 4]:
        for det in (-0.35, 0.35):
            ff = f * (1 + det / 100)
            x += np.sin(2 * np.pi * ff * t) + 0.32 * np.sin(2 * np.pi * 2 * ff * t) + 0.12 * np.sin(2 * np.pi * 3 * ff * t)
    pad[a:a + n] += x * e
pad = fft_filter(pad, lo=90, hi=1500) * 0.022
swell = 0.75 + 0.25 * np.sin(2 * np.pi * tt / 8.0)
ML += pad * swell; MR += pad * (1.5 - swell)

sea = fft_filter(rng.standard_normal(N), lo=180, hi=2600)
wave_env = (0.5 + 0.5 * np.sin(2 * np.pi * tt / 7.3 - 1.2)) ** 2 * 0.7 + 0.3
sec = np.where((tt < A0) | (tt >= A1), 1.0, 0.0)
_k = int(0.8 * SR); _c = np.cumsum(np.concatenate([np.full(_k // 2, sec[0]), sec, np.full(_k - _k // 2, sec[-1])])); sec = (_c[_k:] - _c[:-_k])[:len(sec)] / _k  # 0.8초 이동 평균(느린 convolve 대신)
sea = sea * wave_env * sec * 0.05
ML += sea; MR += np.roll(sea, 900)

# 앱 구간의 박자: 킥은 박마다, 하이햇은 엇박, 베이스는 여덟째 음
kick = thud(0.4)[: int(0.22 * SR)] * 0.5
hn = int(0.05 * SR); hat = fft_filter(rng.standard_normal(hn * 4), lo=6500)[:hn] * np.exp(-np.arange(hn) / SR * 90) * 0.16
t0 = np.ceil(A0 / BAR) * BAR
b = t0
while b < A1 - 0.3:
    i = int(b * SR); bi = int(round((b - t0) / BEAT))
    n = min(len(kick), N - i); ML[i:i + n] += kick[:n]; MR[i:i + n] += kick[:n]
    j = int((b + BEAT / 2) * SR); n = min(hn, N - j); ML[j:j + n] += hat[:n] * 0.8; MR[j:j + n] += hat[:n]
    root = CH[int(b // 4) % 4][0] / 2
    for q in (0, BEAT / 2):
        k = int((b + q) * SR); bn = int(0.2 * SR); t = np.arange(bn) / SR
        bass = (np.sin(2 * np.pi * root * 2 * t) + 0.4 * np.sin(2 * np.pi * root * 4 * t)) * np.exp(-t * 13) * np.minimum(t / 0.004, 1) * 0.13
        n = min(bn, N - k); ML[k:k + n] += bass[:n]; MR[k:k + n] += bass[:n]
    b += BEAT

# 처음과 끝은 천천히 들어오고 나간다
fade = np.minimum(tt / 1.2, 1) * np.minimum((DUR - tt) / 2.5, 1).clip(0, 1)
L = (L + ML) * fade; R = (R + MR) * fade
S = np.stack([L, R], 1)[: int(DUR * SR)]
S = np.tanh(S * 1.25) / np.tanh(1.25)
S = S / max(1e-9, np.abs(S).max()) * 0.89
w = wave.open(D + '/sound.wav', 'wb'); w.setnchannels(2); w.setsampwidth(2); w.setframerate(SR)
w.writeframes((S * 32767).astype('<i2').tobytes()); w.close()
print('sound.wav', round(len(S) / SR, 2), 's', 'cues', len(CUES))
