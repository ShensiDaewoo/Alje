// 오프라인 모의 빌드(dist-mock)를 브라우저로 끝까지 눌러 보는 점검.
//   npm -w web run build:mock && NODE_PATH=$(npm root -g) npm -w web run smoke
// 업체 → 심사 담당 1·2 → 운영자(선지급, 은행 내역 대조) → 투자자 → 공개 순서로 돌고, 거절 두 가지(같은 줄 두 번, 대조 전 선지급)를 본다.
// 콘솔 오류가 하나라도 있으면 실패로 끝난다. 화면 사진은 SMOKE_OUT(기본: 임시 폴더)에 남긴다.
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const here = fileURLToPath(new URL('.', import.meta.url));
const root = resolve(here, '../dist-mock');
const out = process.env.SMOKE_OUT || join(tmpdir(), 'hangjeok-smoke');
if (!existsSync(join(root, 'index.html'))) { console.error('dist-mock 이 없습니다. 먼저 npm -w web run build:mock'); process.exit(2); }
await mkdir(out, { recursive: true });

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.png': 'image/png', '.json': 'application/json' };
const server = createServer(async (req, res) => {
  let p = decodeURIComponent((req.url || '/').split('?')[0]);
  if (p.endsWith('/')) p += 'index.html';
  const f = join(root, p);
  if (!f.startsWith(root) || !existsSync(f)) { res.statusCode = 404; res.end('없음'); return; }
  res.setHeader('Content-Type', TYPES[extname(f)] || 'application/octet-stream');
  res.end(await readFile(f));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}/`;

const browser = await chromium.launch();
const problems = [];
const consoleErrors = [];
const results = [];
const shots = [];

function watch(page, tag) {
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') consoleErrors.push(`[${tag}] ${m.type()}: ${m.text()}`); });
  page.on('pageerror', (e) => consoleErrors.push(`[${tag}] pageerror: ${e.message}`));
}
async function step(name, fn) {
  const t = Date.now();
  try { await fn(); results.push(`ok   ${name} (${Date.now() - t}ms)`); }
  catch (e) { results.push(`FAIL ${name}: ${String(e.message || e).split('\n')[0]}`); problems.push(name); }
}
const go = (page, hash) => page.evaluate((h) => { location.hash = h; }, hash).then(() => page.waitForTimeout(250));
async function role(page, id) {
  await page.selectOption('#role', id);
  await page.waitForTimeout(300);
}
async function shot(page, name, { toasts = false } = {}) {
  if (!toasts) await page.evaluate(() => document.querySelectorAll('.toast .x').forEach((b) => b.click()));
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(200);
  const f = join(out, name + '.png');
  await page.screenshot({ path: f, fullPage: true });
  shots.push(f);
}
// SCREENS 를 주면 보고용 화면 사진(창 크기 그대로)을 그 폴더에 남긴다
const screensDir = process.env.SCREENS ? resolve(process.env.SCREENS) : null;
if (screensDir) await mkdir(screensDir, { recursive: true });
async function final(page, name, selector) {
  if (!screensDir) return;
  await page.evaluate(() => document.querySelectorAll('.toast .x').forEach((b) => b.click()));
  await page.evaluate((sel) => {
    const el = sel && document.querySelector(sel);
    const head = (document.querySelector('.bridge')?.getBoundingClientRect().height ?? 100) + 16;
    if (el) window.scrollTo(0, Math.max(0, el.getBoundingClientRect().top + window.scrollY - head)); else window.scrollTo(0, 0);
  }, selector || null);
  await page.waitForTimeout(250);
  await page.screenshot({ path: join(screensDir, name + '.png') });
}
// 1×1 PNG(인수증 사진 대신)
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=', 'base64');

const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1, locale: 'ko-KR' });
const page = await ctx.newPage();
watch(page, 'desktop');
await page.goto(base + '#/s');
await page.waitForSelector('#role');

let fp = '';
await step('업체 A: 대시보드', async () => {
  await role(page, 'supplierA');
  await page.waitForSelector('text=받을 돈');
  await shot(page, 'd-supplier-dashboard');
});
await step('업체 A: 허가서 올리기 1단계(합성 값)', async () => {
  await go(page, '/s/new');
  await page.click('text=합성 값 채우기');
  await shot(page, 'd-wizard-1');
  await page.click('text=다음: 사진 가리기');
});
await step('업체 A: 사진 가리기(합성 견본 + 추천 칸 + 가렸다 확인)', async () => {
  await page.click('text=합성 견본으로 해 보기');
  await page.click('text=추천 칸 덮기');
  await page.check('[data-testid=mask-confirm]');
  await page.waitForFunction(() => !document.querySelector('section[aria-label="사진 가리기"] .btn.route')?.hasAttribute('disabled'));
  await shot(page, 'd-wizard-2-mask');
  await page.click('text=다음: 송장 줄');
});
await step('업체 A: 송장 줄과 지금 사면 미리보기', async () => {
  await page.waitForSelector('[data-testid=quote] >> text=받을 돈');
  await shot(page, 'd-wizard-3-lines');
  await final(page, '1-supplier-invoice-lines', '.stepper');
  await page.click('text=다음: 확인');
  await page.click('[data-testid=submit]');
  await page.waitForSelector('[data-line-result=ok]', { timeout: 10000 });
  const n = await page.locator('[data-line-result=ok]').count();
  if (n !== 2) throw new Error(`등록된 줄 ${n}개(2개여야 함)`);
  const href = await page.locator('[data-line-result=ok] a').first().getAttribute('href');
  fp = (href || '').split('/notes/')[1] || '';
  if (!fp) throw new Error('채권 지문을 못 찾음');
});
await step('업체 A: 양식 7 한 행 미리보기와 시연 측정(B-018 · B-043)', async () => {
  await page.waitForSelector('[data-testid=form7-preview-row]', { timeout: 10000 });
  await page.waitForSelector('[data-testid=measured] >> text=내 등록', { timeout: 10000 });
  await shot(page, 'd-wizard-form7-row');
});
await step('거절 1: 같은 허가 줄 두 번 등록(NoteExists)', async () => {
  await page.click('[data-testid=resend]');
  await page.waitForSelector('[data-line-result=bad] >> text=NoteExists', { timeout: 10000 });
  await shot(page, 'd-wizard-4-reject');
});
await step('업체 A: 인수증 붙이기', async () => {
  await go(page, '/notes/' + fp);
  await page.waitForSelector('[data-action=attachReceipt]');
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.click('[data-action=attachReceipt]')]);
  await chooser.setFiles({ name: 'receipt.png', mimeType: 'image/png', buffer: PNG });
  await page.waitForSelector('.toast >> text=인수증', { timeout: 10000 });
});
await step('거절 2: 운영자가 대조 전에 선지급(증빙 없음)', async () => {
  await role(page, 'admin');
  await go(page, '/notes/' + fp);
  // aria-disabled 단추는 눌러서 까닭을 연다(Playwright는 aria-disabled를 못 누르는 것으로 봐서 force)
  await page.click('[data-action=advance]', { force: true });
  await page.click('[data-force=advance]');
  await page.waitForSelector('.errbox', { timeout: 10000 });
  await shot(page, 'd-note-reject-advance');
});
for (const att of ['att1', 'att2']) {
  await step(`${att}: 대조 화면에서 일곱 질문 확인 후 서명`, async () => {
    await role(page, att);
    await go(page, '/a');
    await page.waitForSelector(`[data-queue-fp="${fp}"]`);
    await go(page, '/a/review/' + fp);
    for (const q of ['q2', 'q3', 'q5', 'q7']) await page.check(`[data-q=${q}]`);
    if (att === 'att2') { await shot(page, 'd-review'); await final(page, '2-attestor-review', '.compare'); }
    await page.click('[data-testid=sign-verify]');
    await page.waitForSelector(`text=자리 ${att === 'att1' ? 1 : 2}의 서명이 체인에 있습니다`, { timeout: 10000 });
  });
}
await step('운영자: 선지급', async () => {
  await role(page, 'admin');
  await go(page, '/o');
  const btn = page.locator(`[data-advance-fp="${fp}"] [data-action=advance]`);
  await btn.waitFor();
  if (await btn.getAttribute('aria-disabled')) throw new Error('선지급 단추가 막힘: ' + (await btn.getAttribute('title')));
  await shot(page, 'd-advance-queue');
  await page.click(`[data-advance-fp="${fp}"] [data-action=advance]`);
  await page.click('[data-confirm=advance]');
  await page.waitForSelector('.toast >> text=선지급', { timeout: 10000 });
  await go(page, '/notes/' + fp);
  await page.waitForSelector('h1 >> .chip.advanced');
});
await step('운영자: 은행 내역 대조 → 상환 → 채권 닫힘', async () => {
  await go(page, '/o/bank');
  await page.click('[data-testid=bank-sample]');
  await page.click('[data-testid=bank-match]');
  await page.waitForSelector('[data-bank-row]');
  await page.click('[data-testid=bank-apply]');
  await page.click('[data-confirm=bank-apply]');
  await page.waitForSelector('text=반영됨', { timeout: 10000 });
  await shot(page, 'd-bank');
  await final(page, '4-operator-bank', 'h1');
  await go(page, '/notes/' + fp);
  await page.waitForSelector('h1 >> .chip.repaid', { timeout: 10000 });
  await shot(page, 'd-note-closed');
  await final(page, '3-note-wake', '.ledger');
});
await step('운영자: 설정·회원 화면', async () => {
  await go(page, '/o/members');
  await page.waitForSelector('text=유보금 돌려주기');
  await go(page, '/o/settings');
  await page.waitForSelector('[data-testid=pause-state]');
  await go(page, '/a/vessels');
  await page.waitForSelector('[data-call]');
  await shot(page, 'd-vessels');
});
await step('투자자: 예치', async () => {
  await role(page, 'investor');
  await go(page, '/i');
  await page.waitForSelector('text=손실이 메워지는 순서');
  await page.click('button:has-text("예치")');
  await page.click('dialog >> text=예치하기');
  await page.waitForSelector('.toast >> text=예치', { timeout: 10000 });
  await shot(page, 'd-pool');
  await final(page, '5-investor-pool', 'h1');
});
await step('공개: 개요와 채무자', async () => {
  await role(page, 'public');
  await go(page, '/p');
  await page.waitForSelector('text=채무자(발주 회사 그룹)');
  await page.click('table >> text=관리회사 M(합성)');
  await page.waitForSelector('.gauge');
  await shot(page, 'd-public-debtor');
});

await step('업체 A로', async () => { await role(page, 'supplierA'); });
await step('업체 A: 표 한 줄 붙여넣기(B-020)', async () => {
  await go(page, '/s/new');
  await page.fill('[data-testid=paste-input]', '2026-030C0999-01-00999,000-00-00011,26111234567,합성선 S-08,라이베리아,"8,000",MASTER S-08(합성)');
  await page.waitForSelector('[data-paste-col="3"][data-paste-field=vesselName] .col-chk.ok');
  await page.click('[data-testid=paste-apply]');
  if ((await page.inputValue('#totalUsd')) !== '8000') throw new Error('금액합계가 채워지지 않음');
  if ((await page.locator('[data-origin=pasted]').count()) !== 7) throw new Error('가져옴 표시가 일곱 칸이 아님');
  await shot(page, 'd-wizard-paste');
  await go(page, '/s/new');
  await page.click('text=합성 값 채우기');
  await page.waitForFunction(() => (document.querySelector('#vesselName')?.value ?? '').includes('S-08'));
  await page.click('text=다음: 사진 가리기');
  await page.click('text=합성 견본으로 해 보기');
  await page.click('text=추천 칸 덮기');
  await page.check('[data-testid=mask-confirm]');
  await page.click('text=다음: 송장 줄');
  await page.click('text=다음: 확인');
  await page.click('[data-testid=submit]');
  await page.waitForSelector('[data-line-result=ok]', { timeout: 10000 });
});
await step('업체 A: 장부 대조 · 양식 7 초안 · 제재 명단(B-061 · A-171)', async () => {
  await go(page, '/s/ledger');
  await page.click('[data-testid=ledger-sample]');
  await page.click('[data-testid=ledger-run]');
  await page.waitForSelector('[data-testid=ledger-counts]');
  const n = async (st) => Number(await page.locator(`[data-testid=ledger-counts] [data-state=${st}]`).getAttribute('data-count'));
  const got = [await n('paid'), await n('paidLate'), await n('unpaid'), await n('overdue')].join(',');
  if (got !== '2,1,1,2') throw new Error('장부 대조 건수 ' + got + '(2,1,1,2 여야 함)');
  await page.click('[data-testid=ledger-form7]');
  await page.waitForSelector('[data-testid=ledger-form7-msg]');
  await page.fill('#screen-q', '합성선 S-09');
  await page.click('[data-testid=screen-run]');
  await page.waitForSelector('[data-testid=screen-result] >> text=제재 명단에 있음');
  await shot(page, 'd-ledger');
  await go(page, '/s');
  await page.waitForSelector('[data-testid=supplier-metrics]');
});
await step('운영자: 시연 측정 모음', async () => {
  await role(page, 'admin');
  await go(page, '/o/measure');
  await page.waitForSelector('[data-testid=measure-table]');
});

// 휴대폰 너비(390): 업체 화면
const m = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, locale: 'ko-KR', isMobile: true, hasTouch: true });
const mp = await m.newPage();
watch(mp, 'mobile');
await mp.goto(base + '#/s');
await mp.waitForSelector('#role');
await step('휴대폰: 업체 대시보드·허가서·채권', async () => {
  await mp.selectOption('#role', 'supplierA');
  await mp.waitForSelector('text=받을 돈');
  await shot(mp, 'm-supplier-dashboard');
  const over = await mp.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  if (over > 1) throw new Error(`가로로 ${over}px 넘침`);
  await go(mp, '/s/new');
  await mp.click('text=합성 값 채우기');
  await shot(mp, 'm-wizard-1');
  await mp.click('text=다음: 사진 가리기');
  await mp.click('text=합성 견본으로 해 보기');
  await mp.click('text=추천 칸 덮기');
  await mp.check('[data-testid=mask-confirm]');
  await shot(mp, 'm-wizard-2-mask');
  await mp.click('text=다음: 송장 줄');
  await mp.waitForSelector('[data-testid=quote] >> text=받을 돈');
  await shot(mp, 'm-wizard-3-lines');
  await final(mp, '6-mobile-invoice-lines', '[data-line-card="0"] [data-testid=quote]');
  const over2 = await mp.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  if (over2 > 1) throw new Error(`송장 줄 화면이 가로로 ${over2}px 넘침`);
  await go(mp, '/s/notes');
  await mp.waitForSelector('[data-fp]');
  await shot(mp, 'm-supplier-notes');
  const nfp = await mp.locator('[data-fp]').first().getAttribute('data-fp');
  await go(mp, '/notes/' + nfp);
  await mp.waitForSelector('.wake');
  await shot(mp, 'm-note-detail');
  const over3 = await mp.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  if (over3 > 1) throw new Error(`채권 화면이 가로로 ${over3}px 넘침`);
});

await browser.close();
server.close();
console.log(results.join('\n'));
console.log(`\n화면 사진 ${shots.length}장: ${out}`);
if (consoleErrors.length) console.log('\n콘솔 오류·경고:\n' + consoleErrors.join('\n'));
const bad = problems.length + consoleErrors.filter((x) => !/warning: .*(preload|DevTools)/.test(x)).length;
console.log(bad ? `\n실패 ${problems.length}단계, 콘솔 ${consoleErrors.length}줄` : '\n모두 통과');
process.exit(bad ? 1 : 0);
