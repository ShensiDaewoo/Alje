// 흐름: 체인 밖 기록. 업체 허가서 → 심사 두 사람 → 선지급 → 은행 내역으로 일부만 입금 →
//   감액 종결 단추는 업체 동의가 없어 막힘(B-088) → 업체가 동의 → 매입 금융회사가 감액 종결 → 닫힘(감액).
//   채권 화면의 세 상태(A-127), 배 화면의 당사자·기항 줄 까닭·점수 이력(B-051·B-034·B-007), 채무자 고객확인(A-041),
//   다섯 이름과 지급 대리인 확인(G-044), 선장 이름 지우기(G-047), 그룹 근거(A-010),
//   공개 화면에는 입금 미확인 거르기가 없음. 화면만 쓴다.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import * as E from '../lib.mjs';

const T = E.timer('7a 체인 밖 기록');
after(() => E.closeBrowser());

test('7a. 감액 종결 업체 동의 · 세 상태 · 배와 채무자의 체인 밖 기록', async () => {
  const pages = [];
  const openAs = async (role, o) => { const r = await E.open(role, o); pages.push([role, r.page]); return r.page; };
  try {
    const face = 5000;
    const paid = 2000;
    const invoiceNo = `E2E-SHORT-${String(Date.now() % 100000).padStart(5, '0')}`;
    const permitNo = E.permitNo('7');
    let fp = '';

    const sup = await openAs('supplierA');
    await T.step('업체: 허가서 한 장 한 줄 등록(합성선 S-01, 관리회사 M)', async () => {
      await E.go(sup, '/s/new');
      await E.fillPermitFields(sup, { permitNo, vessel: '합성선 S-01', totalUsd: face, masterName: 'MASTER S-01(합성)' });
      await sup.fill('#callSign', 'SYN1X');   // ⑪ 등록기호(A-025)
      await sup.getByRole('button', { name: '다음: 사진 가리기' }).click();
      await sup.getByRole('button', { name: '합성 견본으로 해 보기' }).click();
      const canvas = sup.locator('.mask-stage canvas');
      await canvas.waitFor();
      await sup.waitForFunction(() => (document.querySelector('.mask-stage canvas')?.width ?? 0) > 0);
      await E.dragBox(sup, canvas, [356, 846], [944, 906]);
      await E.dragBox(sup, canvas, [56, 926], [944, 986]);
      await sup.locator('.mask-tools', { hasText: '안 가린 것 0개' }).waitFor();
      await sup.check('[data-testid="mask-confirm"]');
      await sup.getByRole('button', { name: '다음: 송장 줄' }).click();
      await E.fillLine(sup, 0, { invoiceNo, debtor: '관리회사 M(합성)', face, dueDays: 60, recipient: 'buyer' });
      await sup.getByRole('button', { name: '다음: 확인' }).click();
      await sup.locator('[data-testid="submit"]').click();
      const ok = sup.locator('[data-line-result="ok"]').first();
      await Promise.race([ok.waitFor({ timeout: 30_000 }), sup.locator('[data-line-result="bad"]').first().waitFor({ timeout: 30_000 }).then(async () => { throw new Error(await sup.locator('#results').innerText()); })]);
      await ok.getByRole('link', { name: '채권 기록 보기' }).click();
      await sup.waitForURL(/#\/notes\/[0-9a-f]{64}/);
      fp = sup.url().split('/notes/')[1];
      const [fc] = await Promise.all([sup.waitForEvent('filechooser'), sup.locator('[data-action="attachReceipt"]').click()]);
      await fc.setFiles({ name: '인수증-S01-7a(합성).png', mimeType: 'image/png', buffer: E.receiptPng(7) });
      await E.expectToastOk(sup, '인수증');
    });
    for (const role of ['att1', 'att2']) {
      await T.step(`${role}: 대조 서명`, async () => {
        const a = await openAs(role);
        await E.go(a, `/a/review/${fp}`);
        await a.locator('h1', { hasText: '대조' }).waitFor();
        await E.reviewAndSign(a, { permitNo, vesselId: 'SYN-S-01' });
        await E.expectToastOk(a, '자리');
        // ⑪ 등록기호와 공개 기록 호출부호를 나란히(A-025)
        await a.locator('[data-testid="callsign-row"] [data-callsign="same"]').waitFor();
        // ⑥ 해시와 회원 등록 해시(A-023)
        await a.locator('[data-testid="biz-row"] [data-biz="same"]').waitFor();
        // 서류별 발행·제시·열람(B-038): 이 역할이 처음 연 시각이 남는다
        const rows = a.locator('[data-testid="doc-times"] tr[data-doc]');
        await rows.first().waitFor();
        assert.doesNotMatch(await rows.first().locator('[data-viewed]').innerText(), /아직/);
        assert.match(await a.locator('[data-testid="doc-times"] tr[data-doc="receipt"]').innerText(), /인도 시각/);
      });
    }
    const adm = await openAs('admin');
    await T.step('매입 금융회사: 선지급(고객확인 표시는 막지 않음)', async () => {
      await E.go(adm, `/notes/${fp}`);
      await adm.locator('[data-kyc]').first().waitFor();
      await E.act(adm, 'advance');
      await E.expectToastOk(adm, '선지급');
    });
    await T.step('매입 금융회사: 은행 내역으로 일부만 입금', async () => {
      await E.go(adm, '/o/bank');
      const csv = ['paid_on,remitter,amount,memo,ref', `${E.kstToday()},관리회사 M(합성),"${paid.toLocaleString('en-US')}.00",${invoiceNo} 일부,E2E-BANK-${invoiceNo}`].join('\n') + '\n';
      await adm.locator('input[type="file"][accept*=".csv"]').setInputFiles({ name: '은행내역-7a(합성).csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
      await adm.locator('[data-testid="bank-match"]').click();
      const row = adm.locator('tr', { hasText: invoiceNo }).first();
      await row.waitFor();
      await row.locator('input[type="checkbox"]').check();
      // 둘째 길: 업체의 수납 계좌 조회 동의 기록이 없으면 경고(A-047, 막지 않음)
      await adm.locator('[data-testid="account-consent-warn"]').first().waitFor();
      await adm.locator('[data-testid="bank-apply"]').click();
      await adm.locator('dialog [data-testid="account-consent-warn"]').first().waitFor();
      await adm.locator('[data-confirm="bank-apply"]').click();
      await row.locator('.chip.ok', { hasText: '반영됨' }).waitFor({ timeout: 30_000 });
    });
    await T.step('감액 종결 단추: 업체 동의가 없어 막힘(그래도 보내기 없음)', async () => {
      await E.go(adm, `/notes/${fp}`);
      const btn = adm.locator('[data-action="settleShort"]');
      await btn.waitFor();
      assert.equal(await btn.getAttribute('aria-disabled'), 'true');
      await btn.click({ force: true });
      await adm.locator('[data-testid="offchain-hold-note"]', { hasText: '업체 동의' }).waitFor();
      assert.equal(await adm.locator('[data-force="settleShort"]').count(), 0, '체인 밖 규칙이라 그래도 보내기 단추가 없다');
      await adm.locator('[data-testid="consent-none"]').waitFor();
    });
    await T.step('채권 화면의 세 상태(업체)', async () => {
      await E.go(sup, `/notes/${fp}`);
      const st = sup.locator('[data-testid="note-states"]');
      await st.waitFor();
      const t = await st.innerText();
      assert.match(t, /입금 미확인/);
      assert.match(t, /만기 경과/);
      assert.match(t, /등록 연체정보/);
      // 역할과 체인 밖 칸을 읽은 뒤에 글자가 바뀐다
      await sup.locator('[data-testid="state-credit"]', { hasText: '등록 안 함' }).waitFor();
      await sup.locator('[data-testid="state-unpaid"]', { hasText: '만기 전' }).waitFor();
    });
    await T.step('업체: 감액 종결에 동의(체인 밖, 동의서 해시)', async () => {
      await sup.locator('[data-testid="give-consent"]').click();
      await E.expectToastOk(sup, '감액 종결 동의');
      await sup.locator('[data-testid="consent-record"]', { hasText: '업체 동의 있음' }).waitFor();
      assert.match(await sup.locator('[data-testid="consent-hash"]').innerText(), /^[0-9a-f]{10}/);
      await E.shot(sup, '7a1-consent');
    });
    await T.step('매입 금융회사: 감액 종결 → 닫힘(감액)', async () => {
      await E.go(adm, `/notes/${fp}`);
      await adm.locator('[data-action="settleShort"]', { hasText: '업체 동의 있음' }).waitFor();
      await E.act(adm, 'settleShort');
      await E.expectToastOk(adm, '감액 종결');
      await E.go(adm, `/notes/${fp}`);
      assert.match(await adm.locator('h1 .chip').first().innerText(), /닫힘/);
      await adm.locator('.wake li', { hasText: '감액 종결 업체 동의' }).waitFor();
    });

    await T.step('업체: 다섯 이름(돈 보낸 회사가 다르면 지급 대리인 확인)', async () => {
      await E.go(sup, `/notes/${fp}`);
      const box = sup.locator('[data-testid="note-parties"]');
      await box.waitFor();
      assert.match(await box.locator('[data-party="contractDebtor"]').innerText(), /관리회사 M\(합성\)/);
      assert.match(await box.locator('[data-party="owner"]').innerText(), /선주사 S-01\(합성\)/);
      assert.equal(await sup.locator('[data-testid="paying-agent"]').count(), 0);
      await sup.locator('[data-testid="parties-edit"]').click();
      await sup.fill('[data-testid="parties-form"] input[name="party-remitter"]', '송금 대행 X(합성)');
      await sup.locator('[data-testid="parties-save"]').click();
      await E.expectToastOk(sup, '다섯 이름');
      await sup.locator('[data-testid="paying-agent"]').waitFor();
    });
    await T.step('매입 금융회사: 배의 선장 이름 지우기(체인 키는 남음)', async () => {
      await E.go(adm, '/p/vessels/S-01');
      await adm.locator('[data-testid="master-names"]', { hasText: 'MASTER S-01(합성)' }).waitFor();
      await adm.locator('[data-testid="master-erase"]').click();
      await E.expectToastOk(adm, '선장 이름');
      await adm.locator('[data-testid="master-names"]', { hasText: '남은 이름이 없습니다' }).waitFor();
      await E.go(adm, `/notes/${fp}`);
      await adm.locator('dl.kv dd', { hasText: '(지움)' }).first().waitFor();
      assert.doesNotMatch(await adm.locator('main').innerText(), /MASTER S-01\(합성\)/);
    });

    const pub = await openAs('public');
    await T.step('공개: 채권 화면에는 입금 미확인 대신 안내, 목록에는 입금 미확인 거르기가 없음', async () => {
      await E.go(pub, `/notes/${fp}`);
      assert.match(await pub.locator('[data-testid="state-unpaid"]').innerText(), /업체와 매입 금융회사 쪽만/);
      assert.equal(await pub.locator('[data-testid="consent-record"], [data-testid="consent-none"]').count(), 0, '공개 화면에는 동의 칸이 없다');
      await E.go(pub, '/p/vessels/S-01');
      await pub.locator('[data-testid="vessel-parties"]').waitFor();
    });
    await T.step('배 화면: 당사자(대리점은 채무자 아님) · 기항 줄 까닭 · 점수 이력', async () => {
      const parties = await pub.locator('[data-testid="vessel-parties"]').innerText();
      assert.match(parties, /신고 대리점[\s\S]*합성 (해운|선박)대리점 [PQR][\s\S]*채무자 아님/);
      assert.match(parties, /선주사 S-01\(합성\)/);
      assert.match(parties, /관리회사 M\(합성\)/);
      assert.match(await pub.locator('[data-testid="agent-rule"]').innerText(), /대리점 일치만으로|대리점이 같다는 것만으로/);
      const lines = pub.locator('[data-testid="call-line"]');
      assert.ok(await lines.count() >= 2);
      const first = await lines.first().innerText();
      assert.match(first, /출처: /);
      assert.match(first, /기준 시각/);
      assert.match(first, /식별자: /);
      assert.match(first, /맞춤|못 맞춤/);
      await pub.locator('[data-testid="score-history"] [data-testid="score-point"]').first().waitFor();
      await E.shot(pub, '7a2-vessel');
    });
    await T.step('채무자 화면: 고객확인(공개는 날짜만, 매입 금융회사는 자료·제재 대조)', async () => {
      await E.go(pub, '/p');
      await pub.locator('table a', { hasText: '관리회사 M(합성)' }).click();
      await pub.locator('h1', { hasText: '관리회사 M(합성)' }).waitFor();
      await pub.locator('[data-testid="kyc-limited"]').waitFor();
      const url = pub.url();
      await adm.goto(url);
      await adm.locator('[data-testid="kyc-record"]').waitFor();
      const k = await adm.locator('[data-testid="kyc-record"]').innerText();
      assert.match(k, /신용조사 보고서/);
      assert.match(k, /해당 없음/);
      await adm.locator('[data-testid="kyc-edit"]').click();
      await adm.fill('[data-testid="kyc-form"] input[name="material"]', '국외기업 신용조사 보고서(합성, 다시 확인)');
      await adm.locator('[data-testid="kyc-save"]').click();
      await E.expectToastOk(adm, '고객확인');
      await adm.locator('[data-testid="kyc-record"]', { hasText: '다시 확인' }).waitFor();
      assert.match(await adm.locator('[data-testid="debtor-vessels"]').innerText(), /합성선 S-01/);
      // 그룹 근거(A-010): 매입 금융회사 쪽만 본다
      await adm.locator('[data-testid="group-basis-record"]', { hasText: '그룹 관계 확인서' }).waitFor();
      assert.equal(await pub.locator('[data-testid="group-basis"]').count(), 0, '공개 화면에는 그룹 근거가 없다');
      // 돈을 내는 쪽 여섯 경우(A-104): 매입 금융회사 쪽이 나누고, 목록에서 거른다
      await adm.locator('[data-testid="debtor-case-none"]').waitFor();
      await adm.locator('[data-testid="debtor-case-edit"]').click();
      await adm.selectOption('select[name="debtor-case"]', '3');
      await adm.locator('[data-testid="debtor-case-save"]').click();
      await E.expectToastOk(adm, '채무자 분류');
      await adm.locator('[data-testid="debtor-case-record"][data-case="3"]').waitFor();
      assert.equal(await pub.locator('[data-testid="debtor-case"]').count(), 0, '공개 화면에는 분류 칸이 없다');
      await E.go(adm, '/p');
      await adm.locator('td[data-case="3"]').first().waitFor();
      await adm.selectOption('[data-testid="case-filter"]', '3');
      await adm.locator('tr[data-debtor]', { hasText: '관리회사 M(합성)' }).waitFor();
      assert.equal(await adm.locator('td[data-case="none"]').count(), 0, '거르면 미분류 줄이 빠진다');
      await E.go(pub, '/p');
      await pub.locator('tr[data-debtor]').first().waitFor();
      assert.equal(await pub.locator('[data-testid="case-filter"]').count(), 0, '공개 목록에는 경우 거르기가 없다');
    });
    await T.step('업체: 수납 계좌 조회 동의 적기, 송장 판본 1판', async () => {
      await E.go(sup, '/s');
      await sup.locator('.dash-brief .briefrow').first().click(); // 동의 칸은 "자세히" 안에 있다
      await sup.locator('[data-testid="account-consent-none"]').waitFor();
      await sup.locator('[data-testid="account-consent-edit"]').click();
      await sup.locator('[data-testid="account-consent-save"]').click();
      await E.expectToastOk(sup, '수납 계좌 조회 동의');
      await sup.locator('[data-testid="account-consent-record"]').waitFor();
      await E.go(sup, `/notes/${fp}`);
      const v = sup.locator('[data-testid="invoice-versions"] li[data-version="1"]');
      await v.waitFor();
      assert.equal(await v.getAttribute('data-current'), '1');
      assert.match(await v.innerText(), /첫 등록/);
    });
    await T.step('목록 거르기: 업체에는 입금 미확인, 공개에는 없음', async () => {
      await E.go(sup, '/s/notes');
      const fbar = sup.locator('.nl-fbar button');
      if (await fbar.isVisible()) await fbar.click(); // 필터는 "상태 필터" 단추 뒤에 접혀 있다
      await sup.getByRole('button', { name: /^입금 미확인/ }).waitFor();
      await E.go(pub, '/p/vessels/S-01');
      assert.equal(await pub.locator('[data-unpaid]').count(), 0, '공개 배 화면에는 입금 미확인 칩이 없다');
    });
    for (const [role, p] of pages) assert.deepEqual(p.errors, [], `${role} 화면 오류`);
  } catch (e) {
    for (const [role, p] of pages) await E.onFail(p, `7a-${role}`);
    throw e;
  }
});
