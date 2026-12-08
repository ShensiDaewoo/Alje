// 흐름: 휴대폰 너비(390px)에서 업체 B가 허가서 마법사를 끝까지 한다(합성 값 → 견본 사진 가리기 → 송장 줄 → 등록).
// 휴대폰에서는 마법사가 4단계 간단 화면이다(뒤로 화살표 화면, 단추는 화면 아래).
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
      await page.waitForFunction(() => (document.querySelector('#vesselName')?.value ?? '') !== '');
      // 휴대폰 간단 화면: 국적은 「나머지 칸」 안에 있다. 열어서 채워졌는지 보고 닫는다
      await page.locator('[data-testid="wz-more"]').click();
      await page.waitForFunction(() => (document.querySelector('#nationality')?.value ?? '') !== '');
      await noSideScroll(page, '나머지 칸');
      await page.getByRole('button', { name: '확인', exact: true }).click();
      // 합성 허가번호가 겹치지 않게 바꾼다
      await page.fill('#permitNo', E.permitNo('3'));
      // 합성 값의 배는 서버 배 목록에서 고른다(S-08, 없으면 S-03 …)
      vesselName = await page.inputValue('#vesselName');
      assert.ok(vesselName, '합성 값이 선명을 채운다');
      await noSideScroll(page, '허가서 칸');
      await page.locator('[data-testid="wz-next1"]').click();
    });
    await T.step('2단계: 견본 사진의 추천 칸 덮기', async () => {
      await page.locator('[data-testid="wz-sample"]').click();
      await page.waitForFunction(() => (document.querySelector('.mask-stage canvas')?.width ?? 0) > 0);
      const left = page.locator('.wz-mask .s-row', { hasText: '아직 안 가린 칸' });
      await left.waitFor();
      await page.locator('[data-testid="wz-cover"]').click();
      // 추천 칸을 다 덮으면 「아직 안 가린 칸」 줄과 「추천 칸 덮기」 단추가 없어진다(예전 화면의 "안 가린 것 0개")
      await left.waitFor({ state: 'detached' });
      assert.equal(await page.locator('[data-testid="wz-cover"]').count(), 0, '덮을 추천 칸이 남지 않았다');
      assert.match(await page.locator('.wz-mask .s-row', { hasText: '가린 곳' }).innerText(), /[1-9]\d*곳/);
      await noSideScroll(page, '사진 가리기');
      await E.shot(page, 'c1-mask');
      await page.locator('[data-testid="wz-next2"]').click(); // 「다 가렸습니다, 다음」이 가린 사본을 만든다
    });
    await T.step('3단계: 송장 줄 두 개(미리보기)', async () => {
      await page.locator('[data-line-card="1"]').waitFor();
      await page.locator('[data-testid="wz-sum"]').waitFor();
      await noSideScroll(page, '송장 줄');
      await E.shot(page, 'c2-lines');
      // 송장 카드를 누르면 고치는 화면에 미리보기가 나온다. 서버가 계산한 값이어야 한다(예전 화면의 「서버 계산」 이름표)
      const [res] = await Promise.all([
        page.waitForResponse((r) => /\/quote\?/.test(r.url())),
        page.locator('[data-line-card="0"]').click(),
      ]);
      assert.equal(res.status(), 200, '미리보기는 서버 계산(/quote)');
      await page.locator('[data-testid="wz-quote"]', { hasText: /USD [\d,]+/ }).waitFor();
      await noSideScroll(page, '송장 고치기');
      await E.readmeShot(page, '6-mobile-quote', { top: '[data-testid="wz-quote"]' });
      await page.getByRole('button', { name: '확인', exact: true }).click();
      await page.locator('[data-testid="wz-next3"]').click();
    });
    await T.step('4단계: 저장과 등록', async () => {
      // 보내기 전 확인 화면에 가린 사본이 실려 있다(예전 화면의 「보낼 사진:」)
      await page.locator('.wzm[data-step="4"] .s-row', { hasText: /사진\s*[1-9]\d*곳 가림/ }).waitFor();
      await noSideScroll(page, '보내기 전 확인');
      await page.locator('[data-testid="submit"]').click();
      await page.locator('[data-line-result]').nth(1).waitFor({ timeout: 30_000 });
      if (await page.locator('[data-line-result="bad"]').count()) assert.fail(await page.locator('#results').innerText());
      assert.equal(await page.locator('[data-line-result="ok"]').count(), 2);
      await noSideScroll(page, '결과');
      await E.shot(page, 'c3-done');
    });
    await T.step('내 채권 목록에 두 줄이 보임', async () => {
      await page.getByRole('link', { name: '내 채권 보기' }).click();
      await page.locator('main h1').first().waitFor();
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
