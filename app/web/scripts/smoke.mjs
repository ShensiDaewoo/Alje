// 오프라인 모의 빌드(dist-mock)를 브라우저로 끝까지 눌러 보는 점검.
//   npm -w web run build:mock && NODE_PATH=$(npm root -g) npm -w web run smoke
// 업체 → 심사 담당 1·2 → 운영자(선지급, 은행 내역 대조) → 투자자 → 공개 순서로 돌고, 거절 두 가지(같은 줄 두 번, 대조 전 선지급)와 심사 막음(허가 지문 불일치, 보완 요청 왕복, 빈 발주 회사 칸, ⑦을 거둔 매입 보류)을 본다.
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
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') consoleErrors.push(`[${tag}] ${m.type()}: ${m.text()} ${m.location()?.url ?? ''}`); });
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
// 시연 장면(합성선 S-08): 모의 처음 자료에 들어 있다. 발표 숫자가 서버 모드와 같은지 본다
await step('시연 장면: 3,360 / 2,240, 65%·1.8% 대 70%·1.2%, 입금 미확인, 4,800만', async () => {
  await role(page, 'public');
  await go(page, '/demo');
  await page.waitForSelector('.page[data-scene-phase="ready"]');
  await page.waitForSelector('[data-line="A"] [data-advance] >> text=$3,360');
  await page.waitForSelector('[data-line="B"] [data-advance] >> text=$2,240');
  await page.waitForSelector('[data-line="A"] [data-unpaid]');
  await page.waitForSelector('[data-testid="scene-rejections"] >> text=PermitOverAllocated');
  await page.waitForSelector('[data-compare] tr[data-row="A 앞"] [data-rate] >> text=65%');
  const fee = (sel) => page.locator(sel).first().innerText();
  if (!/1\.8%/.test(await fee('[data-compare] tr[data-row="A 앞"] [data-fee]'))) throw new Error('A 앞 수수료가 1.8%가 아님');
  if (!/70%/.test(await fee('[data-compare] tr[data-row="B 앞"] [data-rate]')) || !/1\.2%/.test(await fee('[data-compare] tr[data-row="B 앞"] [data-fee]'))) throw new Error('B 앞이 70%·1.2%가 아님');
  await page.waitForSelector('[data-compare] tr[data-row="none"] >> text=DebtorNotConfirmed');
  await page.waitForSelector('[data-losstable] >> text=4,800만 원');
  await shot(page, 'd-demo-scene');
});
let permitNo = '';
let vesselId = '';
let fp2 = '';
await step('업체 A: 대시보드', async () => {
  await role(page, 'supplierA');
  await page.waitForSelector('.hero .amount >> text=받을 돈');
  await shot(page, 'd-supplier-dashboard');
});
await step('업체 A: 허가서 올리기 1단계(합성 값)', async () => {
  await go(page, '/s/new');
  await page.getByRole('button', { name: '합성 값 채우기' }).click();
  permitNo = await page.inputValue('#permitNo');
  vesselId = (await page.inputValue('#vesselName')).replace(/^합성선\s*/, 'SYN-');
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
  // 줄 2의 발주 회사 칸을 비운다(심사 화면이 서명을 막는지 아래에서 본다)
  await page.locator('[data-line-card="1"] .field', { hasText: '발주 회사' }).locator('input').first().fill('');
  await page.click('text=다음: 확인');
  await page.click('[data-testid=submit]');
  await page.waitForSelector('[data-line-result=ok]', { timeout: 10000 });
  const n = await page.locator('[data-line-result=ok]').count();
  if (n !== 2) throw new Error(`등록된 줄 ${n}개(2개여야 함)`);
  const href = await page.locator('[data-line-result=ok] a').first().getAttribute('href');
  fp = (href || '').split('/notes/')[1] || '';
  fp2 = ((await page.locator('[data-line-result=ok] a').nth(1).getAttribute('href')) || '').split('/notes/')[1] || '';
  if (!fp || !fp2) throw new Error('채권 지문을 못 찾음');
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
await step('att1: 허가번호가 다르면 서명 단추가 꺼지고, 보완 요청을 보낸다', async () => {
  await role(page, 'att1');
  await go(page, '/a/review/' + fp);
  await page.fill('#rv-permitNo', permitNo + 'X');
  await page.fill('#rv-vesselId', vesselId);
  await page.click('[data-testid=permit-check]');
  await page.waitForSelector('[data-testid=permit-result][data-match=no]');
  for (const q of ['q2', 'q3', 'q5', 'q7', 'ext']) await page.check(`[data-q=${q}]`);
  if (!(await page.locator('[data-testid=sign-verify]').isDisabled())) throw new Error('불일치인데 서명 단추가 켜져 있음');
  await page.selectOption('[data-testid=supp-doc]', 'permit');
  await page.fill('[data-testid=supp-reason]', '허가 지문이 다릅니다(합성)');
  await page.click('[data-testid=supp-send]');
  await page.waitForSelector('[data-supp-status=open]');
  await page.waitForSelector('[data-testid=sign-blocker] >> text=보완 요청 1건');
});
await step('업체 A: 보완 요청에 회신', async () => {
  await role(page, 'supplierA');
  await go(page, '/notes/' + fp);
  const li = page.locator('[data-supp-status=open]').first();
  await li.waitFor();
  const id = await li.getAttribute('data-supp-id');
  await page.fill(`[data-testid=supp-answer-text-${id}]`, '다시 냈습니다(합성)');
  await page.click(`[data-testid=supp-answer-${id}]`);
  await page.waitForSelector(`[data-supp-id="${id}"][data-supp-status=answered]`);
  // 반려·재접수 날짜(B-037)
  const dates = await page.locator(`[data-supp-id="${id}"] [data-testid=supp-dates]`).innerText();
  if (!/반려\(보완 요청\) .+, 재접수 /.test(dates) || /재접수 아직/.test(dates)) throw new Error(`반려·재접수 날짜: ${dates}`);
});
await step('att1: 발주 회사 칸이 빈 줄은 서명하지 않는다', async () => {
  await role(page, 'att1');
  await go(page, '/a/review/' + fp2);
  await page.fill('#rv-permitNo', permitNo);
  await page.fill('#rv-vesselId', vesselId);
  await page.click('[data-testid=permit-check]');
  await page.waitForSelector('[data-testid=permit-result][data-match=yes]');
  for (const q of ['q2', 'q3', 'q5', 'q7', 'ext']) await page.check(`[data-q=${q}]`);
  await page.waitForSelector('[data-testid=debtor-empty]');
  if (!(await page.locator('[data-testid=sign-verify]').isDisabled())) throw new Error('발주 회사 칸이 비었는데 서명 단추가 켜져 있음');
  await page.waitForSelector('[data-testid=sign-blocker] >> text=발주 회사 칸이 비어');
});
for (const att of ['att1', 'att2']) {
  await step(`${att}: 대조 화면에서 일곱 질문 확인 후 서명`, async () => {
    await role(page, att);
    await go(page, '/a');
    await page.waitForSelector(`[data-queue-fp="${fp}"]`);
    await go(page, '/a/review/' + fp);
    // 원본 허가번호와 선박 번호로 허가 지문을 다시 맞춘 뒤 ②③⑤⑦·외부 양도를 확인한다
    await page.fill('#rv-permitNo', permitNo);
    await page.fill('#rv-vesselId', vesselId);
    await page.click('[data-testid=permit-check]');
    await page.waitForSelector('[data-testid=permit-result][data-match=yes]');
    for (const q of ['q2', 'q3', 'q5', 'q7', 'ext']) await page.check(`[data-q=${q}]`);
    if (att === 'att2') { await shot(page, 'd-review'); await final(page, '2-attestor-review', '.compare'); }
    await page.click('[data-testid=sign-verify]');
    await page.waitForSelector(`text=자리 ${att === 'att1' ? 1 : 2}의 서명이 체인에 있습니다`, { timeout: 10000 });
  });
}
await step('att2: ⑦을 거두면 매입 보류, 매입 금융회사는 선지급할 수 없다', async () => {
  await page.waitForFunction(() => document.querySelector('[data-q=q7]')?.checked === true);
  // 서류별 발행·제시·열람(B-038)
  await page.waitForFunction(() => { const c = document.querySelector('[data-testid=doc-times] [data-viewed]'); return c && !/아직/.test(c.textContent); });
  await page.waitForSelector('[data-testid=callsign-row] [data-callsign]');
  await page.waitForSelector('[data-testid=biz-row] [data-biz=same]');
  await page.uncheck('[data-q=q7]');
  await page.click('[data-testid=save-checks]');
  await page.waitForSelector('.toast >> text=점검표');
  await role(page, 'admin');
  await go(page, '/notes/' + fp);
  await page.waitForSelector('[data-testid=purchase-hold][data-hold=PurchaseHold]');
  const btn = page.locator('[data-action=advance]');
  if ((await btn.getAttribute('aria-disabled')) !== 'true') throw new Error('매입 보류인데 선지급 단추가 열려 있음');
  await page.click('[data-action=advance]', { force: true });
  await page.waitForSelector('[data-testid=offchain-hold-note]');
  if (await page.locator('[data-force=advance]').count()) throw new Error('매입 보류에 그래도 보내기 단추가 있음');
  await shot(page, 'd-purchase-hold');
  await role(page, 'att2');
  await go(page, '/a/review/' + fp);
  await page.waitForFunction(() => document.querySelector('[data-q=q7]')?.checked === false);
  await page.check('[data-q=q7]');
  await page.click('[data-testid=save-checks]');
  await page.waitForSelector('.toast >> text=점검표');
});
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
  // 미리 고르지 않는다. 금액·참조가 맞는 줄을 사람이 확인하고 고른다
  const exact = page.locator('[data-bank-row][data-confidence=exact] input[type=checkbox]:not([disabled])');
  if ((await exact.count()) === 0) throw new Error('금액·참조 일치 줄이 없음');
  for (let i = 0; i < (await exact.count()); i++) await exact.nth(i).check();
  // 수납 계좌 조회 동의 기록이 없으면 경고만(A-047)
  await page.waitForSelector('[data-testid=account-consent-warn]');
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
  await role(page, 'admin');
  await go(page, '/o/members');
  await page.waitForSelector('text=유보금 돌려주기');
  // 회원 추가: 합성 지갑 공개 키를 업체 A 자리로 등록(모의)
  await page.click('[data-testid=member-add]');
  await page.fill('#add-wallet', 'ESXmvZoHBVMo6bEtwvXci8EKtzaPEi59t9awS6J7kwds');
  await page.click('[data-confirm=member-add]');
  await page.waitForSelector('.toast >> text=회원 추가: 보냈습니다', { timeout: 10000 });
  await page.waitForSelector('text=지갑으로 등록한 회원');
  await go(page, '/o/settings');
  await page.waitForSelector('text=기본 선지급 비율(A, B, C)');
  // 양도 통지서: 보낸 날 적기(체인 밖, 모의)
  await go(page, '/o/notices');
  await page.waitForSelector('[data-testid=notice-list] [data-sent=no]');
  await page.click('[data-testid=notice-sent-one]');
  await page.click('[data-confirm=notice-sent]');
  await page.waitForSelector('[data-testid=notice-list] [data-sent=yes]', { timeout: 10000 });
  await go(page, '/o/settings');
  await page.waitForSelector('[data-testid=pause-state]');
  await role(page, 'att0');
  await go(page, '/a/vessels');
  await page.waitForSelector('[data-call]');
  await shot(page, 'd-vessels');
});
await step('투자자: 예치', async () => {
  await role(page, 'investor');
  await go(page, '/i');
  await page.waitForSelector('text=손실이 메워지는 순서');
  await page.click('button:has-text("예치"):visible'); // 휴대폰 요약 화면의 「예치, 환매 열기」 단추는 넓은 화면에서 감춰져 있다. 보이는 예치 단추를 누른다
  await page.click('dialog >> text=예치하기');
  await page.waitForSelector('.toast >> text=예치', { timeout: 10000 });
  await shot(page, 'd-pool');
  await final(page, '5-investor-pool', 'h1');
});
await step('공개: 개요와 채무자', async () => {
  await role(page, 'public');
  await go(page, '/p');
  await page.waitForSelector('table >> text=관리회사 M(합성)');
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
  await page.getByRole('button', { name: '합성 값 채우기' }).click();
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
  await page.click('.dash-brief .briefrow');
  await page.waitForSelector('[data-testid=supplier-metrics]');
});
await step('운영자: 시연 측정 모음', async () => {
  await role(page, 'admin');
  await go(page, '/o/measure');
  await page.waitForSelector('[data-testid=measure-table]');
  await page.waitForSelector('[data-testid=measures] [data-m=supplements]');
  await page.waitForSelector('[data-testid=measures] [data-m=verified]');
  // 올린 채권(받은 등록)과 거절한 등록
  const notes = await page.textContent('[data-testid=measure-notes]');
  if (!/^[1-9]\d*건$/.test(notes ?? '')) throw new Error('올린 채권 수가 이상합니다: ' + notes);
  await page.waitForSelector('[data-testid=measure-rejected]');
});
// 공개 원천과 경보(체인 밖, S3): 운영자 가져오기·대조 후보 → 실제 줄은 체류 시간만 → 금융회사 경보 → 업체 자기 채권 경보
await step('공개 원천(모의): 가져오기·대조 후보·경보', async () => {
  await role(page, 'att0');
  await go(page, '/a/vessels');
  await page.waitForSelector('[data-testid=import-csv]');
  await page.click('[data-testid=import-example]');
  await page.click('[data-testid=import-run]');
  await page.waitForSelector('[data-testid=import-result] >> text=/합성 [12]/');
  await page.waitForSelector('[data-testid=match-box][data-result=many] >> text=스크립트는 하나로 정하지 않습니다');
  if (!(await page.locator('[data-testid=attest-call]').count())) throw new Error('서명 단추가 없어짐');
  await page.fill('[data-testid=import-csv]', 'vessel,callsign,name,flag,arr,dep,berth,agent\nREAL-SAMPLE,ZZZZ9,모의 실제 줄,PA,2026-11-01 08:00,2026-11-02 05:54,b,a\n');
  await page.selectOption('[data-testid=import-origin]', '실제');
  await page.click('[data-testid=import-run]');
  await page.waitForSelector('[data-testid=imported-real] >> text=체류 21.9시간');
  await page.waitForSelector('[data-testid=live-source][data-mode="파일 갱신"] >> text=(한국 시각, 파일 갱신)');
  if (/모의 실제 줄|ZZZZ9|2026-11-01/.test(await page.locator('[data-testid=imported-list]').innerText())) throw new Error('실제 줄의 이름·시각이 보임');
  await shot(page, 'd-sources-vessels');
  await role(page, 'admin');
  await go(page, '/o/alerts');
  await page.waitForSelector('[data-testid=berth-caveat] >> text=합성 선석 표(포트아이 접근은 확인하지 못했습니다)');
  await page.waitForSelector('[data-testid=debtor-index]', { state: 'attached' });
  await shot(page, 'd-alerts');
  await role(page, 'supplierA');
  await go(page, '/s/ledger');
  await page.click('[data-testid=ledger-sample]');
  await page.click('[data-testid=ledger-run]');
  await page.waitForSelector('[data-testid=ledger-counts]');
  await page.click('[data-testid=own-alerts-run]');
  await page.waitForSelector('[data-testid=own-alerts] >> text=점수에 들어가지 않습니다');
});

