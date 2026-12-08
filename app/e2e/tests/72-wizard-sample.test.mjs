// 흐름: 시연 장면을 세운 뒤(없으면 여기서 세운다) 업체 A가 휴대폰 너비(390px)에서 「합성 값 채우기」로 허가서를 낸다(B-003).
//   합성 값은 장면과 같은 모양(합성선 S-08 · 8,000 · 발주 회사 A 4,800 / 외국 법인 B 3,200)이지만 허가번호가 달라 장면과 겹치지 않는다.
//   등록한 뒤에도 장면은 그대로(준비됨, 3,360 / 2,240)다. 채권 화면의 세 상태 칸도 390px 에서 옆으로 넘치지 않는다.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import * as E from '../lib.mjs';

const T = E.timer('7b 합성 값과 시연 장면');
after(() => E.closeBrowser());

async function noSideScroll(page, where) {
  const w = await page.evaluate(() => ({ doc: document.documentElement.scrollWidth, body: document.body.scrollWidth, vw: window.innerWidth }));
  assert.ok(Math.max(w.doc, w.body) <= w.vw + 1, `${where}: 옆으로 넘침(문서 ${Math.max(w.doc, w.body)}px > 화면 ${w.vw}px)`);
}

test('7b. 합성 값 채우기(S-08 · 8,000 · A 4,800 / B 3,200)는 시연 장면을 건드리지 않는다', async () => {
  const pages = [];
  try {
    const { page: pub } = await E.open('public');
    pages.push(['public', pub]);
    await T.step('시연 장면 준비됨', async () => {
      await E.go(pub, '/demo');
      if (!(await pub.locator('.page[data-scene-phase="ready"]').count())) {
        await pub.locator('[data-testid="scene-prepare"]').click();
      }
      await pub.locator('.page[data-scene-phase="ready"]').waitFor({ timeout: 120_000 });
      await pub.locator('[data-line="A"] [data-advance]', { hasText: '$3,360' }).waitFor();
    });

    const { page } = await E.open('supplierA', { viewport: { width: 390, height: 844 }, mobile: true });
    pages.push(['supplierA', page]);
    let permitNo = '';
    await T.step('합성 값 채우기: S-08 · 8,000 · A 4,800 / B 3,200', async () => {
      await E.go(page, '/s/new');
      await page.getByRole('button', { name: '합성 값 채우기' }).click();
      await page.waitForFunction(() => (document.querySelector('#nationality')?.value ?? '') !== '');
      assert.equal(await page.inputValue('#vesselName'), '합성선 S-08');
      assert.equal(await page.inputValue('#totalUsd'), '8000');
      assert.match(await page.inputValue('#callSign'), /^SYN\d+X$/, '⑪ 등록기호는 그 배의 공개 기록 호출부호로 채운다');
      permitNo = await page.inputValue('#permitNo');
      assert.notEqual(permitNo, 'SYN-2026-030C0801-01', '장면의 허가번호와 다르다');
      await noSideScroll(page, '허가서 칸');
      await page.getByRole('button', { name: '다음: 사진 가리기' }).click();
      await page.getByRole('button', { name: '합성 견본으로 해 보기' }).click();
      await page.waitForFunction(() => (document.querySelector('.mask-stage canvas')?.width ?? 0) > 0);
      await page.getByRole('button', { name: '추천 칸 덮기' }).click();
      await page.locator('.mask-tools', { hasText: '안 가린 것 0개' }).waitFor();
      await page.locator('[data-testid="mask-confirm"]').check();
      await page.getByRole('button', { name: '다음: 송장 줄' }).click();
      const field = (i, label) => page.locator(`[data-line-card="${i}"] .field`, { hasText: label }).locator('input').first();
      assert.equal(await field(0, '발주 회사').inputValue(), '발주 회사 A(합성 외국 선박관리회사)');
      assert.equal(await field(0, '액면(US$)').inputValue(), '4800');
      assert.equal(await field(1, '발주 회사').inputValue(), '외국 법인 B(합성)');
      assert.equal(await field(1, '액면(US$)').inputValue(), '3200');
      await page.getByRole('button', { name: '다음: 확인' }).click();
    });
    await T.step('등록: 두 줄 모두 들어감(장면의 허가와 겹치지 않음)', async () => {
      await page.locator('[data-testid="submit"]').click();
      await page.locator('[data-line-result]').nth(1).waitFor({ timeout: 30_000 });
      if (await page.locator('[data-line-result="bad"]').count()) assert.fail(await page.locator('#results').innerText());
      assert.equal(await page.locator('[data-line-result="ok"]').count(), 2);
      await page.locator('[data-line-result="ok"]').first().getByRole('link', { name: '채권 항적 보기' }).click();
      await page.waitForURL(/#\/notes\/[0-9a-f]{64}/);
    });
    await T.step('채권 화면(390px): 세 상태 칸, 옆으로 넘치지 않음', async () => {
      // 휴대폰 폭에서는 세부 칸이 "채권 및 증빙 상세" 안에 있다
      const more = page.locator('.nd-brief .briefrow');
      await more.waitFor();
      if (await more.isVisible()) await more.click();
      await page.locator('[data-testid="note-states"]').waitFor();
      await page.locator('[data-testid="state-credit"]', { hasText: '등록 안 함' }).waitFor();
      await noSideScroll(page, '채권 화면');
      await E.shot(page, '7b1-note-mobile');
    });
    await T.step('시연 장면은 그대로', async () => {
      await E.go(pub, '/demo');
      await pub.locator('.page[data-scene-phase="ready"]').waitFor();
      await pub.locator('[data-line="A"] [data-advance]', { hasText: '$3,360' }).waitFor();
      await pub.locator('[data-line="B"] [data-advance]', { hasText: '$2,240' }).waitFor();
      await pub.locator('[data-compare] tr[data-row="A 앞"] [data-rule-line]', { hasText: /규칙상 매입 가능, C등급, 미결 연체 \d+건/ }).waitFor();
    });
    for (const [role, p] of pages) assert.deepEqual(p.errors, [], `${role} 화면 오류`);
  } catch (e) {
    for (const [role, p] of pages) await E.onFail(p, `7b-${role}`);
    throw e;
  }
});
