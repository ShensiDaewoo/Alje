// 흐름(S3 공개 원천 대역과 경보, 체인 밖): 운영자가 PORT-MIS 내려받기를 가져오고(G-030), 대조 스크립트의 후보와 이유를 본다(G-032).
// 서명 단추는 그대로 사람이 누른다. 실제 줄은 체류 시간만 보이고, 합성선과 이름이 같은 실제 줄은 받지 않는다(RealVesselSynthetic).
// 실제 줄의 출처는 키가 없으니 "파일 갱신"이고 마지막 갱신 시각이 보인다(실시간 조회는 키가 있을 때만).
// 매입 금융회사는 채무자 단위 경보와 합성 선석 표 경보를 보고(G-027, G-028), 업체는 자기 장부에서 입항 경보를 본다(G-029, 390px).
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as E from '../lib.mjs';

const T = E.timer('91 공개 원천과 경보');
after(() => E.closeBrowser());
const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const CAVEAT = '합성 선석 표(포트아이 접근은 확인하지 못했습니다)';
const MATCH_NOTE = '대조 스크립트가 후보를 찾았습니다. 서명은 운영자가 합니다.';

/** data/portmis/calls.csv(실제 PORT-MIS 내려받기)의 머리 줄과 V-01 줄(GSL NICOLETTA 2024-12-01, 체류 21.9시간) */
function realV01() {
  const lines = readFileSync(resolve(REPO, 'data/portmis/calls.csv'), 'utf8').split(/\r?\n/);
  const v01 = lines.find((l) => l.startsWith('HOJY,D5VP6,') && l.includes('2024-12-01 00:00'));
  assert.ok(v01, 'V-01 실제 줄');
  return `${lines[0]}\n${v01}\n`;
}

async function noSideScroll(page, where) {
  const w = await page.evaluate(() => ({ doc: document.documentElement.scrollWidth, body: document.body.scrollWidth, vw: window.innerWidth }));
  assert.ok(Math.max(w.doc, w.body) <= w.vw + 1, `${where}: 옆으로 넘침(문서 ${Math.max(w.doc, w.body)}px > 화면 ${w.vw}px)`);
}

