// 휴대폰 화면 크기(390x844)로 실제 앱(로컬 검증기)의 장면을 찍는다. 장면마다 화면 그림과 짚을 곳의 좌표를 남긴다.
const { chromium } = require('playwright');
const fs = require('fs');
const BASE = process.env.BASE || 'http://127.0.0.1:8787';
const OUT = __dirname + '/caps/';
const VP = { width: 390, height: 844 };
const W = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log(new Date().toISOString().slice(14, 19), ...a);

(async () => {
  fs.rmSync(OUT, { recursive: true, force: true }); fs.mkdirSync(OUT, { recursive: true });
  const b = await chromium.launch();
  const base = { viewport: VP, deviceScaleFactor: 3, timezoneId: 'Asia/Seoul', locale: 'ko-KR', isMobile: true, hasTouch: true };
  {
    const ctx = await b.newContext(base);
    await ctx.addInitScript(() => { try { localStorage.setItem('hj-role', 'public'); localStorage.setItem('alje-started', '1'); } catch {} });
    const p = await ctx.newPage(); p.setDefaultTimeout(240000);
    await p.goto(BASE + '/#/demo');
    await p.locator('.page.dm').waitFor();
    await p.waitForFunction(() => document.querySelector('.page.dm')?.dataset.scenePhase !== 'loading');
    if (!(await p.locator('.page[data-scene-phase="ready"]').count())) { log('장면 준비 누름'); await p.locator('[data-testid="scene-prepare"]').click(); }
    await p.locator('.page[data-scene-phase="ready"]').waitFor();
    await p.locator('.page.dm[data-a="overdue"]').waitFor();
    log('장면 준비됨'); await ctx.close();
  }
  const ctx = await b.newContext(base);
  await ctx.addInitScript(() => { try { localStorage.setItem('hj-role', 'supplierA'); localStorage.setItem('alje-started', '1'); } catch {} });
  await ctx.addInitScript(() => { const st = document.createElement('style'); st.textContent = '.toasts{display:none!important}*{scroll-behavior:auto!important;caret-color:transparent!important}'; const put = () => document.head && document.head.appendChild(st); put(); addEventListener('DOMContentLoaded', put); });
  const p = await ctx.newPage(); p.setDefaultTimeout(40000);
  p.on('pageerror', (e) => log('PAGEERROR', e.message));
  const meta = {};
  const L = (s) => (typeof s === 'string' ? p.locator(s).first() : s);
  const shot = async (name, targets = {}) => {
    await W(450);
    const r = { scrollY: await p.evaluate(() => scrollY), t: {} };
    for (const [k, s] of Object.entries(targets)) { const bx = await L(s).boundingBox().catch(() => null); if (bx) r.t[k] = [bx.x, bx.y, bx.width, bx.height].map((v) => Math.round(v)); else log('좌표 없음', name, k); }
    await p.screenshot({ path: OUT + name + '.jpg', type: 'jpeg', quality: 92 });
    meta[name] = r; log('찍음', name, JSON.stringify(r.t));
  };
  const see = async (s, block = 'center') => { await L(s).evaluate((e, bl) => e.scrollIntoView({ block: bl }), block); await W(300); };
  const top = async () => { await p.evaluate(() => scrollTo(0, 0)); await W(300); };
  const btn = (name) => p.getByRole('button', { name });
  const go = async (hash) => { await p.goto(BASE + '/#' + hash); await p.locator('main .page').first().waitFor(); await W(1200); };

  // 가. 업체 첫 화면
  await go('/s');
  const cta = p.locator('[data-testid="todo-new-permit"]').first();
  const fld = (sel) => p.locator(sel).first().locator('xpath=ancestor::div[contains(concat(" ",normalize-space(@class)," ")," s-field ")][1]');
  const tid = (t) => p.locator(`[data-testid="${t}"]`).first();
  await shot('home', { cta, due: p.locator('.hero .amount').first() });

  // 나. 허가서 값(1 / 4)
  await cta.click(); await p.locator('#permitNo').waitFor(); await W(700);
  await shot('n1', { fill: '.wiz-fill', no: fld('#permitNo') });
  await p.locator('.wiz-fill').click();
  await p.waitForFunction(() => (document.querySelector('#totalUsd')?.value ?? '') !== '');
  await p.fill('#permitNo', `DEMO-2026-030C${String(Date.now() % 1000000).padStart(6, '0')}-01`);
  await p.locator('#permitNo').blur();
  await shot('n1f', { vessel: fld('#vesselName'), no: fld('#permitNo'), total: fld('#totalUsd'), entry: fld('#entryNo'), more: tid('wz-more'), next: tid('wz-next1') });

  // 다. 사진 가리기(2 / 4)
  await tid('wz-next1').click(); await tid('wz-sample').waitFor(); await W(500);
  await shot('m0', { sample: tid('wz-sample') });
  await tid('wz-sample').click();
  await p.waitForFunction(() => (document.querySelector('.mask-c-stage canvas')?.width ?? 0) > 300); await W(700);
  await shot('m1', { stage: '.mask-c-stage', cover: tid('wz-cover') });
  // 영상의 「허가서 한 장」 그림으로 쓸 합성 견본(가리기 전)
  fs.mkdirSync(__dirname + '/img', { recursive: true });
  fs.writeFileSync(__dirname + '/img/permit-sample.png', Buffer.from((await p.evaluate(() => document.querySelector('.mask-c-stage canvas').toDataURL('image/png'))).split(',')[1], 'base64'));
  await tid('wz-cover').click(); await p.waitForFunction(() => !document.querySelector('[data-testid="wz-cover"]')); await W(500);
  await shot('m2', { stage: '.mask-c-stage', next: tid('wz-next2') });

  // 라. 송장 두 건(3 / 4)
  await tid('wz-next2').click(); await p.locator('[data-line-card="1"]').waitFor(); await W(600);
  await shot('l0', { c0: '[data-line-card="0"]', c1: '[data-line-card="1"]', sum: tid('wz-sum'), next: tid('wz-next3') });

  // 마. 이대로 보냅니다(4 / 4), 결과
  await tid('wz-next3').click(); await tid('submit').waitFor(); await W(600);
  await shot('c0', { rows: p.locator('.s-rows:visible').nth(0), rows2: p.locator('.s-rows:visible').nth(1), submit: tid('submit') });
  await tid('submit').click();
  await p.locator('[data-line-result]').nth(1).waitFor({ timeout: 60000 }); await W(1200);
  await shot('r0', { top: '.res-top', results: '#results', a: p.locator('[data-line-result]').nth(0), b: p.locator('[data-line-result]').nth(1) });

  // 바. 내 채권, 채권 한 건
  await go('/s/notes');
  await p.locator('a.nrow').first().waitFor(); await W(600);
  await shot('nl', { row: 'a.nrow' });
  await p.locator('a.nrow').first().click(); await p.locator('.briefrow').waitFor(); await W(900); await top();
  await shot('d0', { brief: '.briefrow' });
  await p.locator('.briefrow').click(); await p.locator('.roc').waitFor(); await W(700);
  await see('.roc-grid > div:nth-child(1)', 'start'); await p.evaluate(() => scrollBy(0, -110)); await W(200);
  await shot('d1', { phys: '.roc-grid > div:nth-child(1)', chain: '.roc-grid > div:nth-child(2)' });
  await see('.roc-grid > div:nth-child(2)', 'start'); await p.evaluate(() => scrollBy(0, -110)); await W(200);
  await shot('d2', { phys: '.roc-grid > div:nth-child(1)', chain: '.roc-grid > div:nth-child(2)' });

  // 사. 시연 장면: 거절, 연체
  await go('/demo');
  await p.locator('.page.dm[data-n="2"]').waitFor(); await W(800);
  await shot('s1', { rows: '.dm-rows', row: '[data-row="2"]', retry: tid('scene-retry') });
  await tid('scene-retry').click();
  await p.locator('.page.dm[data-n="3"]').waitFor(); await W(700);
  await shot('s2', { rows: '.dm-rows', row: '[data-row="2"]', row3: '[data-row="3"]', late: tid('scene-late') });
  await tid('scene-late').click();
  await p.locator('.page.dm[data-n="5"]').waitFor({ timeout: 90000 }); await W(1500);
  await shot('s4', { rows: '.dm-rows', row3: '[data-row="3"]', row4: '[data-row="4"]' });

  fs.writeFileSync(OUT + 'meta.json', JSON.stringify(meta, null, 1));
  await b.close(); log('끝');
})().catch((e) => { console.error('FAIL', e.message.split('\n').slice(0, 8).join('\n')); process.exit(1); });
