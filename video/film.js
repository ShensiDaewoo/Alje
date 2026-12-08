// 알제 데모 영상 2판. 모든 움직임은 seek(t) 안에서 시간으로만 계산한다(타이머, CSS 전환 없음).
// 움직임 법칙 30개는 video/움직임법칙.md. 박자는 120BPM(0.5초).
const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const cl = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const lerp = (a, b, p) => a + (b - a) * p;
const eio = (x) => { x = cl(x); return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2; };
const oE = (x) => (x >= 1 ? 1 : x <= 0 ? 0 : 1 - Math.pow(2, -10 * x));            // 쇽: 확 들어와 급히 멈춘다
const iE = (x) => (x <= 0 ? 0 : x >= 1 ? 1 : Math.pow(2, 10 * x - 10));             // 퓽: 가속하며 나간다
const oB = (x, s = 2.2) => { x = cl(x); return 1 + (s + 1) * Math.pow(x - 1, 3) + s * Math.pow(x - 1, 2); }; // 통: 넘쳤다 돌아온다
const wob = (d, f = 24, k = 9) => (d < 0 ? 0 : Math.exp(-k * d) * Math.sin(f * d)); // 멈춘 뒤 잔떨림
const M = window.META, IMG = window.IMGS || {}, CRED = window.CRED || {};
const SH = [], FL = [], CUES = [];
const ev = (t, snd, sh = 0, fl = 0, col = '#fff') => { if (snd) CUES.push([+t.toFixed(3), snd]); if (sh) SH.push([t, sh]); if (fl) FL.push([t, fl, col]); };

// ── 그림 장면 ──
const PICS = [
  { a: 0, b: 1, art: '01', place: '광안대교', tr: 'cut' },
  { a: 1, b: 2, art: '02', place: '마린시티', tr: 'whip' },
  { a: 2, b: 3, art: '03', place: '해운대', tr: 'whip' },
  { a: 3, b: 5, art: '04', place: '부산항', tr: 'whip', slam: 1 },
  { a: 5, b: 7.5, art: '12', sub: ['바다는 길을 알려 주지 않습니다.'], tr: 'whip' },
  { a: 7.5, b: 10, art: '06', sub: ['길은 읽는 사람의 것입니다.'], tr: 'whip' },
  { a: 10, b: 13.5, art: '13', who: 1, sub: ['서른 해, 해류를 읽었습니다.'], tr: 'cut' },
  { a: 13.5, b: 18, art: '05', who: 1, sub: ['항구에 머무는 시간은 짧습니다.', '스무 시간이면 다시 떠납니다.'], l2: 15.5, big: { t: 15.5, n: 20, unit: '시간' }, note: '부산항 외항선이 머문 시간의 중앙값 20시간', tr: 'whip' },
  { a: 18, b: 21.5, art: '09', who: 1, sub: ['쌀, 부식, 로프, 부품.', '실어 주는 손이 있어야 배가 뜹니다.'], stag: 0.25, l2: 19.5, tr: 'whip' },
  { a: 21.5, b: 25.5, art: '11', who: 1, sub: ['배는 먼저 떠납니다.', '그 손에 줄 돈은 한참 뒤에 옵니다.'], l2: 23.5, tr: 'whip' },
  { a: 31, b: 35, art: '10', who: 1, sub: ['뭍에 남는 것은', '세관 적재허가서 한 장입니다.'], l2: 32.5, tr: 'cut' },
  { a: 35, b: 39, art: '14', who: 1, sub: ['흩어진 물줄기를 하나로 이끄는 일.', '그 이름이 알제입니다.'], l2: 37, tr: 'whip' },
  { a: 141, b: 146, art: '13', sub: ['배는 다시 바다로 나갑니다.'], tr: 'cut' },
  { a: 146, b: 149.5, art: '10', sub: ['항적은 뭍에 남습니다.'], tr: 'whip' },
  { a: 149.5, b: 158, art: '12', tr: 'whip', dim: 1 },
];
const QS = { a: 25.5, b: 31, at: [26.5, 27.5, 28.5] };
const TTL = [
  { a: 39, b: 43, l1: '거대한 해류와 물줄기를 이끈다', l2: '부산항 선용품 납품 채권의 증빙 도구', l3: '', match: 1 },
  { a: 149.5, b: 158, l1: '부산항에서 출항합니다.', l2: '적재허가서 한 장에서 채권 기록까지', l3: '화면의 거래는 합성 자료입니다. 선장의 말은 가상 인물의 연출이고, 풍경은 자료 사진입니다.', nums: [55, 167], clear: 1 },
];
const lineT = (p, li) => (li === 0 ? p.a + 0.2 : p.l2 || p.a + 1.6);

