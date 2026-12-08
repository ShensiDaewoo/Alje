// 알제 영상 3판. 차분한 상업 광고 톤: 흔들림, 번쩍임, 튀는 글자, 도장이 없다. 장면은 겹쳐 녹이고(0.9초), 글은 천천히 떠오른다.
// 모든 움직임은 seek(t) 안에서 시간으로만 계산한다. 장면 목록은 SCENES(demo.js, pitch.js)가 준다.
const $ = (s, r = document) => r.querySelector(s);
const cl = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const lerp = (a, b, p) => a + (b - a) * p;
const ease = (x) => { x = cl(x); return x * x * (3 - 2 * x); };            // 부드럽게 들고 난다
const out = (x) => { x = cl(x); return 1 - Math.pow(1 - x, 3); };           // 천천히 멈춘다
const M = window.META || {}, IMG = window.IMGS || {}, CRED = window.CRED || {};
const S = window.SCENES, F = 0.9, CUES = [];
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
const br = (s) => (Array.isArray(s) ? s : [s]).map(esc).join('<br>');
const root = $('#scs');
const WM = '../app/web/public/brand/wordmark.png';

// ── 장면 만들기 ──
S.forEach((s, i) => { const d = document.createElement('div'); d.className = 'sc ' + ({ photo: 'ph', card: 'cd', nums: 'cd nm', list: 'cd ls', app: 'ap', end: 'cd en' }[s.type]); d.id = 'sc' + i; s.el = d;
  if (s.type === 'photo') d.innerHTML = `<img src="${IMG[s.art]}"><div class="tone"></div><div class="gr"></div><div class="tx">${s.k ? `<div class="k fd">${esc(s.k)}</div>` : ''}${(s.lines || []).map((l) => `<div class="l fd">${esc(l)}</div>`).join('')}${s.n ? `<div class="n fd">${esc(s.n)}</div>` : ''}</div><div class="tg">${s.tag || '자료 사진'}</div><div class="cr">${CRED[s.art] ? '사진: ' + esc(CRED[s.art]) : ''}</div>`;
  if (s.type === 'card') d.innerHTML = `<div class="mid">${s.wm ? `<img class="wm fd" src="${WM}">` : '<div class="bar fd"></div>'}${(s.lines || []).map((l) => `<div class="l fd">${esc(l)}</div>`).join('')}${s.s ? `<div class="s fd">${br(s.s)}</div>` : ''}${s.q ? `<div class="q fd">${br(s.q)}</div>` : ''}</div>`;
  if (s.type === 'nums') d.innerHTML = `<div class="h fd">${esc(s.h)}</div><div class="rows">${s.rows.map((r) => `<div class="r fd"><b>${esc(r[0])}</b><span>${esc(r[1])}<small>${esc(r[2])}</small></span></div>`).join('')}</div><div class="f fd">${esc(s.f || '')}</div>`;
  if (s.type === 'list') d.innerHTML = `<div class="bar fd"></div><div class="h fd">${br(s.h)}</div><div class="rows">${s.rows.map((r) => `<div class="r fd"><b>${br(r[0])}</b><span>${br(r[1])}</span></div>`).join('')}</div><div class="f fd">${esc(s.f || '')}</div>`;
  if (s.type === 'end') d.innerHTML = `<div class="mid"><img class="wm fd" src="${WM}"><div class="l fd">${esc(s.l)}</div></div><div class="d fd">${br(s.d)}</div>`;
  if (s.type === 'app') { d.innerHTML = `<div id="stage"><div id="phone"></div><div id="ringclip"><div id="ring"></div></div><div id="bezel"></div><div id="tap"></div></div>
    <div id="col"><div id="prog">${s.ch.map(() => '<i></i>').join('')}</div><div id="vb"></div><div id="hl"></div><div id="sb"></div><div id="crop"><img></div></div>
    <div id="disc">${br(s.disc)}</div><div id="say"><div class="mid"><div class="bar"></div><div class="l"></div><div class="s"></div></div></div>`;
    const ph = $('#phone', d); [...new Set(s.kf.map((k) => k[1]))].forEach((n) => { const im = document.createElement('img'); im.id = 'im_' + n; im.src = 'caps/' + n + '.jpg'; ph.appendChild(im); }); }
  root.appendChild(d);
  if (s.type !== 'app') CUES.push([s.a, s.type === 'photo' ? 'swell' : 'tone']);
  else { s.ch.forEach((c) => CUES.push([c.a, c.strong ? 'tone' : 'soft'])); s.taps.forEach((x) => CUES.push([x[0], 'tap'])); (s.say || []).forEach((x) => CUES.push([x.a, 'swell'])); } });
