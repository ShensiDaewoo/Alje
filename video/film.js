// 알제 데모 영상. 모든 움직임은 seek(t) 안에서 시간으로만 계산한다(타이머, CSS 전환 없음).
const $ = (s) => document.querySelector(s);
const cl = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const eio = (x) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);
const eo = (x) => 1 - Math.pow(1 - x, 3);
const lerp = (a, b, p) => a + (b - a) * p;
const M = window.META, IMG = window.IMGS || {};

// ── 1막, 2막, 4막: 그림 장면 ──
const PICS = [
  { a: 0.0, b: 2.2, art: '01', place: '광안대교' },
  { a: 2.2, b: 4.0, art: '02', place: '더베이101' },
  { a: 4.0, b: 5.8, art: '03', place: '해운대' },
  { a: 5.8, b: 8.8, art: '04', place: '부산항', fade: 0.3 },
  { a: 8.8, b: 11.4, art: '05', sub: ['오늘도 배가 들어옵니다.'] },
  { a: 11.4, b: 14.0, art: '06', sub: ['선장은 떠날 시각부터 봅니다.'] },
  { a: 14.0, b: 18.8, art: '07', who: 1, sub: ['서른 해, 배에 물건을 실었습니다.'], fade: 0.4 },
  { a: 18.8, b: 24.0, art: '05', who: 1, sub: ['배는 기다려 주지 않습니다.', '스무 시간이면 떠납니다.'], note: '부산항 외항선이 머문 시간의 중앙값 20시간', fade: 0.4 },
  { a: 24.0, b: 28.6, art: '09', who: 1, sub: ['쌀, 부식, 로프, 부품.', '떠나기 전에 다 실어야 합니다.'], fade: 0.4 },
  { a: 28.6, b: 33.2, art: '08', who: 1, sub: ['물건은 오늘 싣습니다.', '돈은 배가 떠난 뒤에 옵니다.'], fade: 0.4 },
  { a: 40.0, b: 45.0, art: '10', who: 1, sub: ['제 손에 남는 것은', '세관 적재허가서 한 장입니다.'], fade: 0.4 },
  { a: 45.0, b: 50.0, art: '07', who: 1, sub: ['이 일에는 연장이 없었습니다.', '그래서 하나 벼렸습니다.'], fade: 0.4 },
  { a: 153.0, b: 158.4, art: '11', sub: ['배는 내일도 스무 시간 만에 떠납니다.'], fade: 0.4 },
  { a: 158.4, b: 163.0, art: '10', sub: ['증빙은 남습니다.'], fade: 0.4 },
];
const QS = { a: 33.2, b: 40.0, at: [34.0, 35.6, 37.2] };
const TTL = [
  { a: 50.0, b: 55.0, l1: '거대한 해류와 물줄기를 이끈다', l2: '부산항 선용품 납품 채권의 증빙 도구', l3: '' },
  { a: 163.0, b: 171.0, l1: '부산항에서 시작합니다.', l2: '적재허가서 한 장에서 채권 기록까지', l3: '솔라나 프로그램 명령 55개와 프로그램 시험 167개가 로컬 검증기에서 통과했습니다.<br>화면의 거래는 합성 자료이고 인물과 풍경은 연출입니다.' },
];