// ── 휴대폰 앱 (아래 시각은 55초 기준으로 적고 OFF 만큼 당긴다) ──
const OFF = -12, A0 = 55 + OFF, A1 = 153 + OFF;
const sh = (rows) => rows.map((r) => [r[0] + OFF, ...r.slice(1)]);
const VERBS = ['적는다', '가린다', '붙인다', '올린다', '맞춘다', '거른다', '남긴다', '보인다'];
const LOOK = { '': ['#2C6C7B', '#fff'], 적는다: ['#0F4C5C', '#fff'], 가린다: ['#14273D', '#fff'], 붙인다: ['#E4EEF0', '#14273D'], 올린다: ['#DE7592', '#fff'], 맞춘다: ['#2F7FB8', '#fff'], 거른다: ['#C2352B', '#fff'], 남긴다: ['#F0B24A', '#14273D'], 보인다: ['#BFE3E6', '#14273D'] };
const KF = sh([
  [55.0, 'home', 'cut'], [58.4, 'n1', 'push'], [60.6, 'n1f', 'cut'],
  [70.6, 'm0', 'push'], [72.4, 'm1', 'cut'], [75.8, 'm2', 'cut'],
  [81.6, 'l0', 'push'], [93.6, 'c0', 'push'], [98.4, 'r0', 'cut'],
  [106.6, 'd1', 'push'], [112.4, 'd2', 'scroll'],
  [118.6, 's1', 'push'], [122.0, 's2', 'cut'], [136.4, 's4', 'cut'],
  [142.6, 'p0', 'push'], [144.6, 'p1', 'scroll'], [148.4, 'p2', 'scroll'],
]);
const T = (img, k) => { const r = M[img] && M[img].t[k]; if (!r) throw new Error('좌표 없음 ' + img + '.' + k); return r; };
const U = (a, b) => { const x = Math.min(a[0], b[0]), y = Math.min(a[1], b[1]); return [x, y, Math.max(a[0] + a[2], b[0] + b[2]) - x, Math.max(a[1] + a[3], b[1] + b[3]) - y]; };
const FOC = sh([ // [언제부터, 언제까지, 화면, 꺼내 보일 네모]: 한 번에 깨끗한 조각 하나만 크게 꺼낸다
  [61.0, 63.3, 'n1f', T('n1f', 'no')], [63.4, 65.7, 'n1f', T('n1f', 'vessel')], [65.8, 67.9, 'n1f', T('n1f', 'total')],
  [72.8, 75.2, 'm1', T('m1', 'stage')], [76.0, 79.0, 'm2', T('m2', 'stage')],
  [82.2, 86.6, 'l0', T('l0', 'c0')], [87.0, 90.6, 'l0', T('l0', 'c1')], [90.9, 93.0, 'l0', T('l0', 'sum')],
  [94.4, 97.8, 'c0', T('c0', 'rows')],
  [100.0, 105.8, 'r0', T('r0', 'results')],
  [107.2, 112.2, 'd1', T('d1', 'phys')], [112.7, 117.8, 'd2', T('d2', 'chain')],
  [123.5, 129.8, 's2', T('s2', 'row')], [131.0, 135.6, 's2', T('s2', 'row3')], [138.0, 141.8, 's4', U(T('s4', 'row3'), T('s4', 'row4'))],
  [145.0, 148.2, 'p1', T('p1', 'notes')], [148.7, 152.0, 'p2', T('p2', 'grid')],
]).map((r) => [r[0], r[1] + OFF, r[2], r[3]]);
const TAPS = sh([
  [58.2, 'home', 'cta'], [60.4, 'n1', 'fill'], [70.4, 'n1f', 'next'], [72.2, 'm0', 'sample'], [75.6, 'm1', 'cover'], [81.4, 'm2', 'next'],
  [93.4, 'l0', 'next'], [98.2, 'c0', 'submit'], [121.8, 's1', 'retry'], [136.2, 's2', 'late'], [144.4, 'p0', 'count'],
]);
const CH = [
  [55.0, 58.4, '', '뭍에서 선용품 업체가 여는 화면입니다.'],
  [58.4, 70.6, '적는다', '세관 적재허가서의 칸을 옮겨 적습니다.'],
  [70.6, 81.6, '가린다', '주민등록번호와 주소는 가린 사본만 보냅니다.'],
  [81.6, 93.6, '붙인다', '송장마다 돈 낼 회사를 따로 적습니다.'],
  [93.6, 98.4, '올린다', '보내기 전에 한 화면으로 확인합니다.'],
  [98.4, 106.6, '올린다', '송장 두 건이 솔라나 프로그램에 채권 기록으로 올라갔습니다.'],
  [106.6, 112.4, '맞춘다', '실물 서류는 체인 밖에 둡니다.'],
  [112.4, 118.6, '맞춘다', '솔라나에는 지문과 액면과 만기가 남습니다.'],
  [118.6, 122.0, '거른다', '같은 허가서에 셋째 송장을 올려 봅니다.'],
  [122.0, 130.6, '거른다', '금액합계를 넘는 송장은 솔라나 프로그램이 거절합니다.'],
  [130.6, 136.4, '남긴다', '한 회사의 입금이 만기를 넘겼습니다.'],
  [136.4, 142.6, '남긴다', '연체는 늦게 낸 회사와 그 배에만 남습니다.'],
  [142.6, 153.0, '보인다', '누구나 배와 돈 낼 회사의 결제 이력을 봅니다.'],
].map((r) => [r[0] + OFF, r[1] + OFF, r[2], r[3]]);
const CHIPS = sh([ // [언제, 글, 종류, 동사]
  [61.4, '허가서 번호', '', '적는다'], [63.8, '배 이름', '', '적는다'], [66.2, '금액합계 8,000', '', '적는다'],
  [73.2, '허가서 사진', '', '가린다'], [76.1, '가린 곳 2곳', 'good', '가린다'],
  [82.8, 'A 회사 앞 4,800', '', '붙인다'], [87.4, 'B 회사 앞 3,200', '', '붙인다'], [91.2, '합계가 허가서와 같음', 'good', '붙인다'],
  [94.8, '보내는 것 확인', '', '올린다'], [98.9, '채권 기록 2건', 'good', '올린다'],
  [107.8, '체인 밖: 허가서와 송장', '', '맞춘다'], [113.0, '체인 위: 지문, 액면, 만기', 'good', '맞춘다'],
  [120.0, '금액합계 8,000', '', '거른다'], [122.7, 'PermitOverAllocated', 'bad', '거른다'],
  [131.6, 'A 회사 열린 연체 1건', 'warn', '남긴다'], [137.2, 'A 회사 지연 1건', 'warn', '남긴다'], [137.6, '그 배 지연 1건', 'warn', '남긴다'], [138.0, 'B 회사 그대로', 'good', '남긴다'],
  [145.4, '열린 채권 6건', '', '보인다'], [145.8, '액면 합계 USD 32,800', '', '보인다'], [148.8, '배마다 점수와 등급', '', '보인다'],
]);
const STAMPS = sh([[98.5, '등록', '#18a76d'], [122.1, '거절', '#c21f2e'], [136.5, '기록', '#c97a00']]);
const S0 = 1.2, PX = 96, PY = 34, CX = 540, CY = 540; // 휴대폰 왼쪽 위, 꺼낸 조각의 가운데
const verbSpan = (v) => { const vs = CH.filter((x) => x[2] === v); return [vs[0][0], vs[vs.length - 1][1]]; };
const VSTART = ['', ...VERBS].map((v) => [verbSpan(v)[0], v]);

