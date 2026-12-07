// 프로젝트 소개서(PDF, 발표 장표 형태)를 굽는다.
//   node deck/build.mjs            → deck/항적_소개서.pdf
// 팀 이름과 링크는 deck/config.json에 적으면 표지와 마지막 장에 들어간다(없으면 그 줄을 비운다).
//   { "team": "팀 이름", "links": { "repo": "", "demo": "", "pitch": "", "live": "" } }
import { readFileSync, writeFileSync, existsSync, unlinkSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const DIR = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const cfg = existsSync(join(DIR, 'config.json')) ? JSON.parse(readFileSync(join(DIR, 'config.json'), 'utf8')) : {};
const links = Object.entries({ repo: '저장소', demo: '데모 영상', pitch: '피칭 영상', live: '라이브 데모' })
  .filter(([k]) => cfg.links?.[k])
  .map(([k, label]) => `<tr><td class="strong" style="width:32%">${label}</td><td style="word-break:break-all">${esc(cfg.links[k])}</td></tr>`);

let html = readFileSync(join(DIR, 'deck.html'), 'utf8');
html = html.replace('<!--TEAM-->', cfg.team ? `팀 <b>${esc(cfg.team)}</b>` : '');
html = html.replace('<!--LINKS-->', links.length ? `<div class="card" style="padding:10px 14px"><table style="font-size:15px">${links.join('')}</table></div>` : '');

const tmp = join(DIR, '.deck.build.html');
writeFileSync(tmp, html);
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  await page.goto(pathToFileURL(tmp).href);
  await page.evaluate(() => document.fonts.ready);
  const over = await page.evaluate(() => [...document.querySelectorAll('.slide')].map((s, i) => {
    const bottom = Math.max(...[...s.querySelectorAll('.body, .body *, .lead, h1')].map((e) => e.getBoundingClientRect().bottom));
    const limit = s.getBoundingClientRect().top + 720 - 44; // 바닥 글 위
    return bottom > limit ? `장 ${i + 1}: ${Math.round(bottom - limit)}px 넘침` : null;
  }).filter(Boolean));
  if (over.length) { console.error(over.join('\n')); process.exitCode = 1; }
  const out = join(DIR, '항적_소개서.pdf');
  await page.pdf({ path: out, width: '1280px', height: '720px', printBackground: true, margin: { top: 0, right: 0, bottom: 0, left: 0 } });
  if (process.argv.includes('--png')) {
    const n = await page.locator('.slide').count();
    for (let i = 0; i < n; i++) await page.locator('.slide').nth(i).screenshot({ path: join(DIR, `.preview-${String(i + 1).padStart(2, '0')}.png`) });
  }
  console.log(`${out} (${await page.locator('.slide').count()}장)`);
} finally {
  await browser.close();
  unlinkSync(tmp);
}