test('91. 운영자 가져오기·대조 후보 → 금융회사 경보 → 업체 자기 채권 경보', async () => {
  let page = null;
  try {
    ({ page } = await E.open('att0'));
    await T.step('운영자: 입항 확인 화면과 가져오기 칸', async () => {
      await E.go(page, '/a/vessels');
      await page.locator('[data-testid="import-csv"]').waitFor();
      // 확인 대기 입항이 있으면 그 입항마다 대조 후보 상자가 붙는다
      const pending = await page.locator('[data-testid="attest-call"]').count();
      if (pending) await page.locator('[data-testid="match-box"]').first().waitFor({ timeout: 30_000 });
    });
    await T.step('운영자: 합성 예시 가져오기 → 후보가 둘(스크립트는 하나로 정하지 않음)', async () => {
      await page.locator('[data-testid="import-example"]').click();
      const csv = await page.inputValue('[data-testid="import-csv"]');
      assert.match(csv, /표기 다름/);
      assert.match(csv, /,합성\n/);
      await page.locator('[data-testid="import-run"]').click();
      const res = page.locator('[data-testid="import-result"]');
      await res.waitFor({ timeout: 30_000 });
      assert.match(await res.innerText(), /실제 0, 합성 [12]/);
      const many = page.locator('[data-testid="match-box"][data-result="many"]').first();
      await many.waitFor({ timeout: 30_000 });
      const t = await many.innerText();
      assert.match(t, /선명 불일치/);
      assert.match(t, /스크립트는 하나로 정하지 않습니다/);
      assert.ok(await many.locator('[data-testid="match-cand"]').count() >= 2);
      assert.ok(t.includes(MATCH_NOTE), '대조 스크립트 문구');
      // 대조 스크립트는 서명하지 않는다: 서명 단추가 여전히 남아 있다
      assert.ok(await page.locator('[data-testid="attest-call"]').count() > 0);
      await E.shot(page, '91a-match');
    });
    await T.step('운영자: 실제 줄(V-01)은 체류 시간만 보인다', async () => {
      await page.fill('[data-testid="import-csv"]', realV01());
      await page.selectOption('[data-testid="import-origin"]', '실제');
      await page.locator('[data-testid="import-run"]').click();
      await page.locator('[data-testid="import-result"]').waitFor({ timeout: 30_000 });
      assert.match(await page.locator('[data-testid="import-result"]').innerText(), /실제 1, 합성 0/);
      const real = page.locator('[data-testid="imported-real"]').first();
      await real.waitFor();
      const t = await real.innerText();
      assert.match(t, /체류 21\.9시간/);
      assert.match(t, /날짜, 시각, 선석, 선명, 신고 대리점은 보이지 않습니다/);
      const list = await page.locator('[data-testid="imported-list"]').innerText();
      for (const leak of ['HOJY', 'D5VP6', 'GSL NICOLETTA', '2024-12-01', '신항 2부두 2선석', '한국머스크']) assert.ok(!list.includes(leak), `실제 줄 노출: ${leak}`);
    });
    await T.step('운영자: 실제 줄의 출처(키가 없으면 파일 갱신)와 마지막 갱신 시각', async () => {
      const bar = page.locator('[data-testid="live-source"]');
      await bar.waitFor();
      assert.equal(await bar.getAttribute('data-mode'), '파일 갱신');
      assert.match(await page.locator('[data-testid="live-updated"]').innerText(), /마지막 갱신 \d{4}-\d{2}-\d{2} \d{2}:\d{2}\(한국 시각, 파일 갱신\)/);
      await page.locator('[data-testid="live-refresh"]').click();
      await page.locator('[data-testid="live-error"]', { hasText: 'PORTMIS_SERVICE_KEY' }).waitFor({ timeout: 30_000 });
      assert.match(await bar.innerText(), /실제 응답은 아직 받아 보지 못했습니다/);
    });
    await T.step('운영자: 합성선과 호출부호가 같은 실제 줄은 받지 않는다', async () => {
      await page.fill('[data-testid="import-csv"]', 'vessel,callsign,name,flag,arr,dep,berth,agent\nSYN-S-03,SYN3X,합성선 S-03,PA,2026-11-01 08:00,2026-11-02 05:54,b,a\n');
      await page.selectOption('[data-testid="import-origin"]', '실제');
      await page.locator('[data-testid="import-run"]').click();
      await page.locator('.error, [role="alert"]', { hasText: 'RealVesselSynthetic' }).first().waitFor({ timeout: 30_000 });
    });
    await T.step('매입 금융회사: 경보 화면(채무자 단위, 합성 선석 표)', async () => {
      await E.switchRole(page, 'admin');
      await E.go(page, '/o/alerts');
      await page.locator('h1', { hasText: '경보(체인 밖)' }).waitFor();
      const body = await page.locator('main').innerText();
      assert.match(body, /대리점이 같다는 것만으로는 잇지 않습니다/);
      await page.locator('[data-testid="debtor-index"]').waitFor({ state: 'attached' });
      assert.match(await page.locator('[data-testid="berth-caveat"]').innerText(), new RegExp(CAVEAT.replace(/[()]/g, '\\$&')));
      for (const a of await page.locator('[data-testid="berth-alert"]').all()) assert.ok((await a.innerText()).endsWith(CAVEAT), '선석 경보마다 합성 표시');
      await E.shot(page, '91b-alerts');
    });
    await T.step('심사 담당: 채무자 경보는 금융회사 화면에만', async () => {
      await E.switchRole(page, 'att1');
      await E.go(page, '/o/alerts');
      assert.equal(await page.locator('[data-testid="debtor-alerts"], [data-testid="debtor-alerts-empty"]').count(), 0);
    });
    assert.deepEqual(page.errors.filter((x) => !/status of 4\d\d/.test(x)), [], '화면 오류');
  } catch (e) {
    await E.onFail(page, '91-sources');
    throw e;
  } finally {
    console.log(T.rows.map((r) => `  ${String(r.ms).padStart(6)}ms  ${r.step}`).join('\n'));
  }
});

test('91. 업체: 장부에서 내 채권 입항 경보(390px)', async () => {
  let page = null;
  try {
    ({ page } = await E.open('supplierB', { viewport: { width: 390, height: 844 }, mobile: true }));
    await T.step('합성 예시 대조 → 입항 경보', async () => {
      await E.go(page, '/s/ledger');
      await E.openFull(page); // 휴대폰에서는 요약 화면이 먼저 나온다. 「자세히 보기」로 전체 화면을 연다
      await page.locator('[data-testid="ledger-sample"]').click();
      await page.waitForFunction(() => (document.querySelector('#ledger-invoices')?.value ?? '').includes('INV-7001-1'));
      await page.locator('[data-testid="ledger-run"]').click();
      await page.locator('[data-testid="ledger-counts"]').waitFor({ timeout: 20_000 });
      await page.locator('[data-testid="own-alerts-run"]').click();
      const box = page.locator('[data-testid="own-alerts"]');
      await box.waitFor({ timeout: 20_000 });
      assert.match(await box.innerText(), /체인에 보내지 않고 점수에 들어가지 않습니다/);
      for (const a of await page.locator('[data-testid="own-alert"]').all()) assert.match(await a.innerText(), /^송장 INV-\S+, .+, 남은 .+, 만기 \d{4}-\d{2}-\d{2}, .+ 입항 \d{4}-\d{2}-\d{2}\(합성 기록\)$/);
      await noSideScroll(page, '자기 채권 경보');
      await E.shot(page, '91c-own-alerts');
    });
    assert.deepEqual(page.errors, [], '화면 오류');
  } catch (e) {
    await E.onFail(page, '91-own-alerts');
    throw e;
  }
});