// 휴대폰 너비(390): 업체 화면
const m = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, locale: 'ko-KR', isMobile: true, hasTouch: true });
const mp = await m.newPage();
watch(mp, 'mobile');
await mp.goto(base + '#/s');
await mp.waitForSelector('#role');
await step('휴대폰: 업체 대시보드·허가서·채권', async () => {
  await mp.selectOption('#role', 'supplierA');
  await mp.waitForSelector('.hero .amount >> text=받을 돈');
  await shot(mp, 'm-supplier-dashboard');
  const over = await mp.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  if (over > 1) throw new Error(`가로로 ${over}px 넘침`);
  await go(mp, '/s/new');
  await mp.getByRole('button', { name: '합성 값 채우기' }).click();
  await shot(mp, 'm-wizard-1');
  await mp.click('[data-testid=wz-next1]');
  await mp.click('[data-testid=wz-sample]');
  await mp.click('[data-testid=wz-cover]');
  await shot(mp, 'm-wizard-2-mask');
  await mp.click('[data-testid=wz-next2]'); // 휴대폰 간단 화면(시안 Permit): 송장 카드와 합계 한 줄
  await mp.waitForSelector('[data-testid=wz-sum] >> text=허가서 금액합계와 같음');
  await shot(mp, 'm-wizard-3-lines');
  await mp.click('[data-line-card="0"]');
  await mp.waitForSelector('[data-testid=wz-quote] >> text=USD');
  await final(mp, '6-mobile-invoice-lines', '[data-testid=wz-quote]');
  const over2 = await mp.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  if (over2 > 1) throw new Error(`송장 줄 화면이 가로로 ${over2}px 넘침`);
  await go(mp, '/s/notes');
  await mp.waitForSelector('[data-fp]');
  await shot(mp, 'm-supplier-notes');
  const nfp = await mp.locator('[data-fp]').first().getAttribute('data-fp');
  await go(mp, '/notes/' + nfp);
  await mp.click('text=채권 및 증빙 상세'); // 휴대폰 기본 화면(시안 08)은 요약만 보인다
  await mp.waitForSelector('.wake');
  await shot(mp, 'm-note-detail');
  const over3 = await mp.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  if (over3 > 1) throw new Error(`채권 화면이 가로로 ${over3}px 넘침`);
});

