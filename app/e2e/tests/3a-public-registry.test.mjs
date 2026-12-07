// 공개·투자자 화면과 공용 등록부(설계 시연)를 화면에서 본다.
//   1) 공개 화면: "공유 기능이 아님" 단서, 실제 기록 한 줄(체류 시간만), 배·채무자 화면에 업체 이름이 없음
//   2) 공용 등록부: 합성 금융회사 1이 잡은 지문을 2가 잡으면 체인이 거절(AlreadyClaimed), 목록에 없는 키는 NotFinancier
//   3) 값 0인 지분 정리: 단추가 막혀 있고 까닭이 보임, 그래도 보내면 프로그램이 BadStatus 로 거절
//   4) 입항 경보: 연체가 남은 배(합성선 S-03)의 합성 재입항을 운영자·심사 담당이 확정 → 배 화면에 경보(ArrivalAlert)
//   5) 출항 서명: 합성 출항 시각을 넣고 자리 0과 자리 2가 서명 → 출항 확정
// 시연 하루 = 3초. 만기 7일 + 유예 5일 = 36초를 기다리는 동안 1)–3)을 한다.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import * as E from '../lib.mjs';

const T = E.timer('3a 공개·등록부');
after(() => E.closeBrowser());

const SUPPLIER_LABELS = ['영도 선용품 A', '남항 선박용품 B'];

