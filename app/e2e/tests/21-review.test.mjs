// 심사 화면의 막음과 체인 밖 심사 기록(S2):
//   1) 원본 허가번호가 다르면 다시 만든 허가 지문이 달라 서명 단추가 꺼진다
//   2) 보완 요청 → 업체 회신 → 요청이 닫히고 서명할 수 있다(그동안 매입 금융회사 화면은 "보완 대기")
//   3) 두 사람이 서명한 뒤 한 사람이 ⑦을 거두면 "매입 보류"가 보이고 매입 금융회사는 화면에서 선지급할 수 없다
//      (프로그램 상태가 아니라 체인 밖 규칙이므로 "그래도 보내기" 단추도 없다). 다시 확인하면 풀린다
//   4) 발주 회사 칸이 빈 줄은 서명 단추가 꺼지고 "그래도 보내서" 시연 단추만 있다
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import * as E from '../lib.mjs';

const T = E.timer('21 심사');
after(() => E.closeBrowser());

const fpOf = (href) => (href ?? '').match(/[0-9a-f]{64}/)?.[0] ?? '';

test('21. 허가 지문 불일치·보완 요청·매입 보류·빈 발주 회사 칸', async () => {
  const pages = [];
  const openAs = async (role, o) => { const r = await E.open(role, o); pages.push([role, r.page]); return r.page; };
  try {
    const permitNo = E.permitNo('21');
    const stamp = String(Date.now() % 100000).padStart(5, '0');

    // ── 업체 A: 줄 두 개(줄 2는 발주 회사 칸 비움) ──
    const sup = await openAs('supplierA');
    let fp1 = '';
    let fp2 = '';
    await T.step('업체: 줄 둘 등록(줄 2 발주 회사 칸 비움)', async () => {
      await E.go(sup, '/s/new');
      await E.fillPermitFields(sup, { permitNo, vessel: '합성선 S-01', totalUsd: 5000, masterName: 'MASTER S-01(합성)' });
      await sup.getByRole('button', { name: '다음: 사진 가리기' }).click();
      await sup.getByRole('button', { name: '합성 견본으로 해 보기' }).click();
      await sup.waitForFunction(() => (document.querySelector('.mask-stage canvas')?.width ?? 0) > 0);
      await sup.getByRole('button', { name: '추천 칸 덮기' }).click();
      await sup.locator('[data-testid="mask-confirm"]').check();
      await sup.locator('text=보낼 사진:').waitFor();
      await sup.getByRole('button', { name: '다음: 송장 줄' }).click();
      await E.fillLine(sup, 0, { invoiceNo: `E2E-INV-R${stamp}1`, debtor: '관리회사 M(합성)', face: 3000, dueDays: 60, recipient: 'owner' });
      await sup.getByRole('button', { name: '줄 추가' }).click();
      await E.fillLine(sup, 1, { line: 2, invoiceNo: `E2E-INV-R${stamp}2`, debtor: '', face: 1500, dueDays: 60, recipient: 'owner' });
      await sup.getByRole('button', { name: '다음: 확인' }).click();
      await sup.locator('[data-testid="submit"]').click();
      await sup.waitForFunction(() => document.querySelectorAll('[data-line-result="ok"]').length === 2, null, { timeout: 60_000 });
      const links = sup.locator('[data-line-result="ok"]').getByRole('link', { name: '채권 항적 보기' });
      fp1 = fpOf(await links.nth(0).getAttribute('href'));
      fp2 = fpOf(await links.nth(1).getAttribute('href'));
      assert.ok(fp1 && fp2 && fp1 !== fp2, '두 줄의 채권 지문');
    });
    for (const [fp, seed] of [[fp1, 21], [fp2, 22]]) {
      await T.step(`업체: 인수증(${fp.slice(0, 6)})`, async () => {
        await E.go(sup, `/notes/${fp}`);
        // 해시만 바뀌면 앞 채권 화면이 잠깐 남는다. 이 채권 화면이 그려진 뒤에 누른다
        await sup.locator(`main .page[data-fp="${fp}"]`).waitFor();
        await E.clearToasts(sup);
        const [fc] = await Promise.all([sup.waitForEvent('filechooser'), sup.locator('[data-action="attachReceipt"]').click()]);
        await fc.setFiles({ name: `인수증-R${seed}(합성).png`, mimeType: 'image/png', buffer: E.receiptPng(seed) });
        await E.expectToastOk(sup, '인수증');
      });
    }

    // ── 1) 허가 지문 불일치 ──
    const a1 = await openAs('att1');
    await T.step('심사 담당 1: 원본 허가번호가 다르면 서명 단추가 꺼진다', async () => {
      await E.go(a1, `/a/review/${fp1}`);
      const sign = a1.locator('[data-testid="sign-verify"]');
      await E.reviewChecks(a1, { permitNo: `${permitNo}X`, vesselId: 'SYN-S-01', match: false });
      assert.equal(await sign.isDisabled(), true, '불일치면 서명하지 않는다');
      assert.match(await a1.locator('[data-testid="sign-blocker"]').innerText(), /허가 지문이 채권의 허가 지문과 다릅니다/);
      assert.match(await a1.locator('[data-testid="sign-guide"]').innerText(), /사는 날에만 서명합니다\. 서명은 거둘 수 없습니다/);
      assert.ok((await a1.locator('[data-testid="copy-chip"]').count()) >= 2, '②③에 "사본 대조 · 세관 확인 아님"');
      await E.shot(a1, '21-permit-mismatch');
    });

    // ── 2) 보완 요청 왕복 ──
    await T.step('심사 담당 1: 보완 요청(체인 밖)', async () => {
      await a1.selectOption('[data-testid="supp-doc"]', 'permit');
      await a1.fill('[data-testid="supp-reason"]', '다시 만든 허가 지문이 다릅니다. 원본 허가번호를 확인해 다시 내 주세요(합성)');
      await E.clearToasts(a1);
      await a1.locator('[data-testid="supp-send"]').click();
      await E.expectToastOk(a1, '보완 요청');
      await a1.locator('[data-supp-status="open"]').first().waitFor();
      assert.match(await a1.locator('[data-testid="sign-blocker"]').innerText(), /보완 요청 1건/);
    });
    const adm = await openAs('admin');
    await T.step('매입 금융회사: 보완 대기 중에는 선지급 단추가 막힌다', async () => {
      await E.go(adm, `/notes/${fp1}`);
      await adm.locator('[data-testid="purchase-hold"][data-hold="SupplementOpen"]').waitFor();
      assert.equal(await adm.locator('[data-action="advance"]').getAttribute('aria-disabled'), 'true');
    });
    await T.step('업체: 보완 요청에 회신', async () => {
      await E.go(sup, `/notes/${fp1}`);
      const li = sup.locator('[data-supp-status="open"]').first();
      await li.waitFor();
      const id = await li.getAttribute('data-supp-id');
      assert.match(await li.innerText(), /원본 허가번호를 확인해/);
      await sup.fill(`[data-testid="supp-answer-text-${id}"]`, '원본 허가번호를 확인해 다시 냈습니다(합성)');
      await sup.locator(`[data-testid="supp-answer-${id}"]`).click();
      await sup.locator(`[data-supp-id="${id}"][data-supp-status="answered"]`).waitFor();
    });

    // ── 두 사람 서명 ──
    await T.step('심사 담당 1: 회신 뒤 맞는 허가번호로 서명', async () => {
      await E.go(a1, `/a/review/${fp1}`);
      await E.reviewAndSign(a1, { permitNo, vesselId: 'SYN-S-01' });
      await E.expectToastOk(a1, '자리 1');
    });
    const a2 = await openAs('att2');
    await T.step('심사 담당 2: 서명', async () => {
      await E.go(a2, `/a/review/${fp1}`);
      await E.reviewAndSign(a2, { permitNo, vesselId: 'SYN-S-01' });
      await E.expectToastOk(a2, '자리 2');
      await a2.locator('[data-testid="save-checks"]').waitFor();
    });

    // ── 3) ⑦을 거두면 매입 보류 ──
    await T.step('심사 담당 2: ⑦ 확인을 거두고 점검표만 다시 저장', async () => {
      const q7 = a2.locator('[data-q="q7"]');
      await a2.waitForFunction(() => document.querySelector('[data-q="q7"]')?.checked === true);
      await q7.uncheck();
      await E.clearToasts(a2);
      await a2.locator('[data-testid="save-checks"]').click();
      await E.expectToastOk(a2, '점검표');
    });
    await T.step('매입 금융회사: 매입 보류가 보이고 화면에서 선지급할 수 없다', async () => {
      await E.go(adm, `/notes/${fp1}`);
      await adm.locator('[data-testid="purchase-hold"][data-hold="PurchaseHold"]').waitFor();
      assert.match(await adm.locator('[data-testid="hold-chip"]').innerText(), /매입 보류/);
      const btn = adm.locator('[data-action="advance"]');
      assert.equal(await btn.getAttribute('aria-disabled'), 'true', '매입 보류면 선지급 단추가 막혀 있다');
      await btn.click({ force: true });
      await adm.locator('[data-testid="offchain-hold-note"]').waitFor();
      assert.equal(await adm.locator('[data-force="advance"]').count(), 0, '체인 밖 규칙이라 그래도 보내기 단추가 없다');
      await E.shot(adm, '21-purchase-hold');
      // 선지급 대기열에서도 같은 줄이 "지금 사지 못하는 줄"로 보인다
      await E.go(adm, '/o');
      await adm.locator(`[data-hold-code="PurchaseHold"]`).first().waitFor();
    });
    await T.step('심사 담당 2: ⑦을 다시 확인 → 매입 보류가 풀린다', async () => {
      await E.go(a2, `/a/review/${fp1}`);
      await a2.waitForFunction(() => document.querySelector('[data-q="q7"]') && document.querySelector('[data-q="q7"]').checked === false);
      await a2.locator('[data-q="q7"]').check();
      await E.clearToasts(a2);
      await a2.locator('[data-testid="save-checks"]').click();
      await E.expectToastOk(a2, '점검표');
      await E.go(adm, `/notes/${fp1}`);
      assert.equal(await adm.locator('[data-testid="purchase-hold"]').count(), 0);
      await adm.waitForFunction(() => document.querySelector('[data-action="advance"]')?.getAttribute('aria-disabled') === null, null, { timeout: 10_000 });
    });

    // ── 4) 빈 발주 회사 칸 ──
    await T.step('심사 담당 1: 발주 회사 칸이 빈 줄은 서명하지 않는다', async () => {
      await E.go(a1, `/a/review/${fp2}`);
      await E.reviewChecks(a1, { permitNo, vesselId: 'SYN-S-01' });
      await a1.locator('[data-testid="debtor-empty"]').waitFor();
      assert.equal(await a1.locator('[data-testid="sign-verify"]').isDisabled(), true);
      assert.match(await a1.locator('[data-testid="sign-blocker"]').innerText(), /발주 회사 칸이 비어/);
      await a1.locator('[data-testid="sign-anyway"]').waitFor();
      await E.shot(a1, '21-debtor-empty');
    });
    for (const [role, p] of pages) assert.deepEqual(p.errors.filter((x) => !/status of 4\d\d/.test(x)), [], `${role} 화면 오류`);
  } catch (e) {
    for (const [role, p] of pages) await E.onFail(p, `21-${role}`);
    throw e;
  } finally {
    console.log(T.rows.map((r) => `  ${String(r.ms).padStart(6)}ms  ${r.step}`).join('\n'));
  }
});
