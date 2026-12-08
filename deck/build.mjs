// 프로젝트 소개서(PDF, 발표 장표 형태)를 굽는다.
//   node deck/build.mjs            → deck/알제_소개서.pdf
//   node deck/build.mjs --png      → 장마다 deck/.preview-NN.png 도 만든다
// 팀 이름과 링크는 deck/config.json에 적으면 표지와 마지막 장에 들어간다(없으면 그 줄을 비운다).
//   { "team": "팀 이름", "links": { "repo": "", "demo": "", "pitch": "", "live": "" } }
// 차트는 여기서 SVG로 그린다. 체류 시간은 deck/data/stay_hist.json(deck/stay_hist.py가 PORT-MIS 집계에서 만든다),
// 손실표는 docs/plan.md 6.2절(sim/results/pilot_v6.md 1-2절)의 숫자다.
import { readFileSync, writeFileSync, existsSync, unlinkSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const DIR = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const W = 1600, H = 900, FOOT = 84;

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const cfg = existsSync(join(DIR, 'config.json')) ? JSON.parse(readFileSync(join(DIR, 'config.json'), 'utf8')) : {};
const links = Object.entries({ repo: '저장소', demo: '데모 영상', pitch: '피칭 영상', live: '라이브 데모' })
  .filter(([k]) => cfg.links?.[k])
  .map(([k, label]) => `<tr><td>${label}</td><td style="word-break:break-all">${esc(cfg.links[k])}</td></tr>`);
const fmt = (n) => n.toLocaleString('en-US');

// 체류 시간 분포: 4시간 칸, 중앙값 선, 24시간 안의 칸은 진하게
function stayChart() {
  const d = JSON.parse(readFileSync(join(DIR, 'data/stay_hist.json'), 'utf8'));
  const cw = 1350, ch = 420, padL = 96, padB = 44, padT = 56;
  const plotW = cw - padL, plotH = ch - padB - padT;
  const yMax = 3500, n = d.bins.length, gap = 4, bw = plotW / n - gap;
  const x = (h) => padL + (h / d.top) * plotW;
  const y = (v) => padT + plotH - (v / yMax) * plotH;
  let s = `<svg class="chart" viewBox="0 0 ${cw} ${ch}" role="img" aria-label="부산항 외항선 체류 시간 분포. 중앙값 ${d.median}시간, 24시간 안에 떠난 배 ${d.within24}%">`;
  for (const v of [1000, 2000, 3000]) {
    s += `<line x1="${padL}" x2="${cw}" y1="${y(v)}" y2="${y(v)}" stroke="var(--rule)" stroke-width="1"/>`;
    s += `<text x="${padL - 14}" y="${y(v) + 6}" text-anchor="end" class="ax">${fmt(v)}</text>`;
  }
  d.bins.forEach((v, i) => {
    const h0 = i * d.bin_hours;
    const fill = h0 < 24 ? 'var(--fill)' : 'var(--fill-2)';
    s += `<rect x="${x(h0) + gap / 2}" y="${y(v)}" width="${bw}" height="${y(0) - y(v)}" fill="${fill}"/>`;
  });
  s += `<line x1="${padL}" x2="${cw}" y1="${y(0)}" y2="${y(0)}" stroke="var(--ink)" stroke-width="1.5"/>`;
  for (let h = 0; h <= d.top; h += 12) s += `<text x="${x(h)}" y="${ch - 10}" text-anchor="${h === d.top ? 'end' : 'middle'}" class="ax">${h}${h === d.top ? '시간' : ''}</text>`;
  s += `<line x1="${x(24)}" x2="${x(24)}" y1="${padT - 8}" y2="${y(0)}" stroke="var(--ink)" stroke-width="1.5" stroke-dasharray="4 5"/>`;
  s += `<text x="${x(24) + 14}" y="${padT + 14}" class="lbl"><tspan font-weight="700">${d.within24}%</tspan> 24시간 안에 떠남</text>`;
  s += `<line x1="${x(d.median)}" x2="${x(d.median)}" y1="${padT - 40}" y2="${y(0)}" stroke="var(--accent)" stroke-width="3"/>`;
  s += `<text x="${x(d.median) - 12}" y="${padT - 18}" text-anchor="end" class="lbl acc-t" font-weight="700">중앙값 ${d.median}시간</text>`;
  s += `<text x="${cw}" y="${padT - 18}" text-anchor="end" class="ax">입항 건수</text>`;
  return s + '</svg>';
}

// 손실 순서: 잃은 원금 막대, 후순위 6억 원 선, 넘친 몫은 선순위
function lossChart() {
  const rows = [
    ['그 밖의 채무자 1곳(한도 2%)', 0.48],
    ['공급업체 1곳의 채권이 전부 허위(5%)', 1.2],
    ['대형 채무자 1곳(10%)', 2.4],
    ['허위 1곳과 대형 1곳', 3.6],
    ['대형 채무자 2곳(20%)', 4.8],
    ['대형 채무자 3곳(30%)', 7.2],
  ];
  const cw = 1350, rowH = 72, top = 56, labW = 520, max = 8, plotW = cw - labW - 300;
  const ch = top + rows.length * rowH + 8;
  const x = (v) => labW + (v / max) * plotW;
  const won = (v) => (v < 1 ? `${Math.round(v * 10000).toLocaleString('en-US')}만 원` : `${v}억 원`);
  let s = `<svg class="chart" viewBox="0 0 ${cw} ${ch}" role="img" aria-label="전액 미지급 경우별 잃은 선지급 원금과 손실을 지는 순서">`;
  s += `<defs><pattern id="hatch" width="10" height="10" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="10" stroke="var(--ink)" stroke-width="3"/></pattern></defs>`;
  s += `<line x1="${x(6)}" x2="${x(6)}" y1="${top - 34}" y2="${ch}" stroke="var(--ink)" stroke-width="1.5" stroke-dasharray="4 5"/>`;
  s += `<text x="${x(6) - 12}" y="${top - 16}" text-anchor="end" class="lbl" style="font-size:20px;fill:var(--muted)">여기까지 후순위 6억 원이 집니다</text>`;
  s += `<text x="${x(6) + 12}" y="${top - 16}" class="lbl acc-t" style="font-size:20px">넘친 몫은 선순위</text>`;
  rows.forEach(([label, v], i) => {
    const cy = top + i * rowH + rowH / 2;
    const last = i === rows.length - 1;
    s += `<text x="0" y="${cy + 8}" class="row${last ? ' b' : ''}">${label}</text>`;
    const jr = Math.min(v, 6);
    s += `<rect x="${labW}" y="${cy - 19}" width="${x(jr) - labW}" height="38" fill="var(--fill)"/>`;
    if (v > 6) s += `<rect x="${x(6)}" y="${cy - 19}" width="${x(v) - x(6)}" height="38" fill="url(#hatch)" stroke="var(--ink)" stroke-width="1.5"/>`;
    s += `<rect x="${x(v) + 8}" y="${cy - 20}" width="${last ? 290 : 150}" height="40" fill="var(--paper)"/>`;
    s += `<text x="${x(v) + 16}" y="${cy + 8}" class="row b${last ? ' acc-t' : ''}">${won(v)}${last ? ', 선순위 1.2억 원' : ''}</text>`;
    if (!last) s += `<line x1="0" x2="${cw}" y1="${cy + rowH / 2}" y2="${cy + rowH / 2}" stroke="var(--rule)"/>`;
  });
  return s + '</svg>';
}

let html = readFileSync(join(DIR, 'deck.html'), 'utf8');
html = html.replace('<!--TEAM-->', cfg.team ? `, 팀 <b>${esc(cfg.team)}</b>` : '');
html = html.replace('<!--LINKS-->', links.length ? `<table class="links"><tbody>${links.join('')}</tbody></table>` : '');
// 장마다 도면 표제란: 이름, 장 제목, 자료 구분, 장 번호
{
  let k = 0;
  const total = (html.match(/<section class="s/g) || []).length;
  html = html.replace(/<section class="s([^"]*)" data-sheet="([^"]*)" data-kind="([^"]*)">/g, (m, cls, title, kind) => {
    k += 1;
    return `${m}\n  <div class="tb"><span>알제 <span class="en">ALJE</span></span><span>${esc(title)}</span><span>${esc(kind)}</span><span class="no">${String(k).padStart(2, '0')} / ${String(total).padStart(2, '0')}</span></div>`;
  });
}
html = html.replace('<!--CHART:stay-->', stayChart());
html = html.replace('<!--CHART:loss-->', lossChart());

