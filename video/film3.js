// 알제 영상 4판. 앱 광고 톤: 장면은 색 띠가 쓸며 넘기고, 글은 줄마다 밀려 올라오고, 요소가 차례로 들어온다. 튀거나 흔들리지 않는다.
// 모든 움직임은 seek(t) 안에서 시간으로만 계산한다.
const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
const cl = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const lerp = (a, b, p) => a + (b - a) * p;
const ease = (x) => { x = cl(x); return x * x * (3 - 2 * x); };
const io = (x) => { x = cl(x); return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2; };
const out = (x) => 1 - Math.pow(1 - cl(x), 3);
const out5 = (x) => 1 - Math.pow(1 - cl(x), 5);
// cubic-bezier(.2,.7,.2,1): 앱 화면 전환의 감속 곡선(법칙 6)
const bz = (x) => { x = cl(x); let u = x; for (let i = 0; i < 6; i++) { const xu = 3 * (1 - u) * (1 - u) * u * 0.2 + 3 * (1 - u) * u * u * 0.2 + u * u * u - x, dx = 3 * (1 - u) * (1 - u) * 0.2 + 6 * (1 - u) * u * (0.2 - 0.2) + 3 * u * u * (1 - 0.2); if (Math.abs(dx) < 1e-6) break; u = cl(u - xu / dx); } return 3 * (1 - u) * (1 - u) * u * 0.7 + 3 * (1 - u) * u * u + u * u * u; };
const M = window.META || {}, IMG = window.IMGS || {}, CRED = window.CRED || {};
const S = window.SCENES, G = window.GULLS || [], CUES = [];
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
const br = (s) => (Array.isArray(s) ? s : [s]).map(esc).join('<br>');
const mk = (s, c = '') => (Array.isArray(s) ? s : [s]).map((l) => `<div class="mk ${c}"><span>${esc(l)}</span></div>`).join('');
const root = $('#scs'), WM = '../app/web/public/brand/wordmark_navy.png';
const SHIP = '<svg viewBox="0 0 120 54"><path d="M4 32h112l-12 18H16z" fill="#0B2A33"/><path d="M22 20h14v12H22zm16 0h14v12H38zm16-8h14v20H54zm16 8h12v12H70z" fill="#2BB5A0"/><path d="M86 8h14v24H86z" fill="#0B2A33"/><path d="M92 0h3v8h-3z" fill="#EA8CA4"/></svg>';
const WAVES = '<svg class="wv" viewBox="0 0 1920 1080"><path class="w1" fill="none" stroke="rgba(31,156,138,.32)" stroke-width="2"/><path class="w2" fill="none" stroke="rgba(62,151,201,.28)" stroke-width="2"/><path class="w3" fill="none" stroke="rgba(11,42,51,.1)" stroke-width="2"/></svg>';
const BLOBS = '<div class="bl b1" style="background:#9FE6D6"></div><div class="bl b2" style="background:#F7BECB"></div>';
const tlHtml = (tl) => `<div class="tl">${tl.mid ? `<div class="md">${esc(tl.mid)}</div>` : ''}<div class="ln${tl.dash ? ' ds' : ''}"></div><div class="fl"></div>${tl.nodes.map((n, i) => `<div class="nd${i === tl.nodes.length - 1 ? ' last' : ''}" style="left:${n[1] * 720}px"><i></i><span>${esc(n[0])}</span></div>`).join('')}${tl.ship ? SHIP : ''}</div>`;
const KIND = { photo: 'ph', ask: 'ph aq', sum: 'dk sm', brand: 'dk bd', app: 'ap', nums: 'dk nm', end: 'dk en', card: 'dk cx', list: 'dk ls' };
const nsz = (v, un) => Math.round(Math.min(190, 760 / (v.length + 0.45 * un.length)));