// 체인 밖 기록(모의): 배의 당사자·기항 줄 까닭·점수 이력, 채무자 고객확인, 감액 종결 업체 동의(맨 끝에 두어 앞 단계 숫자를 건드리지 않는다)
await step('체인 밖 기록: 배 당사자·기항 줄·점수 이력, 고객확인, 감액 종결 동의', async () => {
  const w = (sel) => page.waitForSelector(sel, { timeout: 10000 }).catch((e) => { throw new Error(`${sel}: ${e.message.split('\n')[0]}`); });
  await role(page, 'public');
  await go(page, '/p/vessels/S-07');
  await w('[data-testid=vessel-parties] >> text=채무자 아님');
  await w('[data-testid=call-line] >> text=출처:');
  await w('[data-testid=score-point]');
  await go(page, '/p');
  await page.click('table >> text=관리회사 M(합성)');
  await w('[data-testid=kyc-limited]');
  const debtorHash = await page.evaluate(() => location.hash.slice(1));
  await role(page, 'admin');
  await go(page, debtorHash);
  await w('[data-testid=kyc-record] >> text=신용조사 보고서');
  // 시연 장면의 A 줄(연체)에 일부 입금을 넣고 감액 종결 단추를 본다
  const fpA = await page.evaluate(() => {
    const c = window.__hangjeokMock.chain;
    const n = c.notes.find((x) => x.status === 'overdue' && x.advance > 0 && x.repaid === 0);
    c.repay('admin', n.fp, 500_000_000, c.now(), 0);
    return n.fp;
  });
  await go(page, '/notes/' + fpA);
  await w('[data-action=settleShort][aria-disabled=true]');
  await w('[data-testid=consent-none]');
  await role(page, 'supplierA');
  await go(page, '/notes/' + fpA);
  await page.click('[data-testid=give-consent]');
  await w('[data-testid=consent-record] >> text=업체 동의 있음');
  await role(page, 'admin');
  await go(page, '/notes/' + fpA);
  await w('[data-action=settleShort]:not([aria-disabled]) >> text=업체 동의 있음');
  await shot(page, 'r-consent');
  // 다섯 이름(G-044): 돈 보낸 회사를 적으면 지급 대리인 확인
  await w('[data-testid=note-parties] [data-party=contractDebtor]');
  await page.click('[data-testid=parties-edit]');
  await page.fill('[data-testid=parties-form] input[name=party-remitter]', '송금 대행 X(합성)');
  await page.click('[data-testid=parties-save]');
  await w('[data-testid=paying-agent]');
  // 그룹 근거(A-010)와 선장 이름 지우기(G-047)
  await go(page, debtorHash);
  await w('[data-testid=group-basis-record]');
  await go(page, '/p/vessels/S-08');
  await w('[data-testid=master-names] >> text=MASTER');
  await page.click('[data-testid=master-erase]');
  await w('[data-testid=master-names] >> text=남은 이름이 없습니다');
  await go(page, '/notes/' + fpA);
  await w('dl.kv dd >> text=(지움)');
  // 심사 한 장 인쇄(B-029): 인쇄 매체에서는 메뉴·단추가 빠지고 머리말이 붙는다
  await w('[data-testid=print-review]');
  await page.emulateMedia({ media: 'print' });
  if (!(await page.locator('[data-testid=print-head]').isVisible())) throw new Error('인쇄 머리말이 보이지 않음');
  if (await page.locator('nav.sidenav').isVisible()) throw new Error('인쇄에 메뉴가 남음');
  await shot(page, 'r-print');
  await page.emulateMedia({ media: 'screen' });
  // 채무자 여섯 경우(A-104): 나누고 목록에서 거른다
  await go(page, debtorHash);
  await page.click('[data-testid=debtor-case-edit]');
  await page.selectOption('select[name=debtor-case]', '4');
  await page.click('[data-testid=debtor-case-save]');
  await w('[data-testid=debtor-case-record][data-case="4"]');
  await go(page, '/p');
  await page.selectOption('[data-testid=case-filter]', '4');
  await w('tr[data-debtor] >> text=관리회사 M(합성)');
  if (await page.locator('td[data-case=none]').count()) throw new Error('거른 목록에 미분류 줄이 남음');
  // 수납 계좌 조회 동의(A-047): 업체가 자기 화면에서 적는다
  await role(page, 'supplierA');
  await go(page, '/s');
  await page.click('.dash-brief .briefrow'); // 동의 칸은 "자세히" 안에 있다
  await w('[data-testid=account-consent-none]');
  await page.click('[data-testid=account-consent-edit]');
  await page.click('[data-testid=account-consent-save]');
  await w('[data-testid=account-consent-record]');
  // 송장 판본(A-059): 선지급 전 줄을 취소하고 같은 송장번호로 다시 올리면 두 판이 엮인다
  const fpV2 = await page.evaluate(() => {
    const c = window.__hangjeokMock.chain;
    const n = c.notes.find((x) => x.status === 'registered' && x.advance === 0 && x.supplier === 'supplierA');
    if (!n) return null;
    const r1 = c.run('cancelUnadvanced', 'admin', n.fp);
    if (!r1.ok) throw new Error('취소 실패: ' + r1.error.code);
    const line = Math.max(...c.notes.filter((x) => x.permitKey === n.permitKey).map((x) => x.line)) + 1;
    const r2 = c.registerNote('supplierA', { permitKey: n.permitKey, line, debtorName: n.debtorName, face: n.face, dueDays: 60, recipient: n.recipient, invoiceNo: n.invoiceNo });
    if (!r2.ok) throw new Error('재등록 실패: ' + r2.error.code);
    return r2.fp;
  });
  if (!fpV2) throw new Error('선지급 전 업체 A 줄이 없음');
  await go(page, '/notes/' + fpV2);
  await w('[data-testid=invoice-versions] li[data-version="2"][data-current="1"]');
  await w('[data-testid=invoice-versions] >> text=선지급 전 취소');
  await shot(page, 'r-invoice-versions');
});

await browser.close();
server.close();
console.log(results.join('\n'));
console.log(`\n화면 사진 ${shots.length}장: ${out}`);
if (consoleErrors.length) console.log('\n콘솔 오류·경고:\n' + consoleErrors.join('\n'));
const bad = problems.length + consoleErrors.filter((x) => !/warning: .*(preload|DevTools)/.test(x)).length;
console.log(bad ? `\n실패 ${problems.length}단계, 콘솔 ${consoleErrors.length}줄` : '\n모두 통과');
process.exit(bad ? 1 : 0);
