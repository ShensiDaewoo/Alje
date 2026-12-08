// 같은 화면을 오프라인 모의(?mock=1, 이 브라우저 안의 가짜 서버)로: 외상 장부(390px) · 양도 통지서 · 입금 미배분.
// 모의 상태는 탭 안에만 있으므로 새로 고치지 않고 해시만 바꿔 옮겨 다닌다. 역할은 위 띠의 고르기 상자로 바꾼다.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import * as E from '../lib.mjs';

const T = E.timer('82 묶음과 장부(모의)');
after(() => E.closeBrowser());

async function hash(page, h) {
  await page.evaluate((x) => { location.hash = x; }, h);
  await page.locator(E.SCREEN).first().waitFor();
  await page.waitForFunction(() => !document.querySelector('main [aria-busy="true"]'), null, { timeout: 20_000 });
}
async function download(page, testid, scope = page) {
  const [dl] = await Promise.all([page.waitForEvent('download'), scope.locator(`[data-testid="${testid}"]`).first().click()]);
  return { name: dl.suggestedFilename(), buf: await readFile(await dl.path()) };
}
async function noSideScroll(page, where) {
  const w = await page.evaluate(() => ({ doc: document.documentElement.scrollWidth, body: document.body.scrollWidth, vw: window.innerWidth }));
  assert.ok(Math.max(w.doc, w.body) <= w.vw + 1, `${where}: 옆으로 넘침(문서 ${Math.max(w.doc, w.body)}px > 화면 ${w.vw}px)`);
}

test('82. 모의: 외상 장부 · 양도 통지서 · 입금 미배분', async () => {
  let page = null;
  try {
    ({ page } = await E.open('supplierA', { viewport: { width: 390, height: 844 }, mobile: true }));
    await T.step('모의로 열기 → 외상 장부', async () => {
      await page.goto(`${E.BASE}/?mock=1#/s/receivables`);
      await E.openFull(page); // 휴대폰에서는 요약 화면이 먼저 나온다. 「모두 보기 N건」으로 전체 화면을 연다
      await page.locator('[data-testid="receivables-list"] li').first().waitFor();
      assert.match(await page.locator('[data-testid="receivables-note"]').innerText(), /업체 자신의 장부입니다\. 점수에 들어가지 않습니다\. 줄이는 시간은 재지 않았습니다\./);
      assert.match(await page.locator('.panel', { has: page.locator('[data-testid="receivables-list"]') }).innerText(), /모의/);
      const rows = page.locator('[data-testid="receivables-list"] > li');
      const n = await rows.count();
      assert.ok(n >= 2, `모의 업체 A 채권 ${n}`);
      for (let i = 0; i < n; i++) assert.equal(await rows.nth(i).locator('[data-q="④"]').getAttribute('data-state'), 'miss', '④는 늘 미확인');
      await noSideScroll(page, '모의 외상 장부');
    });
    await T.step('모의: 목록 CSV · 일곱 질문 묶음 · 당사자 기록', async () => {
      assert.match((await download(page, 'zero-rate-csv')).buf.toString('utf8'), /원본 위치/);
      const md = (await download(page, 'seven-md', page.locator('[data-testid="receivables-list"] > li').first())).buf.toString('utf8');
      assert.match(md, /정족수는 매입 금융회사 안의 두 사람 확인 기록이고 독립 확인이 아닙니다\./);
      assert.match(md, /\| ④ 실제로 실렸는가 \| 미확인 \|/);
      const doc = JSON.parse((await download(page, 'party-export')).buf.toString('utf8').replace(/^﻿/, ''));
      assert.match(doc.note, /모의/);
      assert.match(doc.notesSha256, /^[0-9a-f]{64}$/);
    });

    await T.step('모의: 매입 금융회사 → 양도 통지서', async () => {
      await E.switchRole(page, 'admin');
      await hash(page, '/o/notices');
      await E.openFull(page); // 휴대폰 요약 화면 → 전체 화면
      const card = page.locator('[data-testid="notice-list"] li').first();
      await card.waitFor();
      assert.match(await card.innerText(), /확정일자: 빈칸/);
      const text = (await download(page, 'notice-md')).buf.toString('utf8');
      assert.match(text, /이 송장의 대금을 종전 계좌\(공급업체 명의\)로 지급하면 양수인에 대한 변제가 된다/);
      assert.match(text, /대법원 2000다2627/);
    });

    let id = '';
    const item = () => page.locator(`[data-unalloc="${id}"]`);
    await T.step('모의: 입금 $100 을 미배분으로 묶고 두 송장에 나누기', async () => {
      await hash(page, '/o/unallocated');
      // 휴대폰에서는 「주인 못 찾은 입금」 간단 화면이 먼저 나온다. 묶기와 나누기 칸은 「자세히 보기」 뒤에 있다
      await page.getByRole('button', { name: '자세히 보기', exact: true }).click();
      await page.fill('#ua-remitter', '관리회사 M(합성)');
      await page.fill('#ua-amount', '100');
      await page.fill('#ua-ref', 'MOCK-UA-1');
      await page.locator('[data-testid="unalloc-park"]').click();
      id = /(\d+)번/.exec(await page.locator('[data-testid="unalloc-msg"]').innerText())[1];
      await item().waitFor();
      const inputs = item().locator('[data-split-fp]');
      assert.ok(await inputs.count() >= 2, '열린 채권 두 개 이상');
      await inputs.nth(0).fill('60');
      await inputs.nth(1).fill('30');
      await item().locator('[data-testid="unalloc-split"]').click();
      await page.locator('[data-testid="unalloc-msg"]', { hasText: '나눔을 적었습니다' }).waitFor();
      await item().locator('[data-testid="unalloc-apply"]').click();
      await page.locator('.errbox', { hasText: '합이 같을 때만 반영합니다' }).waitFor();
      await inputs.nth(1).fill('40');
      await item().locator('[data-testid="unalloc-split"]').click();
      await page.locator('[data-testid="unalloc-msg"]', { hasText: '나눔을 적었습니다' }).waitFor();
      await item().locator('[data-testid="unalloc-apply"]').click();
      await page.locator('[data-testid="unalloc-msg"]', { hasText: '반영했습니다' }).waitFor();
      await page.locator(`[data-unalloc="${id}"][data-status="applied"]`).waitFor();
      await noSideScroll(page, '모의 입금 미배분');
    });
    await T.step('모의: 같은 송금 참조는 다시 묶지 않는다', async () => {
      await page.fill('#ua-remitter', '관리회사 M(합성)');
      await page.fill('#ua-amount', '100');
      await page.fill('#ua-ref', 'MOCK-UA-1');
      await page.locator('[data-testid="unalloc-park"]').click();
      await page.locator('.errbox', { hasText: '이미 반영했습니다' }).waitFor();
    });
    assert.deepEqual(page.errors, [], '화면 오류');
  } catch (e) {
    await E.onFail(page, '82-bundles-mock');
    throw e;
  } finally {
    await page?.context().close().catch(() => {});
  }
});