S.forEach((s, i) => { const d = document.createElement('div'); d.className = 'sc ' + KIND[s.type]; d.id = 'sc' + i; s.el = d; const cr = `<div class="tg">자료 사진</div><div class="cr">${CRED[s.art] ? '사진: ' + esc(CRED[s.art]) : ''}</div>`;
  if (s.type === 'photo') d.innerHTML = `${BLOBS}${WAVES}<div class="fr"><div class="kb"><img src="${IMG[s.art]}"></div></div><div class="tx">${s.k ? `<div class="k fd">${esc(s.k)}</div>` : ''}${s.big ? `<div class="big fd"><b>0</b><i>${esc(s.big[1])}</i></div>` : ''}${mk(s.lines, 'l')}${s.tl ? tlHtml(s.tl) : ''}${s.n ? `<div class="n fd2">${esc(s.n)}</div>` : ''}</div>${cr}`;
  if (s.type === 'ask') d.innerHTML = `${BLOBS}${WAVES}<div class="fr"><div class="kb"><img src="${IMG[s.art]}"></div></div><div class="tx"><div class="k fd">${esc(s.k)}</div>${mk(s.lines, 'l')}</div>${s.qs.map((q, j) => `<div class="rw" style="top:${345 + j * 212}px"><div class="q">${esc(q[0])}</div><div class="an">${esc(q[1])}</div></div>`).join('')}${cr}`;
  if (s.type === 'sum') d.innerHTML = `${BLOBS}${WAVES}${s.papers.map((p, j) => `<div class="pp" data-j="${j}"><b>${esc(p)}</b>${j === 1 ? '<img src="img/permit-sample.png">' : '<u></u>'}${j === 1 ? '<em></em>' : ''}</div>`).join('')}<div class="op" style="left:488px;top:400px">+</div><div class="op" style="left:848px;top:400px">+</div><div class="op" style="left:1238px;top:400px">=</div>
    <div class="rc"><h5>채권 기록<small>솔라나</small></h5>${s.rec.map((r, j) => `<p>${esc(r)}<i style="width:${[210, 150, 180, 120][j]}px"></i></p>`).join('')}</div><div class="hl">${mk(s.lines)}</div>`;
  if (s.type === 'brand') d.innerHTML = `${BLOBS}${WAVES}<img class="wm" src="${WM}"><div class="hl">${mk(s.l)}</div><div class="vs">${s.vs.map((v, j) => `<span class="${j > 3 ? 'r' : ''}"><i>${j + 1}</i>${esc(v)}</span>`).join('')}</div><div class="sb fd2">${esc(s.s)}</div>`;
  if (s.type === 'nums') d.innerHTML = `${BLOBS}${WAVES}<div class="h">${mk(s.h)}</div><div class="cs">${s.rows.map((r) => `<div class="c"><b style="font-size:${nsz(r[1], r[2])}px"><span>0</span><small>${esc(r[2])}</small></b><u></u><span>${esc(r[0])}</span></div>`).join('')}</div><div class="f fd2">${esc(s.f || '')}</div>`;
  if (s.type === 'card') { if (s.pink) d.classList.add('pk'); d.innerHTML = `${s.pink ? '' : BLOBS + WAVES}<div class="mid">${s.wm ? `<img class="wm2 fd" src="${WM}">` : ''}${s.chip ? `<div class="chip fd">${esc(s.chip)}</div>` : ''}<div class="l">${mk(s.lines)}</div>${s.s ? `<div class="s fd2">${br(s.s)}</div>` : ''}${s.q ? `<div class="q fd2">${br(s.q)}</div>` : ''}</div>`; }
  if (s.type === 'list') d.innerHTML = `${BLOBS}${WAVES}<div class="h">${mk(s.h)}</div><div class="rows">${s.rows.map((r, j) => `<div class="r"><i>${j + 1}</i><b>${br(r[0])}</b><span>${br(r[1])}</span></div>`).join('')}</div><div class="f fd2">${esc(s.f || '')}</div>`;
  if (s.type === 'end') d.innerHTML = `${BLOBS}${WAVES}<img class="wm" src="${WM}"><div class="l">${mk(s.l)}</div><div class="p fd2">${esc(s.p || '')}</div><div class="d fd2">${br(s.d)}</div>`;
  if (s.type === 'app') { d.innerHTML = `${BLOBS}${WAVES}<div id="persp"><div id="stage"><div id="phone"></div><div id="ringclip"><div id="ring"></div></div><div id="bezel"></div><div id="tap"></div></div></div>
    <div id="col"><div id="no"></div><div id="vb"></div><div id="hl"></div><div id="sb"></div></div><div id="crop"><img></div>
    <div id="rail"><div class="ln"></div><div class="fl"></div>${s.ch.map((c, j) => `<div class="st" style="left:${(j / (s.ch.length - 1)) * 1580}px"><i></i><span>${j + 1} ${esc(c.v)}</span></div>`).join('')}${SHIP}</div>
    <div id="disc">${br(s.disc)}</div><div id="say"><div class="mid"><div class="l"></div><div class="s"></div></div></div>`;
    const ph = $('#phone', d); [...new Set(s.kf.map((k) => k[1]))].forEach((n) => { const im = document.createElement('img'); im.id = 'im_' + n; im.src = 'caps/' + n + '.jpg'; ph.appendChild(im); });
    const pr = document.createElement('div'); pr.id = 'press'; pr.style.cssText = 'position:absolute;display:none;overflow:hidden;z-index:4;border-radius:14px;transform-origin:50% 50%';
    pr.innerHTML = '<img style="position:absolute;left:0;top:0;width:390px;height:844px;display:block"><b style="position:absolute;inset:0;background:#0B2A33;opacity:0"></b><i style="position:absolute;border-radius:50%;background:rgba(255,255,255,.4)"></i>'; ph.appendChild(pr);
    const tp = $('#tap', d); tp.style.width = '50px'; tp.style.height = '50px'; tp.style.margin = '-25px 0 0 -25px'; tp.style.background = 'rgba(255,255,255,.42)'; tp.style.border = '2px solid rgba(255,255,255,.95)'; tp.style.boxShadow = '0 8px 20px rgba(11,42,51,.28)'; }
  root.appendChild(d);
  if (i > 0) CUES.push([s.a, 'wipe']);
  if (s.big) CUES.push([s.a + 0.5, 'count']);
  if (s.type === 'ask') s.qs.forEach((q, j) => { CUES.push([s.a + 0.9 + j * 1.1, 'pop']); CUES.push([s.a + 1.4 + j * 1.1, 'ok']); });
  if (s.type === 'sum') { [0.3, 0.5, 0.7].forEach((x) => CUES.push([s.a + x, 'pop'])); CUES.push([s.a + 1.9, 'ok']); }
  if (s.type === 'nums') s.rows.forEach((r, j) => CUES.push([s.a + 0.5 + j * 0.35, 'count']));
  if (s.type === 'list') s.rows.forEach((r, j) => CUES.push([s.a + 0.7 + j * 0.5, 'pop']));
  if (s.type === 'app') { s.ch.forEach((c, j) => { if (j) CUES.push([c.a, 'step']); }); s.taps.forEach((x) => CUES.push([x[0], 'tap'])); s.foc.forEach((x) => CUES.push([x[0], 'pop'])); s.say.forEach((x) => { CUES.push([x.a, 'wipe']); CUES.push([x.b, 'wipe']); }); s.ok.forEach((x) => CUES.push([x, 'ok'])); s.no.forEach((x) => CUES.push([x, 'no'])); } });
