// 흐름(S4): 업체가 자기 장부(매출 장부 + 은행 입금 내역)를 tools/reconcile.py 로 맞춰 보고 입금됨/입금 대기/만기 지남을 본다(B-061).
// 같은 화면에서 양식 7 초안을 내려받고(tools/form7.py), 배 제재 명단을 확인한다(tools/screen.py, 명단 해시).
// 휴대폰 너비(390px)에서 한다. 표는 카드로 바뀌고 옆으로 넘치지 않아야 한다.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import * as E from '../lib.mjs';

const T = E.timer('42 업체 장부 대조(390px)');
after(() => E.closeBrowser());

async function noSideScroll(page, where) {
  const w = await page.evaluate(() => ({ doc: document.documentElement.scrollWidth, body: document.body.scrollWidth, vw: window.innerWidth }));
  assert.ok(Math.max(w.doc, w.body) <= w.vw + 1, `${where}: 옆으로 넘침(문서 ${Math.max(w.doc, w.body)}px > 화면 ${w.vw}px)`);
}

test('42. 업체 장부 대조: 합성 예시 → 입금됨·만기 지남 → 양식 7 초안 → 제재 명단 확인(390px)', async () => {
  let page = null;
  try {
    ({ page } = await E.open('supplierB', { viewport: { width: 390, height: 844 }, mobile: true }));
    await T.step('대시보드에서 장부 화면으로', async () => {
      await E.go(page, '/s');
      await page.locator('.dash-brief .briefrow').first().click(); // 세부 패널은 '내 채권 현황'을 펼쳐야 보인다
      await page.locator('[data-testid="to-ledger"]').click();
      await page.locator('h1', { hasText: '내 장부 맞춰 보기' }).waitFor();
      await E.openFull(page); // 휴대폰에서는 요약 화면이 먼저 나온다. 「자세히 보기」로 전체 화면을 연다
      assert.ok(await page.locator('[data-testid="ledger-note"]').isVisible(), '장부 안내 문구가 보인다');
      assert.match(await page.locator('[data-testid="ledger-note"]').innerText(), /점수에 들어가지 않습니다/);
      await noSideScroll(page, '장부 화면');
    });
    await T.step('합성 예시로 맞춰 보기', async () => {
      await page.locator('[data-testid="ledger-sample"]').click();
      await page.waitForFunction(() => (document.querySelector('#ledger-invoices')?.value ?? '').includes('INV-7001-1'));
      await page.locator('[data-testid="ledger-run"]').click();
      const counts = page.locator('[data-testid="ledger-counts"]');
      await counts.waitFor({ timeout: 20_000 });
      const n = async (s) => Number(await counts.locator(`[data-state="${s}"]`).getAttribute('data-count'));
      assert.equal(await n('paid'), 2, '입금됨');
      assert.equal(await n('paidLate'), 1, '늦게 입금');
      assert.equal(await n('unpaid'), 1, '입금 대기(만기 전)');
      assert.equal(await n('overdue'), 2, '만기 지남 · 입금 미확인');
      // 휴대폰에서는 카드로 보인다
      const cards = page.locator('[data-testid="ledger-cards"]');
      assert.ok(await cards.isVisible(), '카드 보기');
      assert.equal(await cards.locator('li[data-state="paid"]').count(), 2);
      assert.equal(await cards.locator('li[data-state="unpaid"]').count(), 1);
      assert.match(await page.locator('[data-testid="ledger-bundle"]').innerText(), /INV-7002-1/);
      await noSideScroll(page, '대조 결과');
      await E.shot(page, '42a-ledger');
    });
    await T.step('장부에서 양식 7 초안 내려받기', async () => {
      const [dl] = await Promise.all([page.waitForEvent('download'), page.locator('[data-testid="ledger-form7"]').click()]);
      const buf = await (await import('node:fs/promises')).readFile(await dl.path());
      assert.deepEqual([...buf.subarray(0, 3)], [0xef, 0xbb, 0xbf], 'UTF-8 BOM');
      const text = buf.toString('utf8');
      assert.match(text, /SYN-2026-030C7001-01/);
      assert.match(text, /부산항만공사의 확인, 인증이 아니다/);
      assert.match(await page.locator('[data-testid="ledger-form7-msg"]').innerText(), /장부의 krw 칸/);
    });
    await T.step('앱에 올린 채권으로 채우기', async () => {
      await page.locator('[data-testid="ledger-from-app"]').click();
      await page.locator('text=앱에 올린 내 채권').first().waitFor();
      assert.doesNotMatch(await page.inputValue('#ledger-invoices'), /INV-7001-1/, '합성 예시를 바꿔 넣었다');
    });
    await T.step('배 제재 명단 확인(명단 해시)', async () => {
      await page.fill('#screen-q', '합성선 S-03');
      await page.locator('[data-testid="screen-run"]').click();
      const hash = await page.locator('[data-testid="screen-hash"]').innerText({ timeout: 20_000 });
      assert.match(hash.trim(), /^[0-9a-f]{64}$/);
      assert.match(await page.locator('[data-testid="screen-result"]').innerText(), /명단에 없음|제재 명단에 있음|주의 표시/);
      await noSideScroll(page, '제재 명단 확인');
      await E.shot(page, '42b-screen');
    });
    await T.step('대시보드에 내려받기가 세어짐', async () => {
      await E.go(page, '/s');
      await page.locator('.dash-brief .briefrow').first().click(); // 세부 패널은 '내 채권 현황'을 펼쳐야 보인다
      await page.locator('[data-testid="supplier-metrics"]').waitFor();
      assert.match(await page.locator('#metrics').innerText(), /내려받기 [1-9]/);
      await noSideScroll(page, '대시보드 측정');
    });
    assert.deepEqual(page.errors, [], '화면 오류');
  } catch (e) {
    await E.onFail(page, '42-supplier-ledger');
    throw e;
  } finally {
    console.log(T.rows.map((r) => `  ${String(r.ms).padStart(6)}ms  ${r.step}`).join('\n'));
  }
});
