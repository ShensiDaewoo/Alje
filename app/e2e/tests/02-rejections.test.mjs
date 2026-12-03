// 거절 네 가지를 화면에서 보고, 한국어 문장과 프로그램 오류 이름이 함께 보이는지 본다.
//   1) 같은 허가 줄을 두 번 올림(AlreadyInUse)
//   2) 대조 서명 전에 선지급(NoEvidence)
//   3) 승인 전 투자자(investor2)의 예치(AccountFrozen)
//   4) 공개 조회 역할(남)이 선지급한 짧은 만기 채권을 반영 기간 안에 두 번 연체 표시:
//      첫 번째는 연체 원금에만 넣고(상태는 선지급됨, 손상), 두 번째는 PostingLagNotOver 로 거절
// 시연 하루 = 3초. 만기 10일(30초) + 유예 5일(15초) 뒤 반영 기간 3일(9초) 안에 두 번 부른다.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import * as E from '../lib.mjs';

const T = E.timer('b 거절');
after(() => E.closeBrowser());

test('b. 거절이 화면에 한국어로 보임(같은 줄 두 번, 대조 전 선지급, 승인 전 예치, 반영 기간 안 연체 표시 두 번)', async () => {
  const pages = [];
  const openAs = async (role, o) => { const r = await E.open(role, o); pages.push([role, r.page]); return r.page; };
  try {
    const face = 3200;
    const dueDays = 10;
    const invoiceNo = `E2E-INV-B${String(Date.now() % 100000).padStart(5, '0')}`;

    // ── 업체 A: 만기가 짧은 줄 하나 등록 ──
    const sup = await openAs('supplierA');
    await T.step('업체: 만기 10일(시연 30초) 줄 등록', async () => {
      await E.go(sup, '/s/new');
      await E.fillPermitFields(sup, { permitNo: E.permitNo('2'), vessel: '합성선 S-03', totalUsd: face, masterName: 'MASTER S-03(합성)' });
      await sup.getByRole('button', { name: '다음: 사진 가리기' }).click();
      await sup.getByRole('button', { name: '합성 견본으로 해 보기' }).click();
      await sup.waitForFunction(() => (document.querySelector('.mask-stage canvas')?.width ?? 0) > 0);
      await sup.getByRole('button', { name: '추천 칸 덮기' }).click();
      await sup.locator('[data-testid="mask-confirm"]').check();
      await sup.locator('text=보낼 사진:').waitFor();
      await sup.getByRole('button', { name: '다음: 송장 줄' }).click();
      await E.fillLine(sup, 0, { invoiceNo, debtor: '관리회사 M(합성)', face, dueDays, recipient: 'owner' });
      await sup.getByRole('button', { name: '다음: 확인' }).click();
      await sup.locator('[data-testid="submit"]').click();
      await sup.locator('[data-line-result="ok"]').first().waitFor({ timeout: 30_000 });
    });

    await T.step('거절 1: 같은 줄을 다시 보냄 → AlreadyInUse', async () => {
      await E.clearToasts(sup);
      await sup.locator('[data-testid="resend"]').click();
      const bad = sup.locator('[data-line-result="bad"]').first();
      await bad.waitFor({ timeout: 30_000 });
      const box = bad.locator('.errbox');
      assert.match(await box.innerText(), /같은 허가 건의 같은 줄이 이미 등록돼 있습니다/);
      assert.match(await box.locator('code').innerText(), /AlreadyInUse/);
      // 거절 알림도 뜬다
      await sup.locator('.toast.bad').first().waitFor();
    });

    let fp = '';
    await T.step('업체: 채권 화면으로', async () => {
      await sup.locator('[data-line-result="ok"]').first().getByRole('link', { name: '채권 항적 보기' }).click();
      await sup.waitForURL(/#\/notes\/[0-9a-f]{64}/);
      fp = sup.url().split('/notes/')[1];
      await sup.locator('h1', { hasText: '합성선 S-03' }).waitFor();
    });

    // ── 운영자: 대조 서명 전 선지급 ──
    const adm = await openAs('admin');
    await T.step('거절 2: 대조 전 선지급 → NoEvidence', async () => {
      await E.go(adm, `/notes/${fp}`);
      const btn = adm.locator('[data-action="advance"]');
      assert.equal(await btn.getAttribute('aria-disabled'), 'true', '대조 전에는 선지급 단추가 막혀 있다');
      await btn.click({ force: true });
      await adm.locator('.popbox', { hasText: '지금은 할 수 없습니다' }).waitFor();
      const box = await E.forceRejected(adm, 'advance');
      assert.match(await box.innerText(), /선지급 실행 거절: 증빙이 없어/);
      assert.match(await box.locator('code').innerText(), /NoEvidence/);
      assert.match(await box.innerText(), /[가-힣]/);
      // 항적에도 거절이 남는다
      await adm.locator('.wake li.rej', { hasText: '거절' }).first().waitFor();
    });

    // ── 인수증, 대조 두 사람, 선지급 ──
    await T.step('업체: 인수증', async () => {
      await E.clearToasts(sup);
      const [fc] = await Promise.all([sup.waitForEvent('filechooser'), sup.locator('[data-action="attachReceipt"]').click()]);
      await fc.setFiles({ name: '인수증-S03(합성).png', mimeType: 'image/png', buffer: E.receiptPng(7) });
      await E.expectToastOk(sup, '인수증');
    });
    for (const [role, seat] of [['att1', 1], ['att2', 2]]) {
      await T.step(`심사 담당 ${seat}: 대조 서명`, async () => {
        const a = await openAs(role);
        await E.go(a, `/a/review/${fp}`);
        for (const q of ['q2', 'q3', 'q5', 'q7']) await a.check(`[data-q="${q}"]`);
        await a.locator('[data-testid="sign-verify"]').click();
        await E.expectToastOk(a, `자리 ${seat}`);
      });
    }
    await T.step('운영자: 선지급(만기 전)', async () => {
      await E.go(adm, `/notes/${fp}`);
      await E.act(adm, 'advance');
      await E.expectToastOk(adm, '선지급');
      await adm.locator('h1 .chip', { hasText: '선지급됨' }).waitFor();
    });

    // ── 승인 전 투자자의 예치(만기를 기다리는 동안) ──
    await T.step('거절 3: 승인 전 투자자의 예치 → AccountFrozen', async () => {
      const inv = await openAs('investor2');
      await E.go(inv, '/i');
      await inv.locator('text=운영자 승인 전입니다').waitFor();
      await inv.fill('#pamt', '1000');
      await inv.locator('[data-testid="deposit"]').click();
      await inv.locator('[data-confirm="deposit"]').click();
      const box = inv.locator('.errbox').first();
      await box.waitFor({ timeout: 30_000 });
      assert.match(await box.innerText(), /지분 계좌가 동결돼 있습니다/);
      assert.match(await box.locator('code').innerText(), /AccountFrozen/);
      await inv.locator('.toast.bad', { hasText: '예치 거절' }).waitFor();
    });

    // ── 공개 조회 역할: 만기+유예가 지나면 연체 표시 두 번 ──
    const pub = await openAs('public');
    await T.step('공개: 만기와 유예가 지나기를 기다림(단추가 열릴 때까지)', async () => {
      await E.go(pub, `/notes/${fp}`);
      const btn = pub.locator('[data-action="markOverdue"]');
      await btn.waitFor();
      assert.equal(await btn.getAttribute('aria-disabled'), 'true', '만기 전에는 막혀 있다');
      assert.match(await btn.getAttribute('title'), /만기와 유예가 지나야/);
      // 새로 고치지 않아도 화면이 시연 반나절(1.5초)마다 다시 읽어 단추를 연다
      await pub.waitForFunction(() => document.querySelector('[data-action="markOverdue"]')?.getAttribute('aria-disabled') === null, null, { timeout: 90_000, polling: 250 });
      assert.match(await btn.innerText(), /연체 원금에만 넣기/);
    });
    await T.step('공개: 첫 번째 연체 표시 → 연체 원금에만 넣음(상태는 선지급됨)', async () => {
      await pub.locator('[data-action="markOverdue"]').click();
      await pub.locator('dialog', { hasText: '연체 원금에 넣을까요?' }).waitFor();
      await pub.locator('[data-confirm="markOverdue"]').click();
      await E.expectToastOk(pub, '연체');
      await pub.locator('h1 [data-impaired]', { hasText: '손상' }).waitFor();
      assert.match(await pub.locator('h1 .chip').first().innerText(), /선지급됨/);
    });
    await T.step('거절 4: 반영 기간 안 두 번째 연체 표시 → PostingLagNotOver', async () => {
      const btn = pub.locator('[data-action="markOverdue"]');
      await pub.waitForFunction(() => document.querySelector('[data-action="markOverdue"]')?.getAttribute('aria-disabled') === 'true');
      assert.match(await btn.getAttribute('title'), /입금 반영 기간/);
      const box = await E.forceRejected(pub, 'markOverdue');
      assert.match(await box.innerText(), /입금 반영 기간/);
      assert.match(await box.locator('code').innerText(), /PostingLagNotOver/);
      assert.match(await pub.locator('h1 .chip').first().innerText(), /선지급됨/, '거절 뒤에도 상태는 그대로');
      await E.shot(pub, 'b1-posting-lag');
      await E.readmeShot(pub, '5-public-posting-lag');
    });
    await T.step('운영자 화면: 손상 표시와 풀의 손상 원금', async () => {
      await E.go(adm, `/notes/${fp}`);
      await adm.locator('h1 [data-impaired]').waitFor();
      assert.match(await adm.locator('[data-testid="next-step"]').innerText(), /연체 원금에 넣었습니다/);
      await E.go(adm, '/i');
      assert.ok(E.dollars(await E.figValue(adm, '손상 원금')) > 0, '풀의 손상 원금이 0보다 크다');
    });
    for (const [role, p] of pages) assert.deepEqual(p.errors.filter((x) => !/status of 4\d\d/.test(x)), [], `${role} 화면 오류`);
  } catch (e) {
    for (const [role, p] of pages) await E.onFail(p, `b-${role}`);
    throw e;
  } finally {
    console.log(T.rows.map((r) => `  ${String(r.ms).padStart(6)}ms  ${r.step}`).join('\n'));
  }
});
