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
    const p = await ctx.newPage(); p.setDefaultTimeout(180000);
    await p.goto(BASE + '/#/demo');
    await p.locator('[data-testid="scene-prepare"]').waitFor();
    if (!(await p.locator('.page[data-scene-phase="ready"]').count())) { log('장면 준비 누름'); await p.locator('[data-testid="scene-prepare"]').click(); }
    await p.locator('.page[data-scene-phase="ready"]').waitFor();
    await p.locator('[data-line="A"] [data-unpaid]', { hasText: '입금 미확인' }).waitFor();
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
  const cta = p.locator('nav.tabbar a', { hasText: '허가서' }).first();
  await shot('home', { cta, due: p.locator('text=받을 돈').first() });

  // 나. 허가서 칸
  await cta.click(); await p.locator('#permitNo').waitFor(); await W(700); await top();
  await shot('n1', { fill: '.wiz-fill', no: '#permitNo' });
  await p.locator('.wiz-fill').click();
  await p.waitForFunction(() => (document.querySelector('#nationality')?.value ?? '') !== '');
  await p.fill('#permitNo', `DEMO-2026-030C${String(Date.now() % 1000000).padStart(6, '0')}-01`);
  await p.locator('#permitNo').blur(); await top();
  await shot('n1f', { no: '#permitNo', entry: '#entryNo', vessel: '#vesselName', total: '#totalUsd' });
  const next2 = btn('다음: 사진 가리기'); await see(next2, 'end');
  await shot('n1g', { total: '#totalUsd', next: next2 });

  // 다. 사진 가리기
  await next2.click(); await W(600); await top();
  const sample = btn('합성 견본으로 해 보기');
  await shot('m0', { sample });
  await sample.click();
  await p.waitForFunction(() => (document.querySelector('.mask-stage canvas')?.width ?? 0) > 0); await W(600);
  const cover = btn('추천 칸 덮기'); await see('.mask-stage', 'center');
  await shot('m1', { stage: '.mask-stage', cover });
  await cover.click(); await p.locator('.mask-tools', { hasText: '안 가린 것 0개' }).waitFor(); await W(400);
  await shot('m2', { stage: '.mask-stage', confirm: '[data-testid="mask-confirm"]' });
  await p.locator('[data-testid="mask-confirm"]').check(); await W(500);
  const next3 = btn('다음: 송장 줄'); await see(next3, 'end');
  await shot('m3', { confirm: '[data-testid="mask-confirm"]', next: next3 });

  // 라. 송장 줄
  await next3.click(); await p.locator('[data-line-card="1"]').waitFor(); await W(600);
  await see('[data-line-card="0"]', 'start'); await p.evaluate(() => scrollBy(0, -120)); await W(200);
  await shot('l0', { card: '[data-line-card="0"]' });
  await see('[data-line-card="1"]', 'start'); await p.evaluate(() => scrollBy(0, -120)); await W(200);
  await shot('l1', { card: '[data-line-card="1"]' });
  const next4 = btn('다음: 확인'); await see(next4, 'end');
  await shot('l2', { next: next4 });

  // 마. 확인하고 보내기
  await next4.click(); await W(900); await top();
  await shot('c0', {});
  await see('[data-testid="submit"]', 'center');
  await shot('c1', { submit: '[data-testid="submit"]' });
  await p.locator('[data-testid="submit"]').click();
  await p.locator('[data-line-result]').nth(1).waitFor({ timeout: 60000 }); await W(1200);
  await see('#results', 'center');
  await shot('r0', { results: '#results', a: p.locator('[data-line-result]').nth(0), b: p.locator('[data-line-result]').nth(1) });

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
  await p.locator('.page[data-scene-phase="ready"]').waitFor(); await W(800);
  await see('[data-testid="scene-lines"]', 'center');
  await shot('s0', { lines: '[data-testid="scene-lines"]' });
  await see('[data-testid="scene-retry"]', 'center');
  await shot('s1', { retry: '[data-testid="scene-retry"]' });
  await p.locator('[data-testid="scene-retry"]').click();
  await p.locator('.errbox', { hasText: 'PermitOverAllocated' }).waitFor(); await W(600);
  await see('.errbox', 'center');
  await shot('s2', { err: '.errbox', retry: '[data-testid="scene-retry"]' });
  await see('[data-testid="scene-records"]', 'center');
  await shot('s3', { rec: '[data-testid="scene-records"]' });
  await see('[data-testid="scene-late"]', 'center');
  await shot('s3b', { late: '[data-testid="scene-late"]' });
  await p.locator('[data-testid="scene-late"]').click();
  await p.locator('text=A는 입금이 늦게 들어와 닫혔습니다').waitFor({ timeout: 60000 });
  await p.locator('[data-testid="scene-records"]', { hasText: '440점' }).waitFor(); await W(800);
  await see('[data-testid="scene-records"]', 'center');
  await shot('s4', { rec: '[data-testid="scene-records"]' });
  await see('[data-compare]', 'center');
  await shot('s5', { cmp: '[data-compare]' });

  // 아. 공개 조회
  await go('/p');
  await shot('p0', { notes: '[data-testid="port-notes"]' });
  await see('[data-testid="port-notes"]', 'start'); await p.evaluate(() => scrollBy(0, -100));
  await shot('p1', { notes: '[data-testid="port-notes"]' });
  await see('.pub-grid', 'start'); await p.evaluate(() => scrollBy(0, -100));
  await shot('p2', { grid: '.pub-grid' });

  fs.writeFileSync(OUT + 'meta.json', JSON.stringify(meta, null, 1));
  await b.close(); log('끝');
})().catch((e) => { console.error('FAIL', e.message.split('\n').slice(0, 8).join('\n')); process.exit(1); });