window.CUES = CUES.sort((a, b) => a[0] - b[0]);
window.DUR = S[S.length - 1].b;
const app = S.find((s) => s.type === 'app');
window.MARKS = { app: [app.a, app.b], say: app.say.map((x) => [x.a, x.b]), starts: S.map((s) => s.a), end: S[S.length - 1].a, last: S[S.length - 2].a, lv1: window.LV1 === undefined ? 9.6 : window.LV1, lv2: window.LV2 === undefined ? app.a : window.LV2 };
const T = (img, k) => { const r = M[img] && M[img].t[k]; if (!r) throw new Error('좌표 없음 ' + img + '.' + k); return r; };
const put = (el, key, html) => { if (el.dataset.s !== key) { el.dataset.s = key; el.innerHTML = html; } return el; };
// 줄이 가림막 아래에서 밀려 올라온다. 나갈 때는 짧게 사라진다
const lines = (els, t, a, b, d0 = 0.25, gap = 0.12) => els.forEach((el, j) => { const i = out5((t - a - d0 - j * gap) / 0.7), o = ease((t - (b - 0.3)) / 0.3); el.firstChild.style.transform = `translateY(${((1 - i) * 108).toFixed(2)}%)`; el.style.opacity = (1 - o).toFixed(3); });
const rise = (el, t, a, b, d0, dy = 22) => { const i = out((t - a - d0) / 0.55), o = ease((t - (b - 0.3)) / 0.3); el.style.opacity = (i * (1 - o)).toFixed(3); el.style.transform = `translateY(${((1 - i) * dy).toFixed(2)}px)`; };
const wave = (el, t, y0, amp, len, sp) => { let d = ''; for (let x = 0; x <= 1920; x += 48) d += (x ? 'L' : 'M') + x + ' ' + (y0 + Math.sin(x / len + t * sp) * amp + Math.sin(x / (len * 0.37) - t * sp * 1.6) * amp * 0.3).toFixed(1); el.setAttribute('d', d); };
const bg = (d, t) => { const w = $('.wv', d); if (w) { wave($('.w1', w), t, 880, 16, 170, 0.9); wave($('.w2', w), t, 925, 12, 130, -0.7); wave($('.w3', w), t, 965, 9, 100, 1.2); }
  const b1 = $('.b1', d), b2 = $('.b2', d); if (b1) { b1.style.left = 150 + Math.sin(t * 0.21) * 240 + 'px'; b1.style.top = -260 + Math.cos(t * 0.17) * 160 + 'px'; b2.style.left = 1100 + Math.cos(t * 0.19) * 260 + 'px'; b2.style.top = 420 + Math.sin(t * 0.23) * 180 + 'px'; } };