// ── 3막: 휴대폰 앱 ──
const A0 = 55.0, A1 = 153.0;
const VERBS = ['적는다', '가린다', '붙인다', '올린다', '맞춘다', '거른다', '남긴다', '보인다'];
const KF = [ // 화면이 바뀌는 때
  [55.0, 'home', 'cut'], [58.4, 'n1', 'push'], [60.6, 'n1f', 'cut'], [68.6, 'n1g', 'scroll'],
  [70.6, 'm0', 'push'], [72.4, 'm1', 'cut'], [75.8, 'm2', 'cut'], [79.4, 'm3', 'cut'],
  [81.6, 'l0', 'push'], [86.8, 'l1', 'scroll'], [91.4, 'l2', 'scroll'],
  [93.6, 'c0', 'push'], [96.4, 'c1', 'scroll'], [98.4, 'r0', 'cut'],
  [106.6, 'd1', 'push'], [112.4, 'd2', 'scroll'],
  [118.6, 's1', 'push'], [122.0, 's2', 'cut'],
  [130.6, 's3', 'scroll'], [134.8, 's3b', 'scroll'], [136.4, 's4', 'cut'],
  [142.6, 'p0', 'push'], [144.6, 'p1', 'scroll'], [148.4, 'p2', 'scroll'],
];
const T = (img, k) => M[img].t[k];
const CAM = [ // [언제부터, 비출 네모(없으면 전체)]
  [55.0, null], [61.0, T('n1f', 'no')], [63.4, [19, 331, 352, 122]], [65.8, T('n1f', 'total')], [68.0, null],
  [72.8, T('m1', 'stage')], [77.6, null],
  [82.2, [19, 120, 352, 330]], [90.6, null],
  [94.2, [19, 110, 352, 420]], [96.0, null], [99.0, [19, 30, 352, 520]], [105.6, null],
  [107.2, T('d1', 'phys')], [112.4, T('d2', 'chain')], [117.6, null],
  [119.4, [19, 440, 352, 300]], [122.4, [19, 330, 352, 330]], [129.6, null],
  [131.0, T('s3', 'rec')], [134.2, null], [136.8, T('s4', 'rec')], [141.6, null],
  [145.0, T('p1', 'notes')], [148.4, T('p2', 'grid')], [151.6, null],
];
const TAPS = [ // [누르는 때, 화면, 짚을 곳]
  [58.2, 'home', 'cta'], [60.4, 'n1', 'fill'], [70.4, 'n1g', 'next'], [72.2, 'm0', 'sample'], [75.6, 'm1', 'cover'], [79.2, 'm2', 'confirm'], [81.4, 'm3', 'next'],
  [93.4, 'l2', 'next'], [98.2, 'c1', 'submit'], [121.8, 's1', 'retry'], [136.2, 's3b', 'late'],
];
const CH = [ // [시작, 끝, 동사, 한 줄]
  [55.0, 58.4, '', '선용품 업체가 쓰는 휴대폰 화면입니다.'],
  [58.4, 70.6, '적는다', '세관 적재허가서의 칸을 옮겨 적습니다.'],
  [70.6, 81.6, '가린다', '주민등록번호와 주소는 가린 사본만 보냅니다.'],
  [81.6, 93.6, '붙인다', '송장마다 돈 낼 회사를 따로 적습니다.'],
  [93.6, 98.4, '올린다', '보내기 전에 한 화면으로 확인합니다.'],
  [98.4, 106.6, '올린다', '송장 두 건이 솔라나 프로그램에 채권으로 등록됐습니다.'],
  [106.6, 112.4, '맞춘다', '실물 서류는 체인 밖에 둡니다.'],
  [112.4, 118.6, '맞춘다', '솔라나에는 지문과 액면과 만기가 남습니다.'],
  [118.6, 122.0, '거른다', '같은 허가서에 셋째 송장을 올려 봅니다.'],
  [122.0, 130.6, '거른다', '금액합계를 넘는 송장은 솔라나 프로그램이 거절합니다.'],
  [130.6, 136.4, '남긴다', '한 회사의 입금이 만기를 넘겼습니다.'],
  [136.4, 142.6, '남긴다', '연체는 늦게 낸 회사와 그 배에만 남습니다.'],
  [142.6, 153.0, '보인다', '누구나 배와 돈 낼 회사의 결제 이력을 봅니다.'],
];
const S0 = 1.2, WX = 490, WY = 540;
const camOf = (r) => (r ? { x: r[0] + r[2] / 2, y: r[1] + r[3] / 2, z: Math.min(2.0, 880 / (r[2] * S0), 960 / (r[3] * S0)) } : { x: 195, y: 422, z: 1 });

// ── 화면 만들기 ──
const pics = $('#pics');
PICS.forEach((p, i) => { const d = document.createElement('div'); d.className = 'pic'; d.id = 'pic' + i;
  d.innerHTML = IMG[p.art] ? `<img src="${IMG[p.art]}">` : `<svg viewBox="0 0 1920 1080" preserveAspectRatio="xMidYMid slice">${ART[p.art]()}</svg>`; pics.appendChild(d); });