// ── 사건 표(흔들림, 번쩍임, 소리 자리) ──
PICS.forEach((p, i) => { ev(p.a, i && Math.abs(PICS[i - 1].b - p.a) < 0.01 || i === 0 ? 'whoosh' : 'whoosh', 0, p.tr === 'cut' ? 0.55 : 0.22);
  if (p.place) ev(p.a + 0.1, 'thud', p.slam ? 16 : 7); if (p.big) ev(p.big.t, 'thud', 20, 0.6, '#ffd98a');
  (p.sub || []).forEach((s, li) => ev(lineT(p, li), 'pop')); });
ev(QS.a, 'whoosh', 0, 0.5); QS.at.forEach((t) => ev(t, 'thud', 18, 0.3));
TTL.forEach((x) => { ev(x.a, 'whoosh', 0, 0.9); ev(x.a + 0.36, 'thud', 12); ev(x.a + 0.5, 'thud', 10); ev(x.a + 1.1, 'pop'); ev(x.a + 1.6, 'pop'); if (x.nums) { ev(x.a + 2.2, 'pop'); ev(x.a + 2.8, 'thud', 8); ev(x.a + 2.6, 'pop'); ev(x.a + 3.2, 'thud', 8); } });
KF.forEach(([t, , tr]) => ev(t, tr === 'push' ? 'whoosh' : tr === 'scroll' ? 'swish' : 'pop'));
TAPS.forEach(([t]) => ev(t, 'tick'));
VSTART.slice(1).forEach(([t]) => ev(t + 0.16, 'thud', 6, 0.18));
CHIPS.forEach(([t]) => ev(t, 'pop'));
STAMPS.forEach(([t, , c]) => ev(t, 'thud', 22, 0.45, c));
window.CUES = CUES.sort((a, b) => a[0] - b[0]);