const count = (el, to, p) => { const s = String(to), dec = (s.split('.')[1] || '').length, n = parseFloat(s.replace(/,/g, '')) * out(p); let v = n.toFixed(dec); if (s.includes(',')) v = v.replace(/\B(?=(\d{3})+(?!\d))/g, ','); if (el.textContent !== v) el.textContent = v; };
const NS = 'http://www.w3.org/2000/svg', gl = $('#gulls');
const gp = G.map((g) => Array.from({ length: g[6] }, () => { const p = document.createElementNS(NS, 'path'); p.setAttribute('fill', 'none'); p.setAttribute('stroke', '#0B2A33'); p.setAttribute('stroke-linecap', 'round'); p.setAttribute('stroke-linejoin', 'round'); gl.appendChild(p); return p; }));
const gulls = (t) => G.forEach((g, gi) => { const [a, b, x0, y0, x1, y1, n, sz] = g, on = t >= a && t <= b; gp[gi].forEach((p, k) => { p.style.display = on ? 'block' : 'none'; if (!on) return;
  const q = (t - a) / (b - a), ph = k * 1.7 + gi, x = lerp(x0, x1, q) - k * 62 * Math.sign(x1 - x0) + Math.sin(ph * 3) * 26, y = lerp(y0, y1, q) + ((k * 37) % 70) - 20 + Math.sin(t * 1.3 + ph) * 12, w = 26 * sz * (1 - k * 0.07), f = Math.sin(t * 6.4 + ph * 2), h = w * (0.2 + 0.62 * f), tip = w * 0.36 * f;
  p.setAttribute('d', `M${(x - w).toFixed(1)} ${(y - tip).toFixed(1)}Q${(x - w * 0.5).toFixed(1)} ${(y - h - w * 0.3).toFixed(1)} ${x.toFixed(1)} ${y.toFixed(1)}Q${(x + w * 0.5).toFixed(1)} ${(y - h - w * 0.3).toFixed(1)} ${(x + w).toFixed(1)} ${(y - tip).toFixed(1)}`);
  p.setAttribute('stroke-width', (3.2 * sz).toFixed(1)); p.style.opacity = (0.72 * ease(q / 0.12) * (1 - ease((q - 0.88) / 0.12))).toFixed(3); }); });

