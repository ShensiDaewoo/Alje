// 공개 조회 화면만 새 창(공개 역할)에서 다시 찍는다.
const { chromium } = require('playwright'); const fs = require('fs');
const BASE = 'http://127.0.0.1:8787', OUT = __dirname + '/caps/'; const W = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => { const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, timezoneId: 'Asia/Seoul', locale: 'ko-KR', isMobile: true, hasTouch: true });
  await ctx.addInitScript(() => { try { localStorage.setItem('hj-role', 'public'); localStorage.setItem('alje-started', '1'); } catch {} });
  await ctx.addInitScript(() => { const st = document.createElement('style'); st.textContent = '.toasts{display:none!important}*{scroll-behavior:auto!important}'; const put = () => document.head && document.head.appendChild(st); put(); addEventListener('DOMContentLoaded', put); });
  const p = await ctx.newPage(); const meta = JSON.parse(fs.readFileSync(OUT + 'meta.json', 'utf8'));
  await p.goto(BASE + '/#/p'); await p.locator('main .page').first().waitFor(); await W(1800);
  const shot = async (name, t) => { await W(500); const r = { scrollY: await p.evaluate(() => scrollY), t: {} };
    for (const [k, sel] of Object.entries(t)) { const bx = await p.locator(sel).first().boundingBox().catch(() => null); if (!bx) { console.log('없음', name, k); continue; } r.t[k] = [bx.x, bx.y, bx.width, bx.height].map(Math.round); }
    meta[name] = r; await p.screenshot({ path: OUT + name + '.jpg', type: 'jpeg', quality: 92 }); console.log(name, JSON.stringify(r.t)); };
  await shot('p0', { count: '.pub-count', seg: '.segctl', first: '.pub-grid a' });
  await p.locator('.pub-count').click(); await p.locator('[data-testid="port-notes"]').waitFor(); await W(700);
  await p.locator('[data-testid="port-notes"]').evaluate((e) => { e.scrollIntoView({ block: 'start' }); scrollBy(0, -100); }); await shot('p1', { notes: '[data-testid="port-notes"]' });
  await p.locator('.pub-grid').evaluate((e) => { e.scrollIntoView({ block: 'start' }); scrollBy(0, -100); }); await shot('p2', { grid: '.pub-grid' });
  fs.writeFileSync(OUT + 'meta.json', JSON.stringify(meta, null, 1)); await b.close(); })().catch((e) => { console.error('FAIL', e.message.split('\n').slice(0,5).join('\n')); process.exit(1); });
