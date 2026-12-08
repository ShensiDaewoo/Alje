// 흐름: 시연 장면(발표 대본 3분 판). 화면에서 "장면 준비"를 눌러 합성선 S-08 의 장면을 세우고, 발표 숫자가 화면에 있는지 본다.
//   선지급 3,360 / 2,240(70%·1.2%) · 셋째 줄 PermitOverAllocated · A 입금 미확인 · 다음 송장 A 65%·1.8%, B 70%·1.2%,
//   발주 회사 칸 비움은 사지 않음 · 시범 풀 손실표 4,800만 원(모의). 이어서 A의 늦은 입금을 반영하면 A 440점, 배 480점.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import * as E from '../lib.mjs';

const T = E.timer('d 시연 장면');
after(() => E.closeBrowser());

const text = (page, sel) => page.locator(sel).first().innerText();

test('d. 시연 장면: 화면에서 준비하고 발표 숫자를 본다', async () => {
  let page = null;
  let admin = null;
  try {
    ({ page } = await E.open('public'));
    await T.step('시연 장면 화면(공개 조회 역할의 메뉴에서)', async () => {
      await E.go(page, '/p');
      await page.getByRole('link', { name: '시연 장면' }).first().click();
      await page.locator('[data-testid="scene-prepare"]').waitFor();
    });
    const ms = await T.step('장면 준비(60초 안)', async () => {
      const t0 = Date.now();
      await page.locator('[data-testid="scene-prepare"]').click();
      await page.locator('.page[data-scene-phase="ready"]').waitFor({ timeout: 120_000 });
      return Date.now() - t0;
    });
    assert.ok(ms < 60_000, `장면 준비가 ${ms}ms 걸렸다(60초 안이어야 한다)`);

    await T.step('실제 기록 한 줄: 체류 시간만', async () => {
      const card = await text(page, '.real-call');
      assert.match(card, /체류 21\.9시간/);
      assert.doesNotMatch(card, /20\d\d-\d\d|\d+부두|\d+선석|GSL|NICOLETTA|머스크|HOJY|D5VP6|75201/, '실제 배의 날짜·선석·선명·대리점이 보이면 안 된다');
    });
    await T.step('허가서 한 장 두 줄: 3,360 / 2,240, 70%·1.2%, A 입금 미확인', async () => {
      await page.locator('[data-line="A"] [data-advance]', { hasText: '$3,360' }).waitFor();
      await page.locator('[data-line="B"] [data-advance]', { hasText: '$2,240' }).waitFor();
      const lines = await text(page, '[data-testid="scene-lines"]');
      assert.equal((lines.match(/70%, 1\.2%/g) ?? []).length, 2, lines);
      await page.locator('[data-line="A"] [data-unpaid]', { hasText: '입금 미확인' }).waitFor();
      assert.equal(await page.locator('[data-line="B"] [data-unpaid]').count(), 0, 'B는 입금 미확인이 아니다');
    });
    await T.step('거절: PermitOverAllocated(시간선) · 다시 올려 보기', async () => {
      await page.locator('[data-testid="scene-rejections"]', { hasText: 'PermitOverAllocated' }).waitFor();
      await page.locator('[data-testid="scene-retry"]').click();
      await page.locator('.errbox', { hasText: 'PermitOverAllocated' }).waitFor();
    });
    await T.step('연결표: ④는 늘 미확인', async () => {
      const lt = await text(page, '[data-linktable]');
      assert.match(lt, /미확인\(프로그램에 칸이 없음\)/);
      assert.match(lt, /입금 미확인/);
    });
    await T.step('다음 송장: A 65%·1.8%, B 70%·1.2%, 칸 비움은 사지 않음', async () => {
      await page.locator('[data-compare] tr[data-row="A 앞"] [data-rate]', { hasText: '65%' }).waitFor();
      assert.match(await text(page, '[data-compare] tr[data-row="A 앞"] [data-fee]'), /1\.8%/);
      assert.match(await text(page, '[data-compare] tr[data-row="B 앞"] [data-rate]'), /70%/);
      assert.match(await text(page, '[data-compare] tr[data-row="B 앞"] [data-fee]'), /1\.2%/);
      assert.match(await text(page, '[data-compare] tr[data-row="none"]'), /사지 않음[\s\S]*DebtorNotConfirmed/);
    });
    await T.step('손실 순서: 4,800만 원 → 후순위(모의)', async () => {
      const lt = await text(page, '[data-losstable]');
      assert.match(lt, /4,800만 원\s+4,800만 원\s+0/);
      await E.shot(page, 'd1-scene');
    });
    await T.step('운영자 채권 관리: "입금 미확인" 거르기', async () => {
      ({ page: admin } = await E.open('admin'));
      await E.go(admin, '/o/notes');
      await admin.getByRole('button', { name: /^입금 미확인/ }).click();
      await admin.locator('a.nrow', { hasText: '합성선 S-08' }).first().waitFor();
      // 앞 시험이 남긴 연체 줄이 함께 보일 수 있다. S-08 에서는 A의 줄 하나만 입금 미확인이다
      assert.equal(await admin.locator('a.nrow', { hasText: '합성선 S-08' }).count(), 1, 'S-08 에서 입금 미확인은 A의 줄 하나');
    });
    await T.step('A의 늦은 입금 반영 → A 440점, 배 480점', async () => {
      await page.locator('[data-testid="scene-late"]').click();
      await page.locator('text=A는 입금이 늦게 들어와 닫혔습니다').waitFor({ timeout: 30_000 });
      await page.locator('[data-testid="scene-records"]', { hasText: '440점' }).waitFor();
      await page.locator('[data-testid="scene-records"]', { hasText: '480점' }).waitFor();
      await page.locator('[data-compare] tr[data-row="A 앞"] [data-rate]', { hasText: '65%' }).waitFor();
    });
    await T.step('휴대폰 너비(390px)에서 옆으로 넘치지 않음', async () => {
      await page.setViewportSize({ width: 390, height: 844 });
      await E.go(page, '/demo');
      await page.locator('.page[data-scene-phase="ready"]').waitFor();
      const over = async (where) => {
        const w = await page.evaluate(() => ({ doc: document.documentElement.scrollWidth, vw: window.innerWidth }));
        assert.ok(w.doc <= w.vw + 1, `${where}: 옆으로 넘침(${w.doc}px > ${w.vw}px)`);
      };
      // 휴대폰에서는 다섯 줄 요약 화면이 먼저 나온다. 늦은 입금까지 반영했으므로 다섯 줄이 모두 끝났다
      await page.locator('.page.dm[data-scene-phase="ready"]').waitFor();
      await page.locator('.page.dm[data-n="5"]').waitFor();
      assert.equal(await page.locator('.dm-row[data-state="done"]').count(), 5, '요약 화면의 다섯 줄이 모두 끝남');
      await over('요약 화면');
      // 「자세히 보기」로 여는 전체 화면(위에서 본 표들)도 넘치지 않는다
      await page.getByRole('button', { name: '자세히 보기', exact: true }).click();
      await page.locator('[data-testid="scene-lines"]').waitFor();
      await page.locator('[data-compare]').first().waitFor();
      await over('전체 화면');
    });
    // 셋째 줄 다시 올려 보기는 일부러 거절(422)을 받는다
    assert.deepEqual(page.errors.filter((x) => !/status of 422/.test(x)), [], '화면 오류');
    assert.deepEqual(admin?.errors ?? [], [], '운영자 화면 오류');
  } catch (e) {
    await E.onFail(page, 'd-demo-scene');
    if (admin) await E.onFail(admin, 'd-demo-scene-admin');
    throw e;
  } finally {
    console.log(T.rows.map((r) => `  ${String(r.ms).padStart(6)}ms  ${r.step}`).join('\n'));
  }
});