window.CUES = CUES.sort((a, b) => a[0] - b[0]);
window.DUR = S[S.length - 1].b;
const app = S.find((s) => s.type === 'app');
window.MARKS = { a0: app ? app.a : 0, a1: app ? app.b : 0, strong: app ? app.ch.filter((c) => c.strong).map((c) => c.a) : [] };
const T = (img, k) => { const r = M[img] && M[img].t[k]; if (!r) throw new Error('좌표 없음 ' + img + '.' + k); return r; };
const put = (el, key, html) => { if (el.dataset.s !== key) { el.dataset.s = key; el.innerHTML = html; } return el; };
// 글 한 덩이: d0 뒤에 16px 떠오르며 0.8초에 걸쳐 나타나고, 끝나기 0.6초 전에 사라진다
const rise = (el, t, a, b, d0, dy = 16) => { const i = out((t - a - d0) / 0.8), o = ease((t - (b - 0.6)) / 0.6); el.style.opacity = (i * (1 - o)).toFixed(3); el.style.transform = `translateY(${((1 - i) * dy).toFixed(2)}px)`; };

window.seek = (t) => {
  S.forEach((s, i) => { const nx = S[i + 1], vis = t >= s.a && t < (nx ? nx.a + F : s.b); s.el.style.display = vis ? 'block' : 'none'; if (!vis) return;
    s.el.style.zIndex = i + 1; s.el.style.opacity = i === 0 ? 1 : ease((t - s.a) / F).toFixed(3);
    const fds = s.el.querySelectorAll('.fd'); fds.forEach((el, j) => rise(el, t, s.a, nx ? nx.a + 0.3 : s.b - 0.6, 0.5 + j * (s.gap || 0.45)));
    if (s.type === 'photo') { const q = (t - s.a) / (s.b - s.a + F), im = $('img', s.el), dir = s.dir || 1;
      im.style.transform = `scale(${(1.05 + 0.055 * q).toFixed(4)}) translate(${(dir * (q - 0.5) * 22).toFixed(2)}px,${((q - 0.5) * -8).toFixed(2)}px)`; if (s.pos) im.style.objectPosition = s.pos; if (s.lum) im.style.filter = `saturate(.78) contrast(1.05) brightness(${s.lum})`; }
    if (s.type === 'app') seekApp(s, t); });
  $('#black').style.opacity = Math.max(1 - ease(t / 0.8), ease((t - (window.DUR - 1.2)) / 1.2)).toFixed(3);
};

