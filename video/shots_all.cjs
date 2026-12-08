// 앱 화면 전부를 휴대폰 크기(390 너비)로 찍는다. 역할 → 화면 → 화면 안의 단계와 펼침.
//   node video/shots_all.cjs [출력 폴더]
const { chromium } = require('playwright');
const fs = require('fs');
const BASE = process.env.BASE || 'http://127.0.0.1:8787';
const OUT = (process.argv[2] || __dirname + '/allshots') + '/';
const W = (ms) => new Promise((r) => setTimeout(r, ms));
const list = [];
let n = 0;

(async () => {
  fs.rmSync(OUT, { recursive: true, force: true }); fs.mkdirSync(OUT, { recursive: true });
  const b = await chromium.launch();
  const ctxOf = async (role) => {
    const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, timezoneId: 'Asia/Seoul', locale: 'ko-KR', isMobile: true, hasTouch: true });
    await ctx.addInitScript((r) => { try { localStorage.setItem('hj-role', r); localStorage.setItem('alje-started', '1'); } catch {} }, role);
    const p = await ctx.newPage(); p.setDefaultTimeout(30000); p.on('pageerror', (e) => console.log('PAGEERROR', role, e.message.slice(0, 120)));
    return { ctx, p };
  };
  const calm = (p) => p.addStyleTag({ content: '.toasts{display:none!important}*{scroll-behavior:auto!important;animation-duration:0s!important;transition-duration:0s!important;caret-color:transparent!important}' }).catch(() => {});
  const shot = async (p, sec, title) => {
    await calm(p); await W(350);
    const f = String(++n).padStart(3, '0') + '.jpg';
    await p.screenshot({ path: OUT + f, fullPage: true, type: 'jpeg', quality: 88 });
    list.push({ f, sec, title }); console.log(f, sec, '|', title);
  };
  const go = async (p, hash) => { await p.goto(BASE + '/#' + hash); await p.locator('main .page, main').first().waitFor(); await W(1300); await p.evaluate(() => scrollTo(0, 0)); };
  // 화면 안의 펼침: 접힌 단추와 <details>를 모두 연다
  const expandAll = async (p) => {
    let k = 0;
    for (let i = 0; i < 10; i++) {
      const btn = p.locator('main button[aria-expanded="false"]:visible:not([data-tried])').first();
      if (!(await btn.count())) break;
      await btn.evaluate((e) => e.setAttribute('data-tried', '1')).catch(() => {}); await btn.click({ timeout: 3000 }).catch(() => {}); await p.keyboard.press('Escape').catch(() => {}); await W(500); k++;
    }
    k += await p.evaluate(() => { let c = 0; document.querySelectorAll('main details:not([open])').forEach((d) => { d.open = true; c++; }); return c; });
    return k;
  };
  const page = async (p, sec, hash, title) => {
    await go(p, hash); await shot(p, sec, title);
    // 같은 화면의 다른 보기(누름 단추 묶음)
    const toggles = await p.locator('main button[aria-pressed="false"]:visible').all();
    for (const t of toggles.slice(0, 6)) {
      const name = (await t.innerText()).replace(/\s+/g, ' ').trim().slice(0, 24);
      await t.click({ timeout: 3000 }).catch(() => {}); await W(600); await shot(p, sec, `${title}: 「${name}」 보기`);
    }
    if (toggles.length) await go(p, hash);
    if (await expandAll(p)) await shot(p, sec, `${title}: 접힌 칸 모두 펼침`);
  };

  // 0) 시연 장면 준비(녹화 밖)
  {
    const { ctx, p } = await ctxOf('public');
    await go(p, '/demo');
    if (!(await p.locator('.page[data-scene-phase="ready"]').count())) { await p.locator('[data-testid="scene-prepare"]').click(); }
    await p.locator('.page[data-scene-phase="ready"]').waitFor({ timeout: 240000 });
    await ctx.close(); console.log('장면 준비됨');
  }
  const notes = await (await fetch(BASE + '/api/notes')).json().catch(() => null);
  const arr = Array.isArray(notes) ? notes : notes?.notes || notes?.data || [];
  const pick = (f) => arr.find(f);
  const anyNote = pick((x) => x.status === 'advanced') || arr[0];
  const overdue = pick((x) => x.status === 'overdue') || anyNote;
  const registered = pick((x) => x.status === 'registered') || anyNote;
  const repaid = pick((x) => x.status === 'repaid') || anyNote;
  console.log('채권', arr.length);

  // 1) 처음 화면
  { const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, locale: 'ko-KR', isMobile: true, hasTouch: true });
    const p = await ctx.newPage(); await p.goto(BASE + '/#/'); await W(1500); await shot(p, '처음', '시작 화면(역할 고르기 전)'); await ctx.close(); }

  // 2) 선용품 업체
  { const { ctx, p } = await ctxOf('supplierA'); const S = '선용품 업체(업체 A)';
    await page(p, S, '/s', '대시보드');
    await go(p, '/s/new'); await shot(p, S, '허가서 올리기 1단계: 빈 칸');
    await p.locator('.wiz-fill').click(); await p.waitForFunction(() => (document.querySelector('#nationality')?.value ?? '') !== '');
    await p.fill('#permitNo', `DEMO-2026-030C${String(Date.now() % 1000000).padStart(6, '0')}-01`); await p.locator('#permitNo').blur();
    await shot(p, S, '허가서 올리기 1단계: 합성 값 채움');
    await p.getByRole('button', { name: '다음: 사진 가리기' }).click(); await W(600); await p.evaluate(() => scrollTo(0, 0)); await shot(p, S, '허가서 올리기 2단계: 사진 고르기 전');
    await p.getByRole('button', { name: '합성 견본으로 해 보기' }).click(); await p.waitForFunction(() => (document.querySelector('.mask-stage canvas')?.width ?? 0) > 0); await W(600);
    await shot(p, S, '허가서 올리기 2단계: 견본 사진');
    await p.getByRole('button', { name: '추천 칸 덮기' }).click(); await p.locator('.mask-tools', { hasText: '안 가린 것 0개' }).waitFor();
    await p.locator('[data-testid="mask-confirm"]').check(); await W(500); await shot(p, S, '허가서 올리기 2단계: 가림 끝');
    await p.getByRole('button', { name: '다음: 송장 줄' }).click(); await p.locator('[data-line-card="1"]').waitFor(); await W(600); await p.evaluate(() => scrollTo(0, 0));
    await shot(p, S, '허가서 올리기 3단계: 송장 두 건');
    await p.getByRole('button', { name: '다음: 확인' }).click(); await W(900); await p.evaluate(() => scrollTo(0, 0)); await shot(p, S, '허가서 올리기 4단계: 보내는 것 확인');
    await p.locator('[data-testid="submit"]').click(); await p.locator('[data-line-result]').nth(1).waitFor({ timeout: 90000 }); await W(1200); await p.evaluate(() => scrollTo(0, 0));
    await shot(p, S, '허가서 올리기: 보낸 뒤 결과');
    for (const [h, t] of [['/s/notes', '내 채권'], ['/s/report', '실적표'], ['/s/receivables', '외상 장부'], ['/s/ledger', '장부 대조'], ['/p', '공개 조회(업체 메뉴)']]) await page(p, S, h, t);
    if (anyNote) { await go(p, '/notes/' + anyNote.fp); await shot(p, S, '채권 한 건: 요약'); if (await expandAll(p)) await shot(p, S, '채권 한 건: 상세 펼침'); }
    if (registered) { await go(p, '/notes/' + registered.fp); await shot(p, S, '채권 한 건(등록만 됨): 요약'); }
    await ctx.close(); }

  // 3) 심사 담당
  { const { ctx, p } = await ctxOf('att1'); const S = '심사 담당';
    for (const [h, t] of [['/a', '서명 대기열'], ['/a/vessels', '배 심사, 입항'], ['/a/notes', '모든 채권']]) await page(p, S, h, t);
    const rv = await p.locator('a[href*="/a/review/"]').first().getAttribute('href').catch(() => null);
    if (rv) { await go(p, rv.replace(/^#/, '')); await shot(p, S, '원본 대조 심사 화면'); if (await expandAll(p)) await shot(p, S, '원본 대조 심사 화면: 펼침'); }
    if (registered) { await go(p, '/notes/' + registered.fp); await shot(p, S, '채권 한 건(심사 담당 보기)'); }
    await ctx.close(); }

  // 4) 매입 금융회사
  { const { ctx, p } = await ctxOf('admin'); const S = '매입 금융회사';
    for (const [h, t] of [['/o', '선지급'], ['/o/bank', '은행 내역 대조'], ['/o/notes', '채권 관리'], ['/o/unallocated', '입금 미배분'], ['/o/notices', '양도 통지서'], ['/o/alerts', '경보(체인 밖)'], ['/o/members', '회원, 투자자'], ['/o/settings', '설정, 멈춤'], ['/o/measure', '시연 측정']]) await page(p, S, h, t);
    if (overdue) { await go(p, '/notes/' + overdue.fp); await shot(p, S, '채권 한 건(연체, 금융회사 보기)'); if (await expandAll(p)) await shot(p, S, '채권 한 건(연체): 펼침'); }
    await ctx.close(); }

  // 5) 운영자
  { const { ctx, p } = await ctxOf('att0'); const S = '운영자(입항 기록 대조)';
    for (const [h, t] of [['/a/vessels', '입항 확인'], ['/a/notes', '모든 채권']]) await page(p, S, h, t);
    await ctx.close(); }

  // 6) 투자자
  for (const [r, S] of [['investor', '선순위 투자자'], ['junior', '후순위 투자자']]) { const { ctx, p } = await ctxOf(r); await page(p, S, '/i', '풀과 내 지분'); await ctx.close(); }

  // 7) 공개 조회
  { const { ctx, p } = await ctxOf('public'); const S = '공개 조회';
    await page(p, S, '/p', '공개 조회');
    const v = await p.locator('a[href*="/p/vessels/"]').first().getAttribute('href').catch(() => null);
    if (v) { await go(p, v.replace(/^#/, '')); await shot(p, S, '배 한 척'); if (await expandAll(p)) await shot(p, S, '배 한 척: 펼침'); }
    const d = await (async () => { await go(p, '/p'); const t = p.locator('main button[aria-pressed="false"]').first(); if (await t.count()) { await t.click(); await W(600); } return p.locator('a[href*="/p/debtors/"]').first().getAttribute('href').catch(() => null); })();
    if (d) { await go(p, d.replace(/^#/, '')); await shot(p, S, '돈 낼 회사 한 곳'); if (await expandAll(p)) await shot(p, S, '돈 낼 회사 한 곳: 펼침'); }
    await page(p, S, '/p/registry', '공용 등록부(시연)');
    await page(p, S, '/i', '풀(공개 보기)');
    if (repaid) { await go(p, '/notes/' + repaid.fp); await shot(p, S, '채권 한 건(공개 보기)'); }
    await page(p, S, '/demo', '시연 장면');
    await page(p, S, '/wallet', '지갑');
    if (registered) { await go(p, '/receipt/' + registered.fp); await shot(p, S, '선장 인수증 서명 화면'); }
    await ctx.close(); }

  fs.writeFileSync(OUT + 'list.json', JSON.stringify(list, null, 1));
  await b.close(); console.log('끝', list.length);
})().catch((e) => { console.error('FAIL', e.message.split('\n').slice(0, 6).join('\n')); fs.writeFileSync(OUT + 'list.json', JSON.stringify(list, null, 1)); process.exit(1); });