const tmp = join(DIR, '.deck.build.html');
writeFileSync(tmp, html);
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: W, height: H } });
  await page.goto(pathToFileURL(tmp).href);
  await page.evaluate(() => document.fonts.ready);
  const over = await page.evaluate(([H, FOOT]) => [...document.querySelectorAll('section.s')].map((s, i) => {
    const r = s.getBoundingClientRect();
    const els = [...s.querySelectorAll('*')].filter((e) => !e.closest('.tb'));
    const bottom = Math.max(...els.map((e) => e.getBoundingClientRect().bottom));
    const right = Math.max(...els.map((e) => e.getBoundingClientRect().right));
    const out = [];
    if (bottom > r.top + H - FOOT) out.push(`장 ${i + 1}: 아래로 ${Math.round(bottom - (r.top + H - FOOT))}px 넘침`);
    if (right > r.left + r.width - 40) out.push(`장 ${i + 1}: 오른쪽으로 ${Math.round(right - (r.left + r.width - 40))}px 넘침`);
    return out.join('\n') || null;
  }).filter(Boolean), [H, FOOT]);
  if (over.length) { console.error(over.join('\n')); process.exitCode = 1; }
  const out = join(DIR, '알제_소개서.pdf');
  await page.pdf({ path: out, width: `${W}px`, height: `${H}px`, printBackground: true, margin: { top: 0, right: 0, bottom: 0, left: 0 } });
  const n = await page.locator('section.s').count();
  if (process.argv.includes('--png')) {
    for (let i = 0; i < n; i++) await page.locator('section.s').nth(i).screenshot({ path: join(DIR, `.preview-${String(i + 1).padStart(2, '0')}.png`) });
  }
  console.log(`${out} (${n}장)`);
} finally {
  await browser.close();
  if (!process.argv.includes('--keep')) unlinkSync(tmp);
}