// ── 화면 만들기 ──
FOC.forEach(([t]) => ev(t, 'whoosh')); FOC.forEach(([t]) => ev(t + 0.3, 'pop'));
window.CUES = CUES.sort((a, b) => a[0] - b[0]);
const pics = $('#pics');
PICS.forEach((p, i) => { const d = document.createElement('div'); d.className = 'pic'; d.id = 'pic' + i;
  d.innerHTML = IMG[p.art] ? `<img src="${IMG[p.art]}">` : `<svg viewBox="0 0 1920 1080" preserveAspectRatio="xMidYMid slice">${ART[p.art]()}</svg>`; pics.appendChild(d); });
const phone = $('#phone');
[...new Set(KF.map((k) => k[1]))].forEach((n) => { const im = document.createElement('img'); im.id = 'im_' + n; im.src = 'caps/' + n + '.jpg'; phone.appendChild(im); });
$('#bars').innerHTML = VERBS.map(() => '<i></i>').join('');
$('#chips').innerHTML = CHIPS.map(([, s, k]) => `<b class="${k}">${s}</b>`).join('');
const bars = $$('#bars i'), imgs = $$('#phone img'), chipEls = $$('#chips b');
const put = (el, key, html) => { if (el.dataset.s !== key) { el.dataset.s = key; el.innerHTML = html; } return el; };
const show = (el, on) => { el.style.display = on ? 'block' : 'none'; };
const letters = (s) => [...s].map((c) => `<i>${c === ' ' ? '&nbsp;' : c}</i>`).join('');
const words = (s) => s.split(' ').map((c) => `<i>${c}</i>`).join('');