function seekApp(s, t) {
  const d = s.el, ch = s.ch.find((c) => t >= c.a && t < c.b) || s.ch[s.ch.length - 1], ci = s.ch.indexOf(ch);
  // 화면: 부드럽게 겹쳐 바뀐다
  let k = 0; s.kf.forEach((x, i) => { if (t >= x[0]) k = i; });
  const [kt, kn] = s.kf[k], pn = k > 0 ? s.kf[k - 1][1] : null, e = ease((t - kt) / 0.45);
  d.querySelectorAll('#phone img').forEach((im) => { im.style.display = 'none'; });
  const cur = $('#im_' + kn, d); cur.style.display = 'block'; cur.style.zIndex = 2; cur.style.opacity = pn && pn !== kn ? e : 1; cur.style.transform = pn && pn !== kn ? `translateY(${((1 - e) * 10).toFixed(2)}px)` : '';
  if (pn && pn !== kn && e < 1) { const pv = $('#im_' + pn, d); pv.style.display = 'block'; pv.style.zIndex = 1; pv.style.opacity = 1; pv.style.transform = ''; }
  // 휴대폰은 처음에 한 번 천천히 올라온다
  const en = out((t - s.a) / 1.4); $('#stage', d).style.transform = `translateY(${((1 - en) * 46).toFixed(2)}px) scale(1.1)`; $('#stage', d).style.opacity = ease((t - s.a) / 1.0);
  // 오른쪽 글
  d.querySelectorAll('#prog i').forEach((el, i) => { el.className = i <= ci ? 'on' : ''; });
  const vb = put($('#vb', d), 'v' + ci, esc(ch.v)), hl = put($('#hl', d), 'h' + ci, br(ch.h)), sb = put($('#sb', d), 's' + ci, br(ch.s || ''));
  const hlLines = Array.isArray(ch.h) ? ch.h.length : 1; sb.style.top = 240 + hlLines * 87 + 34 + 'px';
  rise(vb, t, ch.a, ch.b + 0.25, 0.15, 10); rise(hl, t, ch.a, ch.b + 0.25, 0.3); rise(sb, t, ch.a, ch.b + 0.25, 0.7);
  $('#prog', d).style.opacity = ease((t - s.a - 0.6) / 0.8);
  // 한 번에 한 조각만 크게 보인다. 휴대폰 안에서는 그 자리만 밝다
  const fo = s.foc.find((x) => t >= x[0] && t < x[1]), crop = $('#crop', d), ring = $('#ring', d); crop.style.display = 'none'; ring.style.display = 'none';
  if (fo) { const [fa, fb, im, r] = fo, top = 240 + hlLines * 87 + 34 + (ch.s ? (Array.isArray(ch.s) ? ch.s.length : 1) * 48 + 50 : 20), kk = Math.min(880 / r[2], (1000 - top) / r[3], 2.5), g = out((t - fa) / 0.7), o = ease((t - (fb - 0.4)) / 0.4), a = g * (1 - o);
    crop.style.display = 'block'; crop.style.top = top + 'px'; crop.style.width = r[2] + 'px'; crop.style.height = r[3] + 'px'; crop.style.opacity = a.toFixed(3);
    crop.style.transform = `translateY(${((1 - g) * 18).toFixed(2)}px) scale(${(kk * (0.975 + 0.025 * g)).toFixed(4)})`;
    const ci2 = $('#crop img', d); if (ci2.dataset.s !== im) { ci2.dataset.s = im; ci2.src = 'caps/' + im + '.jpg'; } ci2.style.transform = `translate(${-r[0]}px,${-r[1]}px)`;
    ring.style.display = 'block'; ring.style.left = r[0] - 3 + 'px'; ring.style.top = r[1] - 3 + 'px'; ring.style.width = r[2] + 1 + 'px'; ring.style.height = r[3] + 1 + 'px'; ring.style.opacity = a.toFixed(3); }
  // 누름: 옅은 원이 나타났다 살짝 눌리고 사라진다
  const tap = $('#tap', d); tap.style.display = 'none';
  s.taps.forEach(([tp, im, key]) => { const dd = t - tp; if (dd < -0.7 || dd > 0.5) return; const r = T(im, key);
    tap.style.display = 'block'; tap.style.left = r[0] + r[2] / 2 + 'px'; tap.style.top = r[1] + r[3] / 2 + 'px';
    tap.style.opacity = (dd < 0 ? ease((dd + 0.7) / 0.4) : 1 - ease(dd / 0.5)).toFixed(3); tap.style.transform = `scale(${(dd < 0 ? 1 : 1 - 0.18 * Math.sin(Math.PI * cl(dd / 0.3))).toFixed(3)})`; });
  // 큰 글 한 줄: 힘줄 곳 앞에서 화면을 비우고 한 문장만 보인다
  const sy = (s.say || []).find((x) => t >= x.a - 0.6 && t < x.b + 0.6), say = $('#say', d); say.style.display = sy ? 'block' : 'none';
  if (sy) { say.style.opacity = (ease((t - (sy.a - 0.6)) / 0.6) * (1 - ease((t - sy.b) / 0.6))).toFixed(3); put($('.l', say), 'y' + sy.a, br(sy.l)); put($('.s', say), 'z' + sy.a, br(sy.s || ''));
    rise($('.bar', say), t, sy.a, sy.b + 0.6, 0.1, 0); rise($('.l', say), t, sy.a, sy.b + 0.6, 0.25); rise($('.s', say), t, sy.a, sy.b + 0.6, 0.8); }
}
window.ready = Promise.all([document.fonts.ready, ...[...document.images].map((im) => im.decode().catch(() => {}))]).then(() => document.fonts.load('600 60px Pretendard', '알제'));