const PUSH = 0.6, WIPE = 0.38;
window.seek = (t) => {
  S.forEach((s, i) => { const nx = S[i + 1], end = nx ? nx.a + (nx.tr === 'push' ? PUSH : 0) : s.b, vis = t >= s.a && t < end; s.el.style.display = vis ? 'block' : 'none'; if (!vis) return;
    const d = s.el, b = nx ? nx.a : s.b - 0.9, u = t - s.a; d.style.zIndex = i + 1; let tf = '';
    if (s.tr === 'push' && u < PUSH) tf = `translateX(${((1 - io(u / PUSH)) * 1920).toFixed(1)}px)`;
    if (nx && nx.tr === 'push' && t >= nx.a) tf = `translateX(${(-io((t - nx.a) / PUSH) * 560).toFixed(1)}px)`;
    d.style.transform = tf;
    lines($$('.mk', d), t, s.a, b, s.type === 'ask' ? 0.3 : s.big ? 0.75 : 0.3);
    $$('.fd', d).forEach((el, j) => rise(el, t, s.a, b, 0.2 + j * 0.12)); $$('.fd2', d).forEach((el, j) => rise(el, t, s.a, b, 1.3 + j * 0.2, 14));
    bg(d, t);
    if (s.type === 'photo' || s.type === 'ask') { const q = u / (s.b - s.a + PUSH), kb = $('.kb', d), dir = s.dir || 1; kb.style.transform = `scale(${(1.1 + 0.12 * q).toFixed(4)}) translate(${(dir * (q - 0.5) * 44).toFixed(2)}px,${((q - 0.5) * -16).toFixed(2)}px)`; const fr = $('.fr', d), fg = out5((u - 0.1) / 1.0), fo = 1 - ease((t - (b - 0.25)) / 0.25); fr.style.opacity = (s.tr === 'push' ? 1 : cl(u / 0.3)) * (nx && nx.tr === 'push' ? 1 : fo); fr.style.transform = `translateX(${((1 - fg) * (s.type === 'ask' ? -160 : 160)).toFixed(1)}px) scale(${(0.94 + 0.06 * fg).toFixed(4)}) rotate(${((1 - fg) * (s.type === 'ask' ? -3 : 3)).toFixed(2)}deg)`; if (s.pos) $('img', kb).style.objectPosition = s.pos; }
    if (s.big) count($('.big b', d), s.big[0], (u - 0.5) / 1.1);
    if (s.tl) { const tl = s.tl, el = $('.tl', d), p = io((u - tl.d0) / tl.dur), o = ease((t - (b - 0.3)) / 0.3); el.style.opacity = (ease((u - tl.d0 + 0.5) / 0.4) * (1 - o)).toFixed(3); $('.fl', el).style.transform = `scaleX(${p.toFixed(4)})`;
      $$('.nd', el).forEach((n, j) => { const g = out((p - tl.nodes[j][1] + 0.04) / 0.1); n.style.opacity = g.toFixed(3); n.style.transform = `scale(${(0.6 + 0.4 * g).toFixed(3)})`; }); const sh = $('svg', el); if (sh) sh.style.transform = `translate(${(p * 720).toFixed(1)}px,${(Math.sin(t * 2.6) * 2).toFixed(1)}px)`; const md = $('.md', el); if (md) md.style.opacity = ease((p - 0.35) / 0.2).toFixed(3); }
    if (s.type === 'ask') $$('.rw', d).forEach((r, j) => { const o = 1 - ease((t - (b - 0.3)) / 0.3), g = out((u - 0.9 - j * 1.1) / 0.5), h = out((u - 1.4 - j * 1.1) / 0.5), q = $('.q', r), an = $('.an', r);
      q.style.opacity = (g * o).toFixed(3); q.style.transform = `translate(${((1 - g) * -40).toFixed(1)}px,${((1 - g) * 24).toFixed(1)}px)`; an.style.opacity = (h * o).toFixed(3); an.style.transform = `translateX(${((1 - h) * 90).toFixed(1)}px)`; });
    if (s.type === 'sum') { const o = 1 - ease((t - (b - 0.3)) / 0.3); $$('.pp', d).forEach((p, j) => { const g = out5((u - 0.3 - j * 0.2) / 0.8), x = [310, 670, 1040][j], fx = [-500, 670, 2300][j], fy = [300, 1400, 200][j], r0 = [-24, 14, 20][j], r1 = [-4, 2.5, -3][j];
        p.style.left = lerp(fx, x, g).toFixed(1) + 'px'; p.style.top = (lerp(fy, 400, g) + Math.sin(t * 1.4 + j * 2) * 7).toFixed(1) + 'px'; p.style.transform = `rotate(${lerp(r0, r1, g).toFixed(2)}deg)`; p.style.opacity = o.toFixed(3); });
      $$('.op', d).forEach((p, j) => { const g = out((u - [0.9, 1.1, 1.6][j]) / 0.4); p.style.opacity = (g * o).toFixed(3); p.style.transform = `scale(${(0.5 + 0.5 * g).toFixed(3)})`; });
      const rc = $('.rc', d), g = out5((u - 1.9) / 0.8); rc.style.opacity = (g * o).toFixed(3); rc.style.transform = `translateX(${((1 - g) * 120).toFixed(1)}px) scale(${(0.9 + 0.1 * g).toFixed(3)})`; $$('.rc p i', d).forEach((el, j) => { el.style.transform = `scaleX(${out((u - 2.3 - j * 0.16) / 0.6).toFixed(3)})`; });
      lines($$('.hl .mk', d), t, s.a, b, 2.3); }
    if (s.type === 'brand' || s.type === 'end') { const wm = $('.wm', d), g = out5((u - 0.15) / 0.9), o = s.type === 'brand' ? 1 - ease((t - (b - 0.3)) / 0.3) : 1; wm.style.opacity = (ease((u - 0.1) / 0.4) * o).toFixed(3); wm.style.transform = `translateX(-50%) scale(${(1.18 - 0.18 * g + u * 0.004).toFixed(4)})`;
      lines($$('.mk', d), t, s.a, b, 0.8);
      $$('.vs span', d).forEach((el, j) => { const h = out((u - 1.3 - j * 0.14) / 0.45); el.style.opacity = (h * o).toFixed(3); el.style.transform = `translateY(${((1 - h) * 26).toFixed(1)}px)`; }); }
    if (s.type === 'nums') $$('.c', d).forEach((c, j) => { const o = 1 - ease((t - (b - 0.3)) / 0.3), g = out((u - 0.4 - j * 0.35) / 0.6); c.style.opacity = (g * o).toFixed(3); c.style.transform = `translateY(${((1 - g) * 60).toFixed(1)}px)`; count($('b span', c), s.rows[j][1], (u - 0.5 - j * 0.35) / 1.2); $('u', c).style.transform = `scaleX(${out((u - 0.7 - j * 0.35) / 1.3).toFixed(3)})`; });
    if (s.type === 'list') $$('.r', d).forEach((r, j) => { const o = 1 - ease((t - (b - 0.3)) / 0.3), g = out5((u - 0.7 - j * 0.5) / 0.8); r.style.opacity = (cl((u - 0.7 - j * 0.5) / 0.25) * o).toFixed(3); r.style.transform = `translateX(${((1 - g) * 260).toFixed(1)}px)`; });
    if (s.type === 'app') seekApp(s, t); });
  // 색 띠가 쓸고 지나가며 장면을 바꾼다
  const wp = $('#wipe'); let w = -1, dir = 1; S.forEach((s, i) => { if (i && s.tr !== 'push' && Math.abs(t - s.a) < WIPE) { w = (t - s.a + WIPE) / (2 * WIPE); dir = i % 2 ? 1 : -1; } });
  wp.style.display = w < 0 ? 'none' : 'block'; if (w >= 0) { wp.style.transform = dir < 0 ? 'scaleX(-1)' : ''; const A = $('i.a', wp), B = $('i.b', wp); A.style.transform = `translateX(${lerp(-3200, 2240, io(w)).toFixed(1)}px) skewX(-14deg)`; B.style.transform = `translateX(${lerp(-3200, 2240, io(cl(w * 1.16 - 0.16))).toFixed(1)}px) skewX(-14deg)`; }
  gulls(t);
  $('#black').style.opacity = Math.max(1 - ease(t / 0.5), ease((t - (window.DUR - 1.0)) / 1.0)).toFixed(3);
};