const phone = $('#phone');
[...new Set(KF.map((k) => k[1]))].forEach((n) => { const im = document.createElement('img'); im.id = 'im_' + n; im.src = 'caps/' + n + '.jpg'; phone.appendChild(im); });
$('#bars').innerHTML = VERBS.map(() => '<i></i>').join('');
const bars = [...document.querySelectorAll('#bars i')];
const imgs = [...phone.querySelectorAll('img')];
const txt = (el, s) => { if (el.dataset.s !== s) { el.dataset.s = s; el.innerHTML = s; } };
const show = (el, on) => { el.style.display = on ? 'block' : 'none'; };

window.DUR = 171.0;
window.seek = (t) => {
  // 그림 장면
  let cur = -1; PICS.forEach((p, i) => { if (t >= p.a && t < p.b) cur = i; });
  PICS.forEach((p, i) => {
    const el = $('#pic' + i); const prev = cur >= 0 && i === cur - 1 && PICS[cur].fade && t - PICS[cur].a < PICS[cur].fade && Math.abs(PICS[cur].a - p.b) < 0.01;
    if (i !== cur && !prev) { el.style.display = 'none'; return; }
    const q = cl((t - p.a) / (p.b - p.a), 0, 1.2), dir = i % 2 ? 1 : -1;
    el.style.display = 'block'; el.style.zIndex = i === cur ? 2 : 1;
    el.style.opacity = i === cur && p.fade ? cl((t - p.a) / p.fade) : 1;
    el.style.transform = `translate(${(dir * (q - 0.5) * 46).toFixed(2)}px,0) scale(${(1.12 - 0.07 * q).toFixed(4)})`;
  });
  const p = cur >= 0 ? PICS[cur] : null;
  const io = p ? Math.min(cl((t - p.a - 0.25) / 0.3), cl((p.b - t) / 0.2)) : 0;
  txt($('#sub'), p && p.sub ? p.sub.map((s) => `<span>${s}</span>`).join('<br>') : ''); $('#sub').style.opacity = io; $('#sub').style.transform = `translateY(${(1 - eo(io)) * 18}px)`;
  txt($('#who'), p && p.who ? '<span>선용품 업체 대표의 말, 가상 인물</span>' : ''); $('#who').style.opacity = io;
  $('#who').style.bottom = p && p.sub && p.sub.length > 1 ? '336px' : '228px';
  txt($('#place'), p && p.place ? `<span>${p.place}</span>` : ''); $('#place').style.opacity = p ? cl((t - p.a) / 0.12) : 0;
  $('#place').style.transform = p ? `translateX(${(1 - eo(cl((t - p.a) / 0.35))) * -60}px)` : '';
  txt($('#note'), p && p.note ? `<span>${p.note}</span>` : ''); $('#note').style.opacity = io;
  txt($('#tag'), p ? `<span>${IMG[p.art] ? '연출 장면, AI 생성 이미지' : '연출 장면'}</span>` : '');
  txt($('#slot'), p && !IMG[p.art] ? `<span>그림 자리 ${p.art}, ${SLOT[p.art]}</span>` : '');

  // 은행의 세 질문
  const inQ = t >= QS.a && t < QS.b; show($('#qs'), inQ);
  if (inQ) { $('#qs').style.opacity = Math.min(cl((t - QS.a) / 0.3), cl((QS.b - t) / 0.3));
    document.querySelectorAll('#qs .q').forEach((el, i) => { const e = eo(cl((t - QS.at[i]) / 0.45)); el.style.opacity = cl((t - QS.at[i]) / 0.2); el.style.transform = `translateX(${(1 - e) * 80}px)`; }); }

  // 이름 장면
  const tt = TTL.find((x) => t >= x.a && t < x.b); show($('#ttl'), !!tt);
  if (tt) { const u = t - tt.a; $('#ttl').style.opacity = Math.min(cl(u / 0.3), tt.b >= DUR ? 1 : cl((tt.b - t) / 0.3));
    txt($('#ttl .l1'), tt.l1); txt($('#ttl .l2'), tt.l2); txt($('#ttl .l3'), tt.l3);
    const st = (sel, d) => { const e = eo(cl((u - d) / 0.6)); const el = $(sel); el.style.opacity = cl((u - d) / 0.3); el.style.transform = `translateY(${(1 - e) * 40}px)`; };
    st('#ttl .mark', 0.2); st('#ttl .hj', 0.7); st('#ttl .l1', 1.1); st('#ttl .l2', 1.6); st('#ttl .l3', 2.2); }

  // 앱
  const inA = t >= A0 && t < A1; show($('#app'), inA);
  if (!inA) return;
  $('#app').style.opacity = Math.min(cl((t - A0) / 0.3), cl((A1 - t) / 0.3));
  let k = 0; KF.forEach((x, i) => { if (t >= x[0]) k = i; });
  const [kt, kn, ktr] = KF[k], pn = k > 0 ? KF[k - 1][1] : null;
  const dur = { cut: 0.16, scroll: 0.42, push: 0.5 }[ktr], e = eio(cl((t - kt) / dur));
  imgs.forEach((im) => { im.style.display = 'none'; });
  const ci = $('#im_' + kn); ci.style.display = 'block'; ci.style.zIndex = 2;
  if (e < 1 && pn && pn !== kn) { const pi = $('#im_' + pn); pi.style.display = 'block'; pi.style.zIndex = 1;
    if (ktr === 'cut') { ci.style.opacity = e; ci.style.transform = ''; pi.style.opacity = 1; pi.style.transform = ''; }
    if (ktr === 'scroll') { ci.style.opacity = e; ci.style.transform = `translateY(${(1 - e) * 90}px)`; pi.style.opacity = 1 - e; pi.style.transform = `translateY(${-e * 90}px)`; }
    if (ktr === 'push') { ci.style.opacity = 1; ci.style.transform = `translateX(${(1 - e) * 390}px)`; pi.style.opacity = 1; pi.style.transform = `translateX(${-e * 120}px)`; }
  } else { ci.style.opacity = 1; ci.style.transform = ''; }
  // 카메라
  let c = 0; CAM.forEach((x, i) => { if (t >= x[0]) c = i; });
  const to = camOf(CAM[c][1]), from = c > 0 ? camOf(CAM[c - 1][1]) : to, cp = eio(cl((t - CAM[c][0]) / 0.9));
  const cx = lerp(from.x, to.x, cp), cy = lerp(from.y, to.y, cp), z = lerp(from.z, to.z, cp), S = S0 * z;
  const inY = (1 - eo(cl((t - A0) / 0.8))) * 1100 + eio(cl((t - (A1 - 0.6)) / 0.6)) * 1100;
  $('#stage').style.transform = `translate(${(WX - cx * S).toFixed(2)}px,${(WY - cy * S + inY).toFixed(2)}px) scale(${S.toFixed(4)})`;
  // 누름 표시
  const ring = $('#ring'); ring.style.display = 'none';
  TAPS.forEach(([tt2, im, key]) => { const d = t - tt2; if (d > -0.6 && d < 0.28) { const r = T(im, key); ring.style.display = 'block';
    ring.style.left = r[0] + r[2] / 2 + 'px'; ring.style.top = r[1] + r[3] / 2 + 'px';
    ring.style.opacity = d < 0 ? cl((d + 0.6) / 0.2) : 1 - d / 0.28; ring.style.transform = `scale(${d < 0 ? lerp(2.4, 1, eo(cl((d + 0.6) / 0.45))) : lerp(1, 0.6, cl(d / 0.12))})`; } });
  // 동사와 한 줄
  const h = CH.find((x) => t >= x[0] && t < x[1]) || CH[CH.length - 1];
  const vs = CH.filter((x) => x[2] === h[2]), va = vs[0][0], vb = vs[vs.length - 1][1];
  txt($('#verb'), h[2] || '알제'); const ve = eo(cl((t - va) / 0.5));
  $('#verb').style.opacity = Math.min(cl((t - va) / 0.25), cl((vb - t) / 0.2)); $('#verb').style.transform = `translateY(${(1 - ve) * 70}px)`;
  txt($('#cap'), h[3]); const ce = eo(cl((t - h[0] - 0.15) / 0.5));
  $('#cap').style.opacity = Math.min(cl((t - h[0] - 0.15) / 0.25), cl((h[1] - t) / 0.2)); $('#cap').style.transform = `translateY(${(1 - ce) * 30}px)`;
  const vi = VERBS.indexOf(h[2]); bars.forEach((b, i) => { b.className = i <= vi ? 'on' : ''; });
};
window.ready = Promise.all([document.fonts.ready, ...[...document.images].map((im) => im.decode().catch(() => {}))]).then(() => document.fonts.load('800 100px Pretendard', '알제 斡濟'));
