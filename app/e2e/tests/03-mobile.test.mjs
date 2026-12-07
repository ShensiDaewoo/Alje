// 흐름: 휴대폰 너비(390px)에서 업체 B가 허가서 마법사를 끝까지 한다(합성 값 → 견본 사진 가리기 → 송장 줄 → 등록).
// 화면이 옆으로 넘치지 않는지도 단계마다 본다.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import * as E from '../lib.mjs';

const T = E.timer('c 휴대폰 390px');
after(() => E.closeBrowser());

/** 문서가 화면 너비(390)보다 넓으면 옆으로 밀린다 */
async function noSideScroll(page, where) {
  const w = await page.evaluate(() => ({ doc: document.documentElement.scrollWidth, body: document.body.scrollWidth, vw: window.innerWidth }));
  assert.ok(Math.max(w.doc, w.body) <= w.vw + 1, `${where}: 옆으로 넘침(문서 ${Math.max(w.doc, w.body)}px > 화면 ${w.vw}px)`);
}

test('c. 휴대폰(390px)에서 업체가 허가서 마법사를 끝냄', async () => {
  let page = null;
  let vesselName = '';
  try {
    ({ page } = await E.open('supplierB', { viewport: { width: 390, height: 844 }, mobile: true }));
    await T.step('업체 B 대시보드', async () => {
      await E.go(page, '/s');
      await page.locator('h1').first().waitFor();
      await noSideScroll(page, '대시보드');
    });
    await T.step('1단계: 합성 값 채우기', async () => {
      await E.go(page, '/s/new');
      await page.getByRole('button', { name: '합성 값 채우기' }).click();
      await page.waitForFunction(() => (document.querySelector('#nationality')?.value ?? '') !== '');
      // 합성 허가번호가 겹치지 않게 바꾼다
      await page.fill('#permitNo', E.permitNo('3'));
      // 합성 값의 배는 서버 배 목록에서 고른다(S-08, 없으면 S-03 …)
      vesselName = await page.inputValue('#vesselName');
      assert.ok(vesselName, '합성 값이 선명을 채운다');
      await noSideScroll(page, '허가서 칸');
      await page.getByRole('button', { name: '다음: 사진 가리기' }).click();
    });
    await T.step('2단계: 견본 사진의 추천 칸 덮기', async () => {
      await page.getByRole('button', { name: '합성 견본으로 해 보기' }).click();
      await page.waitForFunction(() => (document.querySelector('.mask-stage canvas')?.width ?? 0) > 0);
      await page.getByRole('button', { name: '추천 칸 덮기' }).click();
      await page.locator('.mask-tools', { hasText: '안 가린 것 0개' }).waitFor();
      await page.locator('[data-testid="mask-confirm"]').check();
      await page.locator('text=보낼 사진:').waitFor();
      await noSideScroll(page, '사진 가리기');
      await E.shot(page, 'c1-mask');
      await page.getByRole('button', { name: '다음: 송장 줄' }).click();
    });
    await T.step('3단계: 송장 줄 두 개(미리보기)', async () => {
      await page.locator('[data-line-card="1"]').waitFor();
      await page.locator('[data-line-card="0"] [data-testid="quote"] .tag', { hasText: '서버 계산' }).waitFor();
      await noSideScroll(page, '송장 줄');
      await E.shot(page, 'c2-lines');
      await E.readmeShot(page, '6-mobile-quote', { top: '[data-line-card="0"] [data-testid="quote"]' });
      await page.getByRole('button', { name: '다음: 확인' }).click();
    });
    await T.step('4단계: 저장과 등록', async () => {
      await page.locator('[data-testid="submit"]').click();
      await page.locator('[data-line-result]').nth(1).waitFor({ timeout: 30_000 });
      if (await page.locator('[data-line-result="bad"]').count()) assert.fail(await page.locator('#results').innerText());
      assert.equal(await page.locator('[data-line-result="ok"]').count(), 2);
      await noSideScroll(page, '결과');
      await E.shot(page, 'c3-done');
    });
    await T.step('내 채권 목록에 두 줄이 보임', async () => {
      await page.getByRole('link', { name: '내 채권으로' }).click();
      await page.locator('main .page h1').first().waitFor();
      await page.locator('a.nrow', { hasText: vesselName }).first().waitFor();
      await noSideScroll(page, '내 채권');
    });
    assert.deepEqual(page.errors, [], '화면 오류');
  } catch (e) {
    await E.onFail(page, 'c-supplierB-mobile');
    throw e;
  } finally {
    console.log(T.rows.map((r) => `  ${String(r.ms).padStart(6)}ms  ${r.step}`).join('\n'));
  }
});