function seekApp(s, t) {
  const d = s.el, ch = s.ch.find((c) => t >= c.a && t < c.b) || (t < s.ch[0].a ? s.ch[0] : [...s.ch].reverse().find((c) => t >= c.a)), ci = s.ch.indexOf(ch), u = t - s.a;
  d.style.setProperty('--acc', ch.acc || '#1F9C8A');
  // 화면 전환(법칙 9, 17, 19): 실제 앱처럼 0.3초 안에 끝난다. 다음 단계는 옆에서 밀고(앞 화면은 30%만 물러나며 어두워짐),
  // 결과는 아래에서 올라오고, 같은 화면의 값 바뀜은 짧게 바뀌고, 탭 이동은 거의 바로 바뀐다(법칙 20)
  let k = 0; s.kf.forEach((x, i) => { if (t >= x[0]) k = i; });
  const [kt, kn, ty0] = s.kf[k], pn = k > 0 ? s.kf[k - 1][1] : null, ty = ty0 || 'push', TD = { push: 0.3, up: 0.34, scroll: 0.48, in: 0.16, cut: 0.1 }[ty], e = bz((t - kt) / TD), mv = pn && pn !== kn && t - kt < TD;
  $$('#phone > img', d).forEach((im) => { im.style.display = 'none'; im.style.boxShadow = ''; im.style.filter = ''; });
  const cur = $('#im_' + kn, d); cur.style.display = 'block'; cur.style.zIndex = 2; cur.style.opacity = 1; cur.style.transform = '';
  if (mv) { const pv = $('#im_' + pn, d); pv.style.display = 'block'; pv.style.zIndex = 1; pv.style.opacity = 1; pv.style.transform = '';
    if (ty === 'push') { cur.style.transform = `translateX(${((1 - e) * 390).toFixed(1)}px)`; cur.style.boxShadow = `-14px 0 34px rgba(11,42,51,${(0.24 * (1 - e)).toFixed(3)})`; pv.style.transform = `translateX(${(-e * 117).toFixed(1)}px)`; pv.style.filter = `brightness(${(1 - 0.14 * e).toFixed(3)})`; }
    if (ty === 'up') { cur.style.transform = `translateY(${((1 - e) * 844).toFixed(1)}px)`; cur.style.boxShadow = `0 -16px 40px rgba(11,42,51,${(0.26 * (1 - e)).toFixed(3)})`; pv.style.transform = `scale(${(1 - 0.05 * e).toFixed(4)})`; pv.style.filter = `brightness(${(1 - 0.3 * e).toFixed(3)})`; }
    if (ty === 'scroll') { cur.style.transform = `translateY(${((1 - e) * 260).toFixed(1)}px)`; cur.style.opacity = cl(e * 1.5).toFixed(3); pv.style.transform = `translateY(${(-e * 260).toFixed(1)}px)`; pv.style.opacity = (1 - e).toFixed(3); }
    if (ty === 'in' || ty === 'cut') cur.style.opacity = cl((t - kt) / TD).toFixed(3); }
  // 휴대폰: 비스듬히 떠 있다. 가운데 큰 글이 지나갈 때 자리를 옮긴다
  const sy = s.say[0], side = sy ? io((t - sy.a) / (sy.b - sy.a)) : 0, en = out5(u / 1.2), sx = lerp(236, 1286, side), ry = lerp(9, -9, side) + Math.sin(t * 0.7) * 1.4, SC = 1.03;
  const st = $('#stage', d); st.style.left = sx + 'px'; // 누르면 휴대폰이 살짝 눌렸다 튀고(법칙 1, 5), 등록은 초록으로 커졌다 서고 거절은 옆으로 흔들린다(법칙 10)
  let bump = 0, shx = 0, glow = '';
  s.taps.forEach(([tp]) => { const x = t - tp; if (x >= 0 && x < 0.5) bump -= 0.007 * Math.exp(-x * 9) * Math.cos(x * 22); });
  (s.ok || []).forEach((tp) => { const x = t - tp; if (x >= 0 && x < 0.9) { bump += 0.018 * Math.exp(-x * 6) * Math.sin(x * 16 + 0.4); glow = `,0 0 0 ${(4 + 10 * out(x / 0.3)).toFixed(1)}px rgba(14,124,76,${(0.5 * (1 - ease(x / 0.9))).toFixed(3)})`; } });
  (s.no || []).forEach((tp) => { const x = t - tp; if (x >= 0 && x < 0.7) { shx = Math.sin(x * 52) * 16 * Math.exp(-x * 6.5); glow = `,0 0 0 ${(4 + 10 * out(x / 0.3)).toFixed(1)}px rgba(194,53,43,${(0.55 * (1 - ease(x / 0.7))).toFixed(3)})`; } });
  st.style.transform = `translate(${shx.toFixed(2)}px,${((1 - en) * 300 + Math.sin(t * 0.9) * 5).toFixed(2)}px) rotateY(${(ry + (1 - en) * 22).toFixed(2)}deg) rotateX(${((1 - en) * 10 + 1.5).toFixed(2)}deg) scale(${(SC * (1 + bump)).toFixed(4)})`;
  $('#bezel', d).style.boxShadow = '0 60px 110px rgba(11,42,51,.34),0 0 0 1.5px rgba(255,255,255,.5)' + glow; st.style.opacity = ease(u / 0.5);
  const col = $('#col', d), cx = side < 0.5 ? 800 : 150; col.style.left = cx + 'px'; const dc = $('#disc', d); dc.style.right = side < 0.5 ? '56px' : 'auto'; dc.style.left = side < 0.5 ? 'auto' : '150px'; dc.style.textAlign = side < 0.5 ? 'right' : 'left';
  // 글
  const hlN = Array.isArray(ch.h) ? ch.h.length : 1, sbN = ch.s ? (Array.isArray(ch.s) ? ch.s.length : 1) : 0, cb = ch.b;
  const no = put($('#no', d), 'n' + ci, String(ch.n)), vb = put($('#vb', d), 'v' + ci, `<i>${ch.n}</i>${esc(ch.v)}`), hl = put($('#hl', d), 'h' + ci, mk(ch.h)), sb = put($('#sb', d), 's' + ci, br(ch.s || ''));
  const inSay = sy && t >= sy.a - 0.1 && t < sy.b, c0 = ch.a;
  no.style.opacity = (ease((t - c0) / 0.6) * (1 - ease((t - (cb - 0.3)) / 0.3))).toFixed(3); no.style.transform = `translateX(${((1 - out((t - c0) / 1.2)) * 120 - (t - c0) * 4).toFixed(1)}px)`; no.style.left = side < 0.5 ? '' : 'auto';
  rise(vb, t, c0, cb, 0.1, 18); lines($$('.mk', hl), t, c0, cb, 0.2, 0.12); sb.style.top = 240 + hlN * 98 + 30 + 'px'; rise(sb, t, c0, cb, 0.7, 16);
  // 아래 뱃길: 배가 단계를 따라 간다
  const n = s.ch.length, pos = cl((ci + io((t - c0) / 0.9) - 1) / (n - 1), 0, 1) , ro = ease((u - 0.5) / 0.6); const rail = $('#rail', d); rail.style.opacity = ro.toFixed(3);
  const p0 = ci === 0 ? 0 : pos; $('.fl', rail).style.transform = `scaleX(${p0.toFixed(4)})`; $('svg', rail).style.transform = `translate(${(p0 * 1580).toFixed(1)}px,${(Math.sin(t * 2.4) * 2.2).toFixed(1)}px)`;
  $$('.st', rail).forEach((el, j) => { el.className = 'st' + (j <= ci ? ' on' : '') + (j === ci ? ' cur' : ''); });
  // 화면 한 조각이 휴대폰에서 튀어나와 커진다
  const fo = s.foc.find((x) => t >= x[0] && t < x[1]), crop = $('#crop', d), ring = $('#ring', d); crop.style.display = 'none'; ring.style.display = 'none';
  if (fo) { const [fa, fb, im, r] = fo, top = 240 + hlN * 98 + 30 + (sbN ? sbN * 51 + 40 : 16), kk = Math.min(900 / r[2], (950 - top) / r[3], 2.5), g = out5((t - fa) / 0.75), o = ease((t - (fb - 0.3)) / 0.3), a = cl((t - fa) / 0.2) * (1 - o);
    const x0 = sx + r[0] * SC, y0 = 56 - 13 + r[1] * SC, x = lerp(x0, cx, g), y = lerp(y0, top, g) + Math.sin(t * 1.1) * 3 * g, sc = lerp(SC, kk, g);
    crop.style.display = 'block'; crop.style.width = r[2] + 'px'; crop.style.height = r[3] + 'px'; crop.style.opacity = a.toFixed(3); crop.style.transform = `translate(${x.toFixed(1)}px,${y.toFixed(1)}px) scale(${sc.toFixed(4)})`; crop.style.borderRadius = (20 / sc * 1.4).toFixed(1) + 'px';
    const ci2 = $('#crop img', d); if (ci2.dataset.s !== im) { ci2.dataset.s = im; ci2.src = 'caps/' + im + '.jpg'; } ci2.style.transform = `translate(${-r[0]}px,${-r[1]}px)`;
    ring.style.display = 'block'; ring.style.left = r[0] - 3 + 'px'; ring.style.top = r[1] - 3 + 'px'; ring.style.width = r[2] + 'px'; ring.style.height = r[3] + 'px'; ring.style.opacity = a.toFixed(3); }
  // 누름(법칙 2, 6, 7, 13): 손가락은 앞 자리에서 곡선으로 와서, 누르기 전 살짝 들렸다가 눌린다.
  // 눌린 단추는 찌그러졌다 넘쳐 돌아오고(법칙 1, 5), 물결이 번진다(법칙 8). 화면은 0.2초 안에 답한다(법칙 17)
  const tap = $('#tap', d), pr = $('#press', d); tap.style.display = 'none'; pr.style.display = 'none';
  s.taps.forEach(([tp, im, key], ti) => { const dd = t - tp; if (dd < -0.5 || dd > 0.42) return; const r = T(im, key), ex = r[0] + r[2] / 2, ey = r[1] + r[3] / 2;
    const pv = ti > 0 && tp - s.taps[ti - 1][0] < 4 ? T(s.taps[ti - 1][1], s.taps[ti - 1][2]) : null, sx0 = pv ? pv[0] + pv[2] / 2 : ex + 110, sy0 = pv ? pv[1] + pv[3] / 2 : Math.min(900, ey + 230);
    const q = io((dd + 0.46) / 0.38), cx2 = (sx0 + ex) / 2 + (pv ? 0 : 40), cy2 = Math.min(sy0, ey) - 90, x = (1 - q) * (1 - q) * sx0 + 2 * q * (1 - q) * cx2 + q * q * ex, y = (1 - q) * (1 - q) * sy0 + 2 * q * (1 - q) * cy2 + q * q * ey;
    const lift = dd < 0 ? 1 + 0.12 * ease((dd + 0.14) / 0.12) : 0.8 + 0.2 * out(dd / 0.16);
    tap.style.display = 'block'; tap.style.left = x.toFixed(1) + 'px'; tap.style.top = y.toFixed(1) + 'px'; tap.style.opacity = (ease((dd + 0.5) / 0.14) * (1 - ease((dd - 0.14) / 0.26))).toFixed(3); tap.style.transform = `scale(${lift.toFixed(3)})`;
    const nk = s.kf.find((f) => f[0] > tp), lim = nk ? nk[0] - tp : 0.42; if (dd < 0 || dd >= lim) return;
    const p = dd < 0.07 ? out(dd / 0.07) : 0, rel = dd - 0.07, sc = dd < 0.07 ? 1 - 0.045 * p : 1 - 0.045 * Math.exp(-rel * 11) * Math.cos(rel * 24);
    pr.style.display = 'block'; pr.style.left = r[0] + 'px'; pr.style.top = r[1] + 'px'; pr.style.width = r[2] + 'px'; pr.style.height = r[3] + 'px'; pr.style.transform = `scale(${(sc * (dd < 0.07 ? 1 + 0.012 * p : 1)).toFixed(4)},${sc.toFixed(4)})`;
    const pim = $('img', pr); if (pim.dataset.s !== im) { pim.dataset.s = im; pim.src = 'caps/' + im + '.jpg'; } pim.style.display = 'block'; pim.style.transform = `translate(${-r[0]}px,${-r[1]}px)`;
    $('b', pr).style.opacity = (0.1 * (dd < 0.07 ? p : Math.exp(-rel * 9))).toFixed(3);
    const rr = Math.hypot(r[2], r[3]) * out(dd / 0.3), ri = $('i', pr); ri.style.left = (ex - r[0] - rr) + 'px'; ri.style.top = (ey - r[1] - rr) + 'px'; ri.style.width = ri.style.height = 2 * rr + 'px'; ri.style.opacity = (1 - ease(dd / 0.32)).toFixed(3); });
  // 가운데 큰 글: 분홍 판이 아래에서 올라와 화면을 덮고 위로 빠진다
  const say = $('#say', d), on = sy && t >= sy.a - 0.45 && t < sy.b + 0.45; say.style.display = on ? 'block' : 'none';
  if (on) { const i1 = io((t - (sy.a - 0.45)) / 0.55), o1 = io((t - (sy.b - 0.1)) / 0.55); say.style.transform = `translateY(${((1 - i1) * 100 - o1 * 100).toFixed(2)}%)`; put($('.l', say), 'y', mk(sy.l)); put($('.s', say), 'z', esc(sy.s || ''));
    lines($$('.l .mk', say), t, sy.a - 0.2, sy.b + 0.6, 0.1, 0.12); rise($('.s', say), t, sy.a - 0.2, sy.b + 0.6, 0.7, 14); }
}
window.ready = Promise.all([document.fonts.ready, ...[...document.images].map((im) => im.decode().catch(() => {}))]).then(() => document.fonts.load('600 60px Pretendard', '알제'));
