// 흐름(S4): 업체 A가 엑셀에서 복사한 한 줄(머리글 + 값, 탭)을 붙여 넣어 허가서 칸을 채우고(B-020),
// 칸 출처(가져옴)와 걸린 시간(시연 측정)을 보고, 등록 결과 아래 양식 7 한 행 미리보기를 본다(B-018).
// 대시보드의 측정 칸(B-043)과 양식 7 초안 화면의 표기(B-019)도 본다.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import * as E from '../lib.mjs';

const T = E.timer('41 붙여넣기·양식 7 행·측정');
after(() => E.closeBrowser());

const daysAgo = (n) => new Date(Date.now() + 9 * 3600_000 - n * 86400_000).toISOString().slice(0, 10);

test('41. 엑셀 한 줄 붙여넣기 → 등록 → 양식 7 한 행 → 대시보드 측정', async () => {
  let page = null;
  try {
    ({ page } = await E.open('supplierA'));
    const permitNo = E.permitNo('41');
    const total = 5600;
    const permitDate = daysAgo(3);
    await T.step('붙여넣기: 머리글 순서가 서식과 다른 한 줄', async () => {
      await E.go(page, '/s/new');
      // 엑셀 머리글 순서: 선명, 금액합계, 신청번호, 국적, 사업자등록번호, 최종입항신고번호, 선장 성명
      const head = ['선명', '금액합계', '신청번호', '국적', '사업자등록번호', '최종입항신고번호', '선장 성명'].join('\t');
      const row = ['합성선 S-03', '5,600', permitNo, '마셜제도', '000-00-00011', '26111234567', 'MASTER S-03(합성)'].join('\t');
      await page.fill('[data-testid="paste-input"]', `${head}\n${row}`);
      await page.locator('[data-testid="paste-map"]').waitFor();
      const fields = await page.locator('[data-paste-col]').evaluateAll((els) => els.map((e) => e.getAttribute('data-paste-field')));
      assert.deepEqual(fields, ['vesselName', 'totalUsd', 'permitNo', 'nationality', 'bizRegNo', 'entryNo', 'masterName'], '머리글로 칸을 맞춘다');
      await page.locator('[data-paste-col="0"] .col-chk.ok').waitFor();
      await page.locator('[data-testid="paste-apply"]').click();
      assert.equal(await page.inputValue('#permitNo'), permitNo);
      assert.equal(await page.inputValue('#totalUsd'), String(total));
      assert.equal(await page.inputValue('#entryNo'), '26111234567');
      assert.match(await page.inputValue('#vesselName'), /S-03/);
      assert.equal(await page.locator('[data-origin="pasted"]').count(), 7, '일곱 칸에 「가져옴」');
      // 손으로 고친 칸은 「새로 넣음」
      await page.fill('#permitDate', permitDate);
      await page.check('label.check:has-text("선장 서명과 본선 스탬프") input');
      await page.locator('[data-origin="typed"]').first().waitFor();
      await E.shot(page, '41a-paste');
      await page.getByRole('button', { name: '다음: 사진 가리기' }).click();
    });
    await T.step('사진 가리기와 송장 줄', async () => {
      await page.getByRole('button', { name: '합성 견본으로 해 보기' }).click();
      await page.waitForFunction(() => (document.querySelector('.mask-stage canvas')?.width ?? 0) > 0);
      await page.getByRole('button', { name: '추천 칸 덮기' }).click();
      await page.locator('[data-testid="mask-confirm"]').check();
      await page.locator('text=보낼 사진:').waitFor();
      await page.getByRole('button', { name: '다음: 송장 줄' }).click();
      await E.fillLine(page, 0, { debtor: '관리회사 M(합성)', face: total, dueDays: 60, recipient: 'buyer' });
      await page.locator('[data-testid="over-line"]').waitFor();   // 금액합계를 다 쓰면 거절 시연 단추가 보인다
      await page.getByRole('button', { name: '다음: 확인' }).click();
      const counts = await page.locator('[data-testid="origin-counts"]').innerText();
      assert.match(counts, /가져온 칸 7/);
      assert.match(counts, /새로 넣은 칸 [1-9]/);
    });
    await T.step('등록과 시연 측정', async () => {
      await page.locator('[data-testid="submit"]').click();
      await page.locator('[data-line-result]').first().waitFor({ timeout: 30_000 });
      if (await page.locator('[data-line-result="bad"]').count()) assert.fail(await page.locator('#results').innerText());
      const m = page.locator('[data-testid="measured"]');
      await m.waitFor();
      assert.match(await m.innerText(), /시연 측정/);
      await m.locator('text=내 등록').waitFor({ timeout: 10_000 });
    });
    await T.step('양식 7 한 행 미리보기', async () => {
      const row = page.locator('[data-testid="form7-preview-row"]');
      await row.waitFor({ timeout: 20_000 });
      const t = await row.innerText();
      assert.ok(t.includes(permitNo), '신청번호');
      assert.ok(t.includes(permitDate), '허가일자를 적재 허가 일자로');
      assert.ok(t.includes((total * 1400).toLocaleString('en-US')), 'KRW(시연 환율)');
      assert.ok(t.includes(total.toFixed(2)), 'USD');
      assert.match(t, /1쪽/, '원본 위치');
      assert.match(await page.locator('[data-testid="form7-preview"]').innerText(), /부산항만공사의 확인, 인증이 아니/);
      await E.shot(page, '41b-form7-row');
    });
    await T.step('대시보드의 측정 칸', async () => {
      await E.go(page, '/s');
      await page.locator('.dash-brief .briefrow').first().click(); // 세부 패널은 '내 채권 현황'을 펼쳐야 보인다
      const p = page.locator('[data-testid="supplier-metrics"]');
      await p.waitFor();
      assert.notEqual((await page.locator('[data-testid="metric-median"]').innerText()).trim(), '—', '등록 시간');
      assert.ok(Number((await page.locator('[data-testid="metric-outputs"]').innerText()).replace(/\D/g, '')) >= 1, '첫 완성 출력');
      assert.match(await page.locator('#metrics').innerText(), /시연 측정/);
    });
    await T.step('양식 7 초안 화면의 표기', async () => {
      await E.go(page, '/s/report');
      const body = await page.locator('main .page').innerText();
      assert.match(body, /선용품 선적 실적 확인서\(양식 7, 부산항만공사 공고 제2026-142호\) 초안/);
      assert.doesNotMatch(body, /세관에 내는|세관 제출/);
      await page.locator('[data-testid="form7-disclaimer"]', { hasText: '원본 적재허가서' }).waitFor();
    });
    await T.step('운영자: 측정 모음', async () => {
      await E.switchRole(page, 'admin');
      await E.go(page, '/o/measure');
      await page.locator('[data-testid="measure-table"]').waitFor();
      assert.ok(Number((await page.locator('[data-testid="measure-registrations"]').innerText()).replace(/\D/g, '')) >= 1);
    });
    assert.deepEqual(page.errors, [], '화면 오류');
  } catch (e) {
    await E.onFail(page, '41-supplier-paste');
    throw e;
  } finally {
    console.log(T.rows.map((r) => `  ${String(r.ms).padStart(6)}ms  ${r.step}`).join('\n'));
  }
});
