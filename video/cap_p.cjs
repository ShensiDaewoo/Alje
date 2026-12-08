// 공개 조회 화면만 알림 없이 다시 찍는다.
const { chromium } = require('playwright'); const fs = require('fs');
const BASE = 'http://127.0.0.1:8787', OUT = __dirname + '/caps/'; const W = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => { const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, timezoneId: 'Asia/Seoul', locale: 'ko-KR', isMobile: true, hasTouch: true });
  await ctx.addInitScript(() => { try { localStorage.setItem('hj-role', 'public'); localStorage.setItem('alje-started', '1'); } catch {} });
  const p = await ctx.newPage(); const meta = JSON.parse(fs.readFileSync(OUT + 'meta.json', 'utf8'));
  await p.goto(BASE + '/#/p'); await p.locator('main .page').first().waitFor(); await W(1500);
  await p.addStyleTag({ content: '.toasts{display:none!important}*{scroll-behavior:auto!important}' });
  const shot = async (name, sel, key) => { await W(400); const bx = await p.locator(sel).first().boundingBox(); meta[name] = { scrollY: await p.evaluate(() => scrollY), t: { [key]: [bx.x, bx.y, bx.width, bx.height].map(Math.round) } };
    await p.screenshot({ path: OUT + name + '.jpg', type: 'jpeg', quality: 95 }); console.log(name, JSON.stringify(meta[name].t)); };
  await shot('p0', '[data-testid="port-notes"]', 'notes');
  await p.locator('[data-testid="port-notes"]').evaluate((e) => { e.scrollIntoView({ block: 'start' }); scrollBy(0, -100); }); await shot('p1', '[data-testid="port-notes"]', 'notes');
  await p.locator('.pub-grid').evaluate((e) => { e.scrollIntoView({ block: 'start' }); scrollBy(0, -100); }); await shot('p2', '.pub-grid', 'grid');
  fs.writeFileSync(OUT + 'meta.json', JSON.stringify(meta, null, 1)); await b.close(); })().catch((e) => { console.error('FAIL', e.message); process.exit(1); });