window.DUR = 158;
window.MARKS = { a0: A0, a1: A1 };
window.seek = (t) => {
  // 화면 흔들림과 번쩍임
  let sx = 0, sy = 0; SH.forEach(([st, a], i) => { const d = t - st; if (d >= 0 && d < 0.32) { const k = a * Math.pow(1 - d / 0.32, 2); sx += k * Math.sin(d * 95 + i); sy += k * Math.cos(d * 77 + i * 2); } });
  $('#w').style.transform = `translate(${sx.toFixed(2)}px,${sy.toFixed(2)}px)`;
  let fo = 0, fc = '#fff'; FL.forEach(([ft, s, c]) => { const d = t - ft; if (d >= 0 && d < 0.14) { const o = s * (1 - d / 0.14); if (o > fo) { fo = o; fc = c; } } });
  $('#flash').style.opacity = fo.toFixed(3); $('#flash').style.background = fc;

  // 그림 장면: 컷마다 확 당겼다가 천천히 민다. 장소가 바뀌면 화면째 밀어 넘긴다.
  let cur = -1; PICS.forEach((p, i) => { if (t >= p.a && t < p.b) cur = i; });
  PICS.forEach((p, i) => {
    const el = $('#pic' + i); const nx = PICS[i + 1]; const out = nx && i === cur - 1 && nx.tr === 'whip' && t - nx.a < 0.26 && Math.abs(nx.a - p.b) < 0.01;
    if (i !== cur && !out) { el.style.display = 'none'; return; }
    const d = t - p.a, q = cl(d / (p.b - p.a), 0, 1.3), dir = i % 2 ? 1 : -1;
    let tx = dir * (q - 0.5) * 60, stx = 1; const sc = 1.06 + 0.13 * (1 - oE(d / 0.45)) + 0.05 * (1 - q);
    if (i === cur && p.tr === 'whip' && d < 0.26) { const e = oE(d / 0.26); tx += dir * 1920 * (1 - e); stx = 1 + 0.35 * Math.sin(Math.PI * e); }
    if (out) { const e = oE((t - nx.a) / 0.26), nd = (i + 1) % 2 ? 1 : -1; tx += -nd * 1920 * e; stx = 1 + 0.35 * Math.sin(Math.PI * e); }
    el.style.display = 'block'; el.style.zIndex = i === cur ? 2 : 1;
    el.style.transform = `translate(${tx.toFixed(2)}px,0) scale(${(sc * stx).toFixed(4)},${sc.toFixed(4)})`;
  });
  const p = cur >= 0 ? PICS[cur] : null;
  $('#pshade').style.opacity = p && p.dim ? 0.82 * cl((t - p.a) / 0.3) : 0;
  const pout = p ? iE((t - (p.b - 0.14)) / 0.14) : 0; // 퇴장은 빠르게
  // 장소 이름: 글자가 차례로 튀어 올라온다
  const pl = put($('#place'), p && p.place ? 'p' + cur : '', p && p.place ? `<span>${letters(p.place)}</span>` : '');
  if (p && p.place) { pl.style.fontSize = p.slam ? '300px' : '170px'; const sl = p.slam ? 1 + 1.8 * (1 - oE((t - p.a - 0.06) / 0.22)) : 1;
    pl.style.transform = `translate(${-pout * 500}px,0) rotate(-3deg) scale(${sl.toFixed(3)})`; pl.style.opacity = cl((t - p.a - 0.04) / 0.05) * (1 - pout);
    pl.querySelectorAll('i').forEach((el, i) => { const d = t - p.a - 0.08 - i * 0.04; const w = wob(d - 0.26); el.style.transform = `translateY(${((1 - oB(d / 0.3)) * 170).toFixed(1)}px) scale(${(1 - 0.1 * w).toFixed(3)},${(1 + 0.16 * w).toFixed(3)})`; el.style.opacity = cl(d / 0.05); }); }
  // 자막: 낱말이 차례로 튄다
  const sb = put($('#sub'), p && p.sub ? 's' + cur : '', p && p.sub ? p.sub.map((s) => `<span class="ln">${words(s)}</span>`).join('<br>') : '');
  if (p && p.sub) { sb.style.opacity = 1 - pout; sb.style.transform = `translateY(${-pout * 60}px)`;
    sb.querySelectorAll('.ln').forEach((ln, li) => { const ls = lineT(p, li), st = p.stag && li === 0 ? p.stag : 0.07; ln.style.opacity = cl((t - ls) / 0.05); ln.style.transform = `scale(${(0.86 + 0.14 * oB((t - ls) / 0.28)).toFixed(3)})`;
      ln.querySelectorAll('i').forEach((el, j) => { const d = t - ls - 0.04 - j * st; el.style.opacity = cl(d / 0.05); el.style.transform = `translateY(${((1 - oB(d / 0.26)) * 46).toFixed(1)}px) scale(${(0.7 + 0.3 * oB(d / 0.26)).toFixed(3)})`; }); }); }
  const wh = put($('#who'), p && p.who ? 'w' : '', p && p.who ? '<span>선장의 말, 가상 인물</span>' : '');
  if (p && p.who) { wh.style.bottom = p.sub.length > 1 ? '318px' : '212px'; wh.style.opacity = cl((t - p.a - 0.15) / 0.08) * (1 - pout); wh.style.transform = `scale(${oB((t - p.a - 0.15) / 0.25).toFixed(3)})`; }
  // 큰 숫자: 굴러 올라와 쾅 멈춘다
  const bg = $('#big'); if (p && p.big && t >= p.big.t) { const d = t - p.big.t; put(bg, 'b' + Math.round(p.big.n * oE(d / 0.5)), `${Math.round(p.big.n * oE(d / 0.5))}<small>${p.big.unit}</small>`);
    bg.style.display = 'block'; bg.style.opacity = cl(d / 0.04) * (1 - pout); bg.style.transform = `rotate(-4deg) scale(${(1 + 2.2 * (1 - oE(d / 0.2)) + 0.06 * wob(d - 0.2)).toFixed(3)})`; } else bg.style.display = 'none';
  put($('#note'), p && p.note ? 'n' + cur : '', p && p.note ? `<span>${p.note}</span>` : '').style.opacity = p ? cl((t - p.a - 0.4) / 0.2) * (1 - pout) : 0;
  const tagT = p && !p.dim ? (p.art === '10' && IMG[p.art] ? '합성 견본' : CRED[p.art] ? '자료 사진' : '연출 장면') : '';
  put($('#tag'), tagT, tagT ? `<span>${tagT}</span>` : '');
  const slT = p && !p.dim ? (CRED[p.art] ? `사진: ${CRED[p.art]}` : !IMG[p.art] ? `그림 자리 ${p.art}, ${SLOT[p.art]}` : '') : '';
  put($('#slot'), slT, slT ? `<span>${slT}</span>` : '');

  // 은행의 세 질문: 한 줄씩 쾅
  const inQ = t >= QS.a && t < QS.b; show($('#qs'), inQ);
  if (inQ) { const qo = iE((t - (QS.b - 0.16)) / 0.16); $('#qs').style.transform = `translateX(${-qo * 1920}px)`;
    $('#qs .h').style.transform = `scale(${oB((t - QS.a - 0.15) / 0.3).toFixed(3)})`; $('#qs .h').style.opacity = cl((t - QS.a - 0.15) / 0.06);
    $$('#qs .q').forEach((el, i) => { const d = t - QS.at[i]; el.style.opacity = cl(d / 0.04); el.style.transform = `translateX(${((1 - oE(d / 0.2)) * 260).toFixed(1)}px) scale(${(1 + 1.4 * (1 - oE(d / 0.18)) + 0.05 * wob(d - 0.18)).toFixed(3)})`;
      el.style.color = t >= (QS.at[i + 1] || 99) && t < QS.b ? '#7F96A3' : '#fff'; }); }

  // 이름 장면: 원이 번지고 글자가 떨어져 눌렸다 튄다
  const tt = TTL.find((x) => t >= x.a && t < x.b); show($('#ttl'), !!tt);
  if (tt) { const u = t - tt.a, m = tt.match ? eio((u - (tt.b - tt.a - 0.42)) / 0.42) : 0, tl = $('#ttl');
    tl.style.background = tt.clear ? 'transparent' : '#1F6F82'; tl.style.clipPath = tt.clear ? 'none' : `circle(${(oE(u / 0.5) * 1300).toFixed(0)}px at 50% 50%)`;
    const mk = $('#ttl .mark'); mk.style.transform = `translate(${lerp(0, 854, m).toFixed(1)}px,${lerp(0, 40, m).toFixed(1)}px) scale(${lerp(1, 190 / 300, m).toFixed(4)})`;
    $$('#ttl .mark i').forEach((el, i) => { const d = u - 0.1 - i * 0.14, land = d - 0.26, w = wob(land, 22, 8); el.style.opacity = cl(d / 0.04);
      el.style.transform = `translateY(${(-(1 - cl(d / 0.26) * cl(d / 0.26)) * 620).toFixed(1)}px) scale(${(1 + 0.22 * (land > 0 ? Math.exp(-8 * land) * Math.cos(22 * land) : 0)).toFixed(3)},${(1 - 0.3 * (land > 0 ? Math.exp(-8 * land) * Math.cos(22 * land) : 0) + 0 * w).toFixed(3)})`; });
    const st = (sel, d0) => { const el = $(sel); el.style.opacity = cl((u - d0) / 0.08) * (1 - m * 3 > 0 ? 1 - m * 3 : 0); el.style.transform = `translateY(${((1 - oB((u - d0) / 0.35)) * 60).toFixed(1)}px)`; };
    st('#ttl .hj', 0.7); st('#ttl .l3', 2.6);
    [['.l1', tt.l1, 1.1], ['.l2', tt.l2, 1.6]].forEach(([c, s, d0]) => { const el = put($('#ttl ' + c), s, words(s)); el.style.opacity = 1 - cl(m * 3);
      el.querySelectorAll('i').forEach((w, j) => { const d = u - d0 - j * 0.07; w.style.opacity = cl(d / 0.05); w.style.transform = `translateY(${((1 - oB(d / 0.28)) * 50).toFixed(1)}px)`; }); });
    put($('#ttl .l3'), tt.l3, tt.l3); show($('#nums'), !!tt.nums);
    if (tt.nums) [['#n1', tt.nums[0], 2.2], ['#n2', tt.nums[1], 2.6]].forEach(([id, n, d0]) => { const d = u - d0, el = $(id); el.textContent = Math.round(n * oE(d / 0.6)); el.style.opacity = cl(d / 0.05);
      el.style.transform = `scale(${(0.6 + 0.4 * oB(d / 0.3) + 0.12 * wob(d - 0.6, 26, 9)).toFixed(3)})`; el.nextElementSibling.style.opacity = cl((d - 0.1) / 0.1); }); }

  // 앱
  const inA = t >= A0 && t < A1; show($('#app'), inA);
  if (!inA) return;
  const h = CH.find((x) => t >= x[0] && t < x[1]) || CH[CH.length - 1], [va, vb] = verbSpan(h[2]);
  // 막이 바뀌면 배경색이 비스듬히 쓸고 지나간다
  const vi0 = VSTART.findIndex((x) => x[1] === h[2]), prevLook = LOOK[vi0 > 0 ? VSTART[vi0 - 1][1] : ''], look = LOOK[h[2]], we = oE((t - va) / 0.3);
  $('#app').style.background = prevLook[0]; $('#bgB').style.background = look[0]; const X = we * 2500;
  $('#bgB').style.clipPath = vi0 === 0 ? 'none' : `polygon(0 0, ${X}px 0, ${X - 420}px 100%, 0 100%)`;
  $('#side').style.color = we > 0.45 || vi0 === 0 ? look[1] : prevLook[1];
  $('#drift').style.backgroundPosition = `${(t * 70).toFixed(1)}px 0`;
  $('#app').style.transform = `translateY(${(iE((t - (A1 - 0.2)) / 0.2) * -1080).toFixed(1)}px)`;
  // 화면 바뀜
  let k = 0; KF.forEach((x, i) => { if (t >= x[0]) k = i; });
  const [kt, kn, ktr] = KF[k], pn = k > 0 ? KF[k - 1][1] : null, dur = { cut: 0.14, scroll: 0.3, push: 0.34 }[ktr], e = oE((t - kt) / dur);
  imgs.forEach((im) => { im.style.display = 'none'; });
  const ci = $('#im_' + kn); ci.style.display = 'block'; ci.style.zIndex = 2; ci.style.opacity = 1; ci.style.transform = '';
  if (t - kt < dur && pn && pn !== kn) { const pi = $('#im_' + pn); pi.style.display = 'block'; pi.style.zIndex = 1; pi.style.opacity = 1; pi.style.transform = '';
    if (ktr === 'cut') { ci.style.opacity = cl((t - kt) / 0.06); ci.style.transform = `scale(${(1.04 - 0.04 * e).toFixed(4)})`; }
    if (ktr === 'scroll') { ci.style.transform = `translateY(${((1 - e) * 240).toFixed(1)}px)`; ci.style.opacity = cl((t - kt) / 0.08); pi.style.transform = `translateY(${(-e * 240).toFixed(1)}px)`; pi.style.opacity = 1 - e; }
    if (ktr === 'push') { ci.style.transform = `translateX(${((1 - e) * 390).toFixed(1)}px)`; pi.style.transform = `translateX(${(-e * 150).toFixed(1)}px)`; } }
  // 휴대폰은 제자리. 들어올 때 튀고, 누를 때마다 통 하고 눌린다.
  let bounce = 0; TAPS.forEach(([tp]) => { const d = t - tp; if (d >= 0 && d < 0.6) bounce += 0.035 * Math.exp(-9 * d) * Math.cos(24 * d); });
  const S = S0 * (1 - bounce), ent = t - A0 - 0.15;
  const inY = (1 - cl(ent / 0.28)) * 1150 + (ent > 0.28 ? -70 * Math.exp(-7 * (ent - 0.28)) * Math.sin(16 * (ent - 0.28)) : 0);
  $('#stage').style.transform = `translate(${(PX + 195 * (S0 - S)).toFixed(2)}px,${(PY + 422 * (S0 - S) + inY).toFixed(2)}px) scale(${S.toFixed(4)}) rotate(${(ent < 0.9 ? 7 * Math.exp(-5 * Math.max(ent, 0)) * Math.cos(9 * Math.max(ent, 0)) : 0).toFixed(3)}deg)`;
  // 조각 꺼내기: 화면의 한 조각이 제자리에서 튀어나와 커진다. 나갈 때는 빠르게 돌아간다.
  const card = $('#card'), fo2 = FOC.find((x) => t >= x[0] && t < x[1]); card.style.display = 'none'; let dimv = 0;
  if (fo2) { const [fa, fb, fim, r] = fo2, kk = Math.min(860 / r[2], 780 / r[3], 2.7), gi = oE((t - fa) / 0.34), go = iE((t - (fb - 0.13)) / 0.13), g = gi * (1 - go);
    const sc = lerp(S0, kk, g) * (1 + 0.05 * wob(t - fa - 0.3, 22, 9)), x0 = PX + r[0] * S0, y0 = PY + r[1] * S0, x1 = CX - (r[2] * kk) / 2, y1 = CY - (r[3] * kk) / 2;
    card.style.display = 'block'; card.style.width = r[2] + 'px'; card.style.height = r[3] + 'px'; card.style.opacity = cl((t - fa) / 0.03) * (1 - cl((go - 0.6) / 0.4));
    card.style.transform = `translate(${lerp(x0, x1, g).toFixed(2)}px,${lerp(y0, y1, g).toFixed(2)}px) scale(${sc.toFixed(4)}) rotate(${((1 - g) * 0 + 1.2 * wob(t - fa - 0.3, 18, 8)).toFixed(3)}deg)`;
    const ci2 = $('#card img'); if (ci2.dataset.s !== fim) { ci2.dataset.s = fim; ci2.src = 'caps/' + fim + '.jpg'; } ci2.style.transform = `translate(${-r[0]}px,${-r[1]}px)`; dimv = g; }
  $('#dimmer').style.opacity = (0.62 * dimv).toFixed(3);
  // 누름 표시: 곡선으로 날아와 누르고 물결이 번진다
  const ptr = $('#ptr'), rip = $('#rip'); ptr.style.display = 'none'; rip.style.display = 'none';
  TAPS.forEach(([tp, im, key], i) => { const d = t - tp; if (d < -0.6 || d > 0.4) return; const r = T(im, key), ex = r[0] + r[2] / 2, ey = r[1] + r[3] / 2;
    const pr = i > 0 && tp - TAPS[i - 1][0] < 4 ? T(TAPS[i - 1][1], TAPS[i - 1][2]) : null, bx = pr ? pr[0] + pr[2] / 2 : 340, by = pr ? pr[1] + pr[3] / 2 : 800;
    const g = oE((d + 0.6) / 0.5), arc = Math.sin(Math.PI * g) * 60;
    ptr.style.display = 'block'; ptr.style.left = lerp(bx, ex, g) + arc + 'px'; ptr.style.top = lerp(by, ey, g) - arc * 0.4 + 'px';
    ptr.style.opacity = d < 0 ? cl((d + 0.6) / 0.08) : 1 - cl((d - 0.2) / 0.2); ptr.style.transform = `scale(${(d < 0 ? 1.25 : 0.7 + 0.55 * oB(d / 0.25)).toFixed(3)})`;
    if (d >= 0 && d < 0.4) { rip.style.display = 'block'; rip.style.left = ex + 'px'; rip.style.top = ey + 'px'; rip.style.transform = `scale(${(1 + 3.2 * oE(d / 0.4)).toFixed(3)})`; rip.style.opacity = 1 - d / 0.4; } });
  // 도장: 결과는 쾅 찍는다
  const stp = $('#stamp'); stp.style.display = 'none';
  STAMPS.forEach(([ts, s, col]) => { const d = t - ts; if (d < 0 || d > 1.5) return; put(stp, s, s); stp.style.display = 'block'; stp.style.color = col; stp.style.borderColor = col;
    const o = iE((d - 1.3) / 0.2); stp.style.opacity = cl(d / 0.03) * (1 - o);
    stp.style.transform = `translate(-50%,-50%) rotate(-9deg) scale(${(1 + 2.4 * (1 - oE(d / 0.16)) + 0.07 * wob(d - 0.16, 28, 10) + o * 0.8).toFixed(3)})`; });
  // 동사: 글자가 아래에서 쳐 올라와 눌렸다 튄다. 나갈 때는 위로 빠르게.
  const vEl = put($('#verb'), 'v' + h[2], letters(h[2] || '알제')), vo = h[2] ? iE((t - (vb - 0.14)) / 0.14) : 0;
  vEl.style.transform = `translateY(${(-vo * 220).toFixed(1)}px)`; vEl.style.opacity = 1 - vo;
  vEl.querySelectorAll('i').forEach((el, i) => { if (!h[2]) { el.style.opacity = 1; el.style.transform = ''; return; }
    const d = t - va - 0.08 - i * 0.05, w = wob(d - 0.24, 24, 9); el.style.opacity = cl(d / 0.04);
    el.style.transform = `translateY(${((1 - oB(d / 0.3)) * 260).toFixed(1)}px) scale(${(1 - 0.12 * w).toFixed(3)},${(1 + 0.2 * w).toFixed(3)})`; });
  const cEl = put($('#cap'), 'c' + h[0], words(h[3])), co = iE((t - (h[1] - 0.12)) / 0.12);
  cEl.style.opacity = 1 - co; cEl.style.transform = `translateX(${(-co * 120).toFixed(1)}px)`;
  cEl.querySelectorAll('i').forEach((el, j) => { const d = t - h[0] - 0.2 - j * 0.045; el.style.opacity = cl(d / 0.05); el.style.transform = `translateY(${((1 - oB(d / 0.26)) * 40).toFixed(1)}px)`; });
  const vi = VERBS.indexOf(h[2]); bars.forEach((b, i) => { const on = i <= vi; b.style.opacity = on ? 1 : 0.25; const d = i === vi ? t - va - 0.1 : 9; b.style.transform = `scaleY(${(1 + (on ? 2.4 * Math.exp(-9 * Math.max(d, 0)) * Math.abs(Math.cos(14 * Math.max(d, 0))) : 0)).toFixed(3)})`; });
  CHIPS.forEach(([tc, , , v], i) => { const el = chipEls[i], on = v === h[2] && t >= tc; el.style.display = on ? 'block' : 'none'; if (!on) return; const d = t - tc;
    el.style.transform = `scale(${(oB(d / 0.24, 3) + 0.06 * wob(d - 0.24)).toFixed(3)}) translateY(${(-vo * 160).toFixed(1)}px)`; el.style.opacity = cl(d / 0.04) * (1 - vo); });
};
window.ready = Promise.all([document.fonts.ready, ...[...document.images].map((im) => im.decode().catch(() => {}))]).then(() => document.fonts.load('900 100px Pretendard', '알제 斡濟'));