test('3a. 공개 화면 단서·업체 이름 가림, 공용 등록부 이중 잡기 거절, 값 0인 지분 정리 막힘, 입항 경보와 출항 서명', async () => {
  const pages = [];
  const openAs = async (role, o) => { const r = await E.open(role, o); pages.push([role, r.page]); return r.page; };
  try {
    const face = 1800;
    const invoiceNo = `E2E-INV-3A${String(Date.now() % 100000).padStart(5, '0')}`;

    // ── 업체 A: 금융 없는 짧은 만기 줄(합성선 S-03) ──
    const sup = await openAs('supplierA');
    let fp = '';
    await T.step('업체: 만기 7일 줄 등록(합성선 S-03)', async () => {
      await E.go(sup, '/s/new');
      await E.fillPermitFields(sup, { permitNo: E.permitNo('3'), vessel: '합성선 S-03', totalUsd: face, masterName: 'MASTER S-03(합성)' });
      await sup.getByRole('button', { name: '다음: 사진 가리기' }).click();
      await sup.getByRole('button', { name: '합성 견본으로 해 보기' }).click();
      await sup.waitForFunction(() => (document.querySelector('.mask-stage canvas')?.width ?? 0) > 0);
      await sup.getByRole('button', { name: '추천 칸 덮기' }).click();
      await sup.locator('[data-testid="mask-confirm"]').check();
      await sup.locator('text=보낼 사진:').waitFor();
      await sup.getByRole('button', { name: '다음: 송장 줄' }).click();
      await E.fillLine(sup, 0, { invoiceNo, debtor: '외국 법인 B(합성)', face, dueDays: 7, recipient: 'owner' });
      await sup.getByRole('button', { name: '다음: 확인' }).click();
      await sup.locator('[data-testid="submit"]').click();
      await sup.locator('[data-line-result="ok"]').first().waitFor({ timeout: 30_000 });
      await sup.locator('[data-line-result="ok"]').first().getByRole('link', { name: '채권 항적 보기' }).click();
      await sup.waitForURL(/#\/notes\/[0-9a-f]{64}/);
      fp = sup.url().split('/notes/')[1];
    });
    await T.step('업체: 인수증, 심사 담당 1·2 대조 서명', async () => {
      await E.clearToasts(sup);
      const [fc] = await Promise.all([sup.waitForEvent('filechooser'), sup.locator('[data-action="attachReceipt"]').click()]);
      await fc.setFiles({ name: '인수증-3A(합성).png', mimeType: 'image/png', buffer: E.receiptPng(31) });
      await E.expectToastOk(sup, '인수증');
      for (const [role, seat] of [['att1', 1], ['att2', 2]]) {
        const a = await openAs(role);
        await E.go(a, `/a/review/${fp}`);
        for (const q of ['q2', 'q3', 'q5', 'q7']) await a.check(`[data-q="${q}"]`);
        await a.locator('[data-testid="sign-verify"]').click();
        await E.expectToastOk(a, `자리 ${seat}`);
      }
    });

    // ── 만기를 기다리는 동안: 공개 화면 ──
    const pub = await openAs('public');
    let vkey = '';
    await T.step('공개: 개요의 단서와 실제 기록 한 줄(체류 시간만)', async () => {
      await E.go(pub, '/p');
      assert.match(await pub.locator('[data-testid="public-note"]').innerText(), /공유 기능이 아닙니다[\s\S]*회원 누구나 읽습니다[\s\S]*③/);
      const rr = await pub.locator('[data-testid="real-record"]').innerText();
      assert.match(rr, /실제 기록\(PORT-MIS\) · 시연선 V-01 · 체류 [\d.]+시간/);
      assert.doesNotMatch(rr, /20\d\d[-.]\d|HOJY|선석 \S+\d/, '날짜·선명·선석이 보이면 안 된다');
      await pub.locator('a', { hasText: '합성선 S-03' }).first().click();
      await pub.waitForURL(/#\/p\/vessels\/[0-9a-f]{64}/);
      vkey = pub.url().split('/p/vessels/')[1];
    });
    await T.step('공개: 배·채무자 화면에 업체 이름이 없음, 그룹 한도는 설정값', async () => {
      await E.go(pub, `/p/vessels/${vkey}`);
      await pub.locator('text=이 배의 채권').waitFor();
      await pub.locator('[data-testid="next-invoice"]').waitFor();
      const vt = await pub.locator('main').innerText();
      for (const s of SUPPLIER_LABELS) assert.ok(!vt.includes(s), `배 화면에 업체 이름(${s})이 보인다`);
      assert.match(vt, /관리회사 그룹 확정 시각/);
      await E.go(pub, '/p');
      await pub.locator('a', { hasText: '외국 법인 B(합성)' }).first().click();
      await pub.locator('[data-testid="debtor-use-rule"]').waitFor();
      const dt = await pub.locator('main').innerText();
      for (const s of SUPPLIER_LABELS) assert.ok(!dt.includes(s), `채무자 화면에 업체 이름(${s})이 보인다`);
      assert.match(await pub.locator('[data-testid="group-cap"]').innerText(), /선순위 순자산[\s\S]*시범 풀\(선순위 24억 원\) 기준이면 한 그룹에 4,800만 원/);
      assert.doesNotMatch(dt, /풀의 30%/);
    });

    await T.step('공용 등록부: 금융회사 1 잡기 → 금융회사 2 같은 지문 거절 → 목록에 없는 키 거절', async () => {
      await E.go(pub, '/p/registry');
      assert.match(await pub.locator('[data-testid="registry-label"]').innerText(), /시연: 선지급과 아직 연결되지 않음\(설계\)/);
      await pub.locator('[data-testid="registry-fp"]').selectOption(fp);
      await E.clearToasts(pub);
      await pub.locator('[data-testid="claim-fin1"]').click();
      await E.expectToastOk(pub, '합성 매입 금융회사 1 잡기');
      await pub.locator('[data-testid="registry-claims"]', { hasText: '합성 매입 금융회사 1' }).waitFor();
      await E.clearToasts(pub);
      await pub.locator('[data-testid="claim-fin2"]').click();
      const box = pub.locator('.errbox').first();
      await box.waitFor({ timeout: 30_000 });
      assert.match(await box.innerText(), /다른 금융회사가 이 송장 지문을 먼저 잡았습니다/);
      assert.match(await box.locator('code').innerText(), /AlreadyClaimed/);
      assert.match(await pub.locator('[data-testid="registry-last"]').innerText(), /합성 매입 금융회사 2 잡기 → 체인이 거절했습니다\(AlreadyClaimed\)/);
      // 목록에 없는 키는 아직 아무도 잡지 않은 지문으로(이미 잡힌 지문이면 계정이 있다는 거절이 먼저 난다)
      const other = await pub.locator('[data-testid="registry-fp"] option').evaluateAll((os, f) => os.map((o) => o.value).find((v) => v !== f), fp);
      assert.ok(other, '다른 지문 후보가 있어야 한다');
      await pub.locator('[data-testid="registry-fp"]').selectOption(other);
      await E.clearToasts(pub);
      await pub.locator('[data-testid="claim-outsider"]').click();
      await pub.locator('[data-testid="registry-last"]', { hasText: 'NotFinancier' }).waitFor({ timeout: 30_000 });
      assert.match(await pub.locator('.errbox').first().innerText(), /회원 금융회사 목록에 없는 키/);
      await E.shot(pub, '3a-registry');
    });

    await T.step('값 0인 지분 정리: 막힌 단추와 까닭, 그래도 보내면 BadStatus', async () => {
      await E.go(pub, '/i');
      const row = pub.locator('[data-testid="write-down-junior"]').first();
      await row.waitFor();
      assert.equal(await row.locator('[data-testid="write-down-btn"]').isDisabled(), true, '후순위 정리 단추가 막혀 있어야 한다');
      assert.match(await row.locator('[data-testid="write-down-reason"]').innerText(), /공동 준비금\(장부\)[\s\S]*0일 때만 정리합니다[\s\S]*BadStatus/);
      assert.equal(await pub.locator('[data-testid="write-down-senior"] [data-testid="write-down-btn"]').first().isDisabled(), true);
      await E.clearToasts(pub);
      await row.locator('[data-testid="write-down-force"]').click();
      const box = pub.locator('.errbox').first();
      await box.waitFor({ timeout: 30_000 });
      assert.match(await box.locator('code').innerText(), /BadStatus/);
      // 풀 화면의 단서
      const pt = await pub.locator('main').innerText();
      assert.match(pt, /지분 토큰은 어떤 권리도 표시하지 않습니다/);
      assert.doesNotMatch(pt, /운영자가 고르지 않습니다/);
      assert.match(await pub.locator('[data-testid="g2-note"]').innerText(), /상환 직전에 예치하고 직후에 빼면/);
      assert.match(await pub.locator('[data-testid="pilot-loss"]').innerText(), /4,800만/);
      assert.match(await pub.locator('[data-testid="junior-split"]').innerText(), /후순위 예치[\s\S]*상환 준비금 적립/);
    });

    // ── 만기+유예 뒤: 공개 역할이 연체 표시 → 배의 미결 연체 ──
    await T.step('공개: 만기와 유예 뒤 연체 표시', async () => {
      await E.go(pub, `/notes/${fp}`);
      await pub.waitForFunction(() => document.querySelector('[data-action="markOverdue"]')?.getAttribute('aria-disabled') === null, null, { timeout: 90_000, polling: 250 });
      await E.act(pub, 'markOverdue');
      await E.expectToastOk(pub, '연체');
    });

    // ── 운영자: 합성 재입항 기록 → 자리 0과 심사 담당 1이 입항 서명 → 경보 ──
    const adm = await openAs('admin');
    await T.step('운영자: 합성 입항 기록 한 줄 넣기, 입항 서명 두 자리', async () => {
      await E.go(adm, `/p/vessels/${vkey}`);
      await E.clearToasts(adm);
      await adm.locator('[data-testid="add-public-call"]').click();
      await E.expectToastOk(adm, '합성 공개 입항 기록');
      for (const page of [adm, await openAs('att1')]) {
        await E.go(page, '/a/vessels');
        await E.clearToasts(page);
        await page.locator('li[data-call="합성선 S-03"] [data-testid="attest-call"]').first().click();
        await E.expectToastOk(page, '입항 확인 서명');
      }
    });
    await T.step('공개: 배 화면에 입항 경보(연체 건수와 미상환 원금)', async () => {
      await E.go(pub, `/p/vessels/${vkey}`);
      const al = pub.locator('[data-testid="arrival-alert"]');
      await al.waitFor({ timeout: 20_000 });
      assert.match(await al.innerText(), /입항이 확정될 때 미결 연체 \d+건, 나가 있던 원금 \$[\d,.]+[\s\S]*ArrivalAlert/);
      assert.match(await pub.locator('[data-testid="call-alert"]').first().innerText(), /입항 때 미결 연체 \d+건, 미상환 원금/);
      await E.shot(pub, '3a-arrival-alert');
    });
    await T.step('출항: 합성 출항 시각 넣고 자리 0·자리 2 서명 → 확정', async () => {
      await E.go(adm, `/p/vessels/${vkey}`);
      await E.clearToasts(adm);
      await adm.locator('[data-testid="add-departure"]').last().click();
      await E.expectToastOk(adm, '합성 출항 시각');
      await E.clearToasts(adm);
      await adm.locator('[data-testid="attest-departure"]').last().click();
      await E.expectToastOk(adm, '출항 서명(자리 0)');
      const a2 = await openAs('att2');
      await E.go(a2, `/p/vessels/${vkey}`);
      await a2.locator('[data-testid="attest-departure"]').last().click();
      await E.expectToastOk(a2, '출항 서명(자리 2)');
      await E.go(pub, `/p/vessels/${vkey}`);
      await pub.locator('[data-testid="call-row"]', { hasText: '확정(서명 자리 0·2)' }).waitFor();
    });
    for (const [role, p] of pages) assert.deepEqual(p.errors.filter((x) => !/status of 4\d\d/.test(x)), [], `${role} 화면 오류`);
  } catch (e) {
    for (const [role, p] of pages) await E.onFail(p, `3a-${role}`);
    throw e;
  } finally {
    console.log(T.rows.map((r) => `  ${String(r.ms).padStart(6)}ms  ${r.step}`).join('\n'));
  }
});
