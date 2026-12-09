// 흐름: 업체 A 허가서(사진 가림) → 송장 줄 → 인수증 → 심사 담당 1·2 대조 → 운영자 선지급 → 은행 CSV 대조·반영 → 닫힘
// 화면만 쓴다. 업체 화면은 다른 창의 서명을 서버 알림(SSE)으로 새로 그리는지도 본다.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import * as E from '../lib.mjs';

const T = E.timer('a 흐름');
after(() => E.closeBrowser());

test('a. 허가서에서 닫힘까지(업체 → 심사 두 사람 → 운영자 → 은행 내역)', async () => {
  const pages = [];
  const openAs = async (role, o) => { const r = await E.open(role, o); pages.push([role, r.page]); return r.page; };
  try {
    const face = 6400;
    const invoiceNo = `E2E-INV-${String(Date.now() % 100000).padStart(5, '0')}`;
    const permitNo = E.permitNo('1');

    // ── 시작 값: 공개 채무자 화면, 업체 대시보드 ──
    const pub = await openAs('public');
    const before = await T.step('시작 값 읽기(공개·업체)', async () => {
      await E.go(pub, '/p');
      await pub.locator('table a', { hasText: '관리회사 M(합성)' }).click();
      await pub.locator('h1', { hasText: '관리회사 M(합성)' }).waitFor();
      const onTime = Number(await pub.locator('dl.kv dt:text-is("제때") + dd').first().innerText());
      const score = Number(/: (\d+)점/.exec(await pub.locator('svg.gauge').getAttribute('aria-label'))[1]);
      return { onTime, score, debtorUrl: pub.url() };
    });

    const sup = await openAs('supplierA');
    const reserve0 = await T.step('업체 대시보드', async () => {
      await E.go(sup, '/s');
      return E.dollars(await E.figValue(sup, '유보금'));
    });

    // ── 업체: 허가서 마법사 ──
    let fp = '';
    await T.step('업체: 허가서 칸', async () => {
      await E.go(sup, '/s/new');
      await E.fillPermitFields(sup, { permitNo, vessel: '합성선 S-01', totalUsd: face, masterName: 'MASTER S-01(합성)' });
      await sup.getByRole('button', { name: '다음: 사진 가리기' }).click();
    });
    await T.step('업체: 사진 가리기(주민번호·주소 칸을 끌어서 덮기)', async () => {
      await sup.getByRole('button', { name: '합성 견본으로 해 보기' }).click();
      const canvas = sup.locator('.mask-stage canvas');
      await canvas.waitFor();
      await sup.waitForFunction(() => (document.querySelector('.mask-stage canvas')?.width ?? 0) > 0);
      // 합성 견본(1000×1400)의 주민등록번호 칸(364,854 572×46)과 주소 칸(64,934 872×46)을 조금 넉넉히 덮는다
      await E.dragBox(sup, canvas, [356, 846], [944, 906]);
      await E.dragBox(sup, canvas, [56, 926], [944, 986]);
      await sup.locator('.mask-tools', { hasText: '상자 2개' }).waitFor();
      await sup.locator('.mask-tools', { hasText: '안 가린 것 0개' }).waitFor();
      await sup.check('[data-testid="mask-confirm"]');
      await sup.locator('text=보낼 사진:').waitFor();
      await E.shot(sup, 'a1-mask');
      await E.readmeShot(sup, '1-supplier-mask', { top: 'ol.stepper' });
      await sup.getByRole('button', { name: '다음: 송장 줄' }).click();
    });
    await T.step('업체: 송장 줄과 미리보기', async () => {
      await E.fillLine(sup, 0, { invoiceNo, debtor: '관리회사 M(합성)', face, dueDays: 60, recipient: 'owner' });
      const q = sup.locator('[data-line-card="0"] [data-testid="quote"]');
      await q.locator('.tag', { hasText: '서버 계산' }).waitFor();
      await q.locator('text=받을 돈').waitFor();
      assert.doesNotMatch(await q.innerText(), /FirstDealNotClosed|DebtorNotConfirmed/, '이 업체–채무자는 첫 거래가 닫혀 있어야 한다');
      await E.shot(sup, 'a2-line');
      await sup.getByRole('button', { name: '다음: 확인' }).click();
    });
    await T.step('업체: 허가서 저장과 등록', async () => {
      await sup.locator('[data-testid="submit"]').click();
      const ok = sup.locator('[data-line-result="ok"]').first();
      await Promise.race([ok.waitFor({ timeout: 30_000 }), sup.locator('[data-line-result="bad"]').first().waitFor({ timeout: 30_000 }).then(async () => { throw new Error(await sup.locator('#results').innerText()); })]);
      await ok.getByRole('link', { name: '채권 기록 보기' }).click();
      await sup.waitForURL(/#\/notes\/[0-9a-f]{64}/);
      fp = sup.url().split('/notes/')[1];
      await sup.locator('h1', { hasText: '합성선 S-01' }).waitFor();
      assert.match(await sup.locator('h1 .chip').first().innerText(), /등록됨/);
    });
    await T.step('업체: 인수증 붙이기(파일 고르기)', async () => {
      const [fc] = await Promise.all([sup.waitForEvent('filechooser'), sup.locator('[data-action="attachReceipt"]').click()]);
      await fc.setFiles({ name: '인수증-S01(합성).png', mimeType: 'image/png', buffer: E.receiptPng(3) });
      await E.expectToastOk(sup, '인수증');
      await sup.locator('.panel:has(h2:has-text("서류"))').locator('li', { hasText: '인수증' }).waitFor();
    });

    // ── 심사 담당 1·2: 대조 화면 ──
    for (const [role, seat] of [['att1', 1], ['att2', 2]]) {
      await T.step(`심사 담당 ${seat}: 대기열 → 대조 → 서명`, async () => {
        const a = await openAs(role);
        await E.go(a, '/a');
        await a.locator(`[data-queue-fp="${fp}"]`).getByRole('link', { name: '대조하기' }).click();
        await a.locator('h1', { hasText: '대조' }).waitFor();
        // 왼쪽: 가린 사본이 실제로 읽힌다
        const img = a.locator('img[alt="업체가 올린 가린 적재허가서 사본"]');
        await img.waitFor();
        await a.waitForFunction(() => (document.querySelector('img[alt="업체가 올린 가린 적재허가서 사본"]')?.naturalWidth ?? 0) > 100);
        assert.match(await a.locator('table.vals').innerText(), /관리회사 M\(합성\)/);
        const sign = a.locator('[data-testid="sign-verify"]');
        assert.equal(await sign.isDisabled(), true, '점검표 전에는 서명 단추가 꺼져 있다');
        // 원본 허가번호와 선박 번호(합성 식별자)로 허가 지문을 다시 맞추고 ②③⑤⑦·외부 양도를 확인한다
        await E.reviewChecks(a, { permitNo, vesselId: 'SYN-S-01' });
        await E.shot(a, `a3-review-${seat}`);
        if (seat === 1) await E.readmeShot(a, '2-attestor-review');
        await sign.click();
        await E.expectToastOk(a, `자리 ${seat}`);
        await a.locator('p', { hasText: `자리 ${seat}의 서명이 체인에 있습니다` }).waitFor();
      });
      // 업체 화면은 새로 고치지 않아도 서명 수가 바뀐다(SSE)
      await T.step(`업체 화면이 서명 ${seat}/2 를 알림으로 받음`, async () => {
        await sup.locator('.panel:has(h2:text-is("서명"))').locator('.chip', { hasText: `${seat}/2 정족수` }).waitFor({ timeout: 15_000 });
      });
    }

    // ── 매입 금융회사(관리자 키): 선지급 ──
    const adm = await openAs('admin');
    await T.step('매입 금융회사: 선지급', async () => {
      await E.go(adm, '/o');
      const row = adm.locator(`[data-advance-fp="${fp}"]`);
      await row.waitFor();
      await row.locator('[data-action="advance"]').click();
      await adm.locator('dialog .money-move').waitFor();
      await E.shot(adm, 'a4-advance');
      await adm.locator('[data-confirm="advance"]').click();
      await E.expectToastOk(adm, '선지급');
      await E.go(adm, `/notes/${fp}`);
      assert.match(await adm.locator('h1 .chip').first().innerText(), /선지급됨/);
    });

    // ── 매입 금융회사: 은행 내역 CSV → 금액·참조로 후보 찾기 → 줄마다 확인해 고르기 → 반영 ──
    await T.step('매입 금융회사: 은행 내역 올리기와 금액·참조 일치(확인 필요)', async () => {
      await E.go(adm, '/o/bank');
      const csv = [
        'paid_on,remitter,amount,memo,ref',
        `${E.kstToday()},관리회사 M(합성),"${face.toLocaleString('en-US')}.00",${invoiceNo} 선용품 대금,E2E-BANK-${invoiceNo}`,
        `${E.kstToday()},모르는 회사(합성),500.00,,E2E-BANK-X-${invoiceNo}`,
      ].join('\n') + '\n';
      await adm.locator('input[type="file"][accept*=".csv"]').setInputFiles({ name: '은행내역-e2e(합성).csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
      await adm.locator('text=올린 파일:').waitFor();
      await adm.locator('[data-testid="bank-match"]').click();
      const row = adm.locator('tr[data-confidence="exact"]', { hasText: invoiceNo });
      await row.waitFor();
      assert.match(await row.innerText(), /일치\(확인 필요\)/);
      assert.doesNotMatch(await row.innerText(), /자동/);
      // 미리 고르지 않는다. 사람이 줄마다 확인하고 고른다
      assert.equal(await row.locator('input[type="checkbox"]').isChecked(), false);
      await row.locator('input[type="checkbox"]').check();
      await adm.locator('tr[data-confidence="none"]', { hasText: '못 찾음' }).waitFor();
      await E.shot(adm, 'a5-bank');
      await E.readmeShot(adm, '3-operator-bank');
    });
    await T.step('운영자: 상환 반영', async () => {
      await adm.locator('[data-testid="bank-apply"]').click();
      await adm.locator('[data-confirm="bank-apply"]').click();
      await adm.locator('tr[data-confidence="exact"]', { hasText: invoiceNo }).locator('.chip.ok', { hasText: '반영됨' }).waitFor({ timeout: 30_000 });
    });
    await T.step('채권이 닫힘', async () => {
      await E.go(adm, `/notes/${fp}`);
      assert.match(await adm.locator('h1 .chip').first().innerText(), /닫힘/);
      assert.match(await adm.locator('[data-testid="next-step"]').innerText(), /닫혔습니다/);
      await adm.locator('.wake li', { hasText: '은행 내역 대조 상환' }).waitFor();
      await E.shot(adm, 'a6-closed');
      await E.readmeShot(adm, '4-note-wake', { top: '.grid-2' });
    });

    // ── 바뀐 숫자: 업체 대시보드, 공개 채무자 화면 ──
    await T.step('업체 대시보드의 유보금이 늘어남', async () => {
      await E.go(sup, '/s');
      // 역할 자료(유보금)는 서버 알림을 받은 뒤 다시 읽는다. 바쁜 기계에서는 조금 늦을 수 있어 기다린다
      let reserve1 = E.dollars(await E.figValue(sup, '유보금'));
      for (let i = 0; i < 30 && Math.abs(reserve1 - reserve0 - face * 0.02) >= 0.01; i++) {
        await sup.waitForTimeout(500);
        reserve1 = E.dollars(await E.figValue(sup, '유보금'));
      }
      assert.ok(Math.abs(reserve1 - reserve0 - face * 0.02) < 0.01, `유보금 ${reserve0} → ${reserve1} (액면의 2% = ${face * 0.02})`);
      await sup.locator(`a.nrow[data-fp="${fp}"] .chip`, { hasText: '닫힘' }).waitFor();
      await E.shot(sup, 'a7-dashboard');
    });
    await T.step('업체: 양식 7 실적표 만들기와 CSV 내려받기', async () => {
      await E.go(sup, '/s/report');
      await sup.locator('[data-testid="form7-make"]').click();
      const table = sup.locator('table.tbl');
      await table.waitFor();
      assert.ok((await table.innerText()).includes(permitNo), '내 허가번호(전체)가 표에 있다');
      const [dl] = await Promise.all([sup.waitForEvent('download'), sup.locator('[data-testid="form7-download"]').click()]);
      assert.match(dl.suggestedFilename(), /\.csv$/);
      const buf = await (await import('node:fs/promises')).readFile(await dl.path());
      assert.deepEqual([...buf.subarray(0, 3)], [0xef, 0xbb, 0xbf], 'UTF-8 BOM 하나');
      assert.notDeepEqual([...buf.subarray(3, 6)], [0xef, 0xbb, 0xbf], 'BOM 이 두 번 붙지 않는다');
      assert.ok(buf.toString('utf8').includes(permitNo), 'CSV 에 허가번호');
    });
    await T.step('공개 채무자 화면의 제때 횟수와 점수가 오름', async () => {
      await pub.goto(before.debtorUrl);
      await pub.locator('h1', { hasText: '관리회사 M(합성)' }).waitFor();
      const onTime = Number(await pub.locator('dl.kv dt:text-is("제때") + dd').first().innerText());
      const score = Number(/: (\d+)점/.exec(await pub.locator('svg.gauge').getAttribute('aria-label'))[1]);
      assert.equal(onTime, before.onTime + 1, '제때 횟수');
      assert.ok(score > before.score, `점수 ${before.score} → ${score}`);
      await pub.locator(`a.nrow[data-fp="${fp}"]`).waitFor();
      await E.shot(pub, 'a8-debtor');
    });
    for (const [role, p] of pages) assert.deepEqual(p.errors, [], `${role} 화면 오류`);
  } catch (e) {
    for (const [role, p] of pages) await E.onFail(p, `a-${role}`);
    throw e;
  } finally {
    console.log(T.rows.map((r) => `  ${String(r.ms).padStart(6)}ms  ${r.step}`).join('\n'));
  }
});
