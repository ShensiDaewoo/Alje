// 흐름(S2): 체인 밖 묶음과 장부. 업체 A 가 한 허가 건의 두 줄(같은 채무자)을 올리고, 심사 담당 1·2 대조, 매입 금융회사가 둘 다 선지급한 뒤
//   업체: 외상 장부(390px) — 문구, ①~⑦ 칩(④는 늘 미확인), 입금 상태, 영세율 목록·묶음, 연체 묶음, 당사자 기록, 일곱 질문 묶음 내려받기
//   매입 금융회사: 양도 통지서(같은 쌍의 두 송장이 한 장) · 입금 미배분(합이 다르면 거절, 같으면 송장마다 상환, 나누는 동안 화면 보류)
// 화면만 쓴다.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import * as E from '../lib.mjs';

const T = E.timer('81 외상 장부·통지서·입금 미배분');
after(() => E.closeBrowser());

const QUORUM = '정족수는 매입 금융회사 안의 두 사람 확인 기록이고 독립 확인이 아닙니다.';
const SECOND_PATH = '이 송장의 대금을 종전 계좌(공급업체 명의)로 지급하면 양수인에 대한 변제가 된다';

async function noSideScroll(page, where) {
  const w = await page.evaluate(() => ({ doc: document.documentElement.scrollWidth, body: document.body.scrollWidth, vw: window.innerWidth }));
  assert.ok(Math.max(w.doc, w.body) <= w.vw + 1, `${where}: 옆으로 넘침(문서 ${Math.max(w.doc, w.body)}px > 화면 ${w.vw}px)`);
}
async function download(page, testid, scope = page) {
  const [dl] = await Promise.all([page.waitForEvent('download'), scope.locator(`[data-testid="${testid}"]`).first().click()]);
  return { name: dl.suggestedFilename(), buf: await readFile(await dl.path()) };
}

test('81. 외상 장부(390px) · 양도 통지서 · 입금 미배분(합이 같을 때만 반영)', async () => {
  const pages = [];
  const openAs = async (role, o) => { const r = await E.open(role, o); pages.push([role, r.page]); return r.page; };
  try {
    const tag = String(Date.now() % 100000).padStart(5, '0');
    const inv = [`E2E-RCV-${tag}-1`, `E2E-RCV-${tag}-2`];
    const faces = [4000, 6000];
    const permitNo = E.permitNo('8');
    const fps = [];

    // ── 업체: 한 허가 건, 두 줄 ──
    const sup = await openAs('supplierA');
    await T.step('업체: 허가서 두 줄 등록', async () => {
      await E.go(sup, '/s/new');
      await E.fillPermitFields(sup, { permitNo, vessel: '합성선 S-01', totalUsd: faces[0] + faces[1], masterName: 'MASTER S-01(합성)' });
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
      await E.fillLine(sup, 0, { invoiceNo: inv[0], debtor: '관리회사 M(합성)', face: faces[0], dueDays: 60, recipient: 'owner' });
      await sup.getByRole('button', { name: '줄 추가' }).click();
      await E.fillLine(sup, 1, { invoiceNo: inv[1], debtor: '관리회사 M(합성)', face: faces[1], dueDays: 60, recipient: 'owner' });
      await sup.getByRole('button', { name: '다음: 확인' }).click();
      await sup.locator('[data-testid="submit"]').click();
      await sup.locator('[data-line-result]').nth(1).waitFor({ timeout: 40_000 });
      if (await sup.locator('[data-line-result="bad"]').count()) throw new Error(await sup.locator('#results').innerText());
      for (const a of await sup.locator('[data-line-result="ok"] a', { hasText: '채권 기록 보기' }).all()) fps.push((await a.getAttribute('href')).split('/notes/')[1]);
      assert.equal(fps.length, 2);
    });
    await T.step('업체: 인수증 두 장', async () => {
      for (const [i, fp] of fps.entries()) {
        await E.go(sup, `/notes/${fp}`);
        await E.clearToasts(sup);
        const [fc] = await Promise.all([sup.waitForEvent('filechooser'), sup.locator('[data-action="attachReceipt"]').click()]);
        await fc.setFiles({ name: `인수증-RCV${i + 1}(합성).png`, mimeType: 'image/png', buffer: E.receiptPng(10 + i) });
        await E.expectToastOk(sup, '인수증');
        await sup.locator('.panel:has(h2:has-text("서류"))').locator('li', { hasText: '인수증' }).waitFor();
      }
    });
    for (const [role, seat] of [['att1', 1], ['att2', 2]]) {
      await T.step(`심사 담당 ${seat}: 두 줄 대조 서명`, async () => {
        const a = await openAs(role);
        for (const fp of fps) {
          await E.go(a, `/a/review/${fp}`);
          await a.locator('h1', { hasText: '대조' }).waitFor();
          await E.clearToasts(a);
          await E.reviewAndSign(a, { permitNo, vesselId: 'SYN-S-01' });
          await E.expectToastOk(a, `자리 ${seat}`);
        }
      });
    }
    const adm = await openAs('admin');
    await T.step('매입 금융회사: 두 줄 선지급', async () => {
      for (const fp of fps) {
        await E.go(adm, '/o');
        const row = adm.locator(`[data-advance-fp="${fp}"]`);
        await row.waitFor();
        await E.clearToasts(adm);
        await row.locator('[data-action="advance"]').click();
        await adm.locator('[data-confirm="advance"]').click();
        await E.expectToastOk(adm, '선지급');
      }
    });

    // ── 업체: 외상 장부(390px) ──
    const phone = await openAs('supplierA', { viewport: { width: 390, height: 844 }, mobile: true });
    await T.step('업체: 외상 장부 — 문구, ④ 미확인, 입금 없음, 다음 할 일', async () => {
      await E.go(phone, '/s/receivables');
      await E.openFull(phone); // 휴대폰에서는 요약 화면이 먼저 나온다. 「모두 보기 N건」으로 전체 화면을 연다
      assert.ok(await phone.locator('[data-testid="receivables-note"]').isVisible(), '외상 장부 안내 문구가 보인다');
      assert.equal((await phone.locator('[data-testid="receivables-note"]').innerText()).trim(), '업체 자신의 장부입니다. 점수에 들어가지 않습니다. 줄이는 시간은 재지 않았습니다.');
      for (const [i, fp] of fps.entries()) {
        const li = phone.locator(`li[data-fp="${fp}"]`);
        await li.waitFor();
        assert.equal(await li.getAttribute('data-invoice'), inv[i]);
        assert.equal(await li.getAttribute('data-pay'), 'none');
        const q4 = li.locator('[data-q="④"]');
        assert.equal(await q4.getAttribute('data-state'), 'miss');
        assert.match(await q4.innerText(), /미확인/);
        assert.equal(await li.locator('[data-q="②"]').getAttribute('data-state'), 'ok');
        assert.match(await li.innerText(), /허가 [^ ]*\*/, '허가 신청번호는 가린다');
        assert.match(await li.locator('[data-testid="receivable-next"]').innerText(), /만기를 기다립니다/);
      }
      await noSideScroll(phone, '외상 장부');
      await E.shot(phone, '81a-receivables');
    });
    await T.step('업체: 영세율 목록(CSV)·묶음(zip)', async () => {
      const csv = await download(phone, 'zero-rate-csv');
      const text = csv.buf.toString('utf8');
      assert.match(text, /원본 위치/);
      assert.ok(text.includes(inv[0]) && text.includes(inv[1]));
      const zip = await download(phone, 'zero-rate-zip');
      assert.equal(zip.buf.subarray(0, 4).toString('hex'), '504b0304');
      assert.ok(zip.buf.includes(Buffer.from('영세율첨부목록.csv')));
    });
    await T.step('업체: 연체 등록 신청 묶음(만기 전이라 담은 송장 없음)', async () => {
      await phone.locator('[data-testid="overdue-load"]').click();
      const r = phone.locator('[data-testid="overdue-result"]');
      await r.waitFor();
      assert.match(await phone.locator('[data-testid="overdue-note"]').innerText(), /등록 신청은 업체가 조회회사에 직접 합니다/);
      const md = await download(phone, 'overdue-md');
      assert.match(md.buf.toString('utf8'), /외국 법인 등록 가능 여부는 확인하지 않았습니다/);
    });
    await T.step('업체: 당사자 기록(서버 없이 다시 셀 해시)', async () => {
      const j = await download(phone, 'party-export');
      const doc = JSON.parse(j.buf.toString('utf8').replace(/^﻿/, ''));
      assert.equal(doc.notesSha256, createHash('sha256').update(JSON.stringify(doc.notes)).digest('hex'));
      assert.ok(doc.notes.some((n) => n.invoiceNo === inv[0] && n.txs.some((t) => t.action === 'advance' && t.tx)));
    });
    await T.step('업체: 일곱 질문 묶음(.md)', async () => {
      const md = await download(phone, 'seven-md', phone.locator(`li[data-fp="${fps[0]}"]`));
      const text = md.buf.toString('utf8');
      assert.ok(text.includes(QUORUM), '머리말');
      assert.match(text, /\| ④ 실제로 실렸는가 \| 미확인 \|/);
      assert.ok(text.includes(inv[0]));
      await E.go(phone, `/notes/${fps[0]}`);
      await phone.locator('.nd-brief .briefrow').click(); // 휴대폰 채권 화면은 요약이 먼저다. 「채권 및 증빙 상세」로 전체 화면을 연다
      assert.equal((await phone.locator('[data-testid="seven-quorum"]').innerText()).trim(), QUORUM);
      await noSideScroll(phone, '채권 상세의 묶음 상자');
    });

    // ── 매입 금융회사: 양도 통지서 ──
    await T.step('매입 금융회사: 양도 통지서 — 같은 쌍의 두 송장이 한 장', async () => {
      await E.go(adm, '/o/notices');
      assert.match(await adm.locator('[data-testid="notices-after"]').innerText(), /통지는 양도 뒤에 합니다\(대법원 2000다2627\)/);
      const card = adm.locator('[data-testid="notice-list"] li', { hasText: inv[0] });
      await card.waitFor();
      assert.match(await card.innerText(), new RegExp(inv[1]));
      assert.match(await card.innerText(), /확정일자: 빈칸/);
      const md = await download(adm, 'notice-md');
      const text = md.buf.toString('utf8');
      assert.ok(text.includes(SECOND_PATH));
      assert.match(text, /확정일자: _{5,}/);
      assert.match(text, /sha256 [0-9a-f]{64}/);
      // 보낸 날 적기(체인 밖): 안 보냄 → 보냄으로 적기 → 보냄 날짜
      assert.equal(await card.locator('[data-sent]').getAttribute('data-sent'), 'no');
      await card.locator('[data-testid="notice-sent-one"]').click();
      await adm.locator('[data-confirm="notice-sent"]').click();
      await card.locator('[data-sent="yes"]').waitFor({ timeout: 20_000 });
      assert.match(await card.locator('[data-sent]').innerText(), /^보냄 \d{4}-\d{2}-\d{2}$/);
      await E.shot(adm, '81b-notices');
    });

    // ── 매입 금융회사: 입금 미배분 ──
    let id = '';
    const item = () => adm.locator(`[data-unalloc="${id}"]`);
    await T.step('매입 금융회사: 한 입금($10,000)을 미배분으로 묶기', async () => {
      await E.go(adm, '/o/unallocated');
      assert.match(await adm.locator('[data-testid="unalloc-hold-note"]').innerText(), /프로그램 상태가 아닙니다/);
      await adm.fill('#ua-remitter', '관리회사 M(합성)');
      await adm.fill('#ua-amount', '10000');
      await adm.fill('#ua-ref', `E2E-UA-${tag}`);
      await adm.fill('#ua-memo', `${inv[0]} ${inv[1]} 합쳐서`);
      await adm.locator('[data-testid="unalloc-park"]').click();
      const msg = await adm.locator('[data-testid="unalloc-msg"]').innerText();
      id = /(\d+)번/.exec(msg)[1];
      await item().waitFor();
      assert.equal(await item().getAttribute('data-status'), 'open');
    });
    await T.step('합이 다르게 나누면(4,000 + 5,000) 보류만 걸리고 반영은 거절', async () => {
      await item().locator(`[data-split-fp="${fps[0]}"]`).fill('4000');
      await item().locator(`[data-split-fp="${fps[1]}"]`).fill('5000');
      assert.match(await item().locator('[data-testid="unalloc-live"]').innerText(), /합이 같아야 반영합니다/);
      await item().locator('[data-testid="unalloc-split"]').click();
      await adm.locator('[data-testid="unalloc-msg"]', { hasText: '나눔을 적었습니다' }).waitFor();
      // 저장한 나눔을 다시 읽은 뒤의 차이(입금 10,000 − 나눈 합 9,000)
      await item().locator('[data-testid="unalloc-diff"]', { hasText: /^\$1,000(\.00)?$/ }).waitFor();
      // 업체 화면에도 보류(앱 화면 표시)가 보인다
      await E.go(phone, '/s/receivables');
      await E.openFull(phone);
      await phone.locator(`li[data-fp="${fps[1]}"] [data-testid="receivable-hold"]`).waitFor();
      assert.match(await phone.locator(`li[data-fp="${fps[1]}"] [data-testid="receivable-hold"]`).innerText(), new RegExp(`입금 배분 중\\(미배분 ${id}번\\)`));
      await item().locator('[data-testid="unalloc-apply"]').click();
      await adm.locator('.errbox', { hasText: '합이 같을 때만 반영합니다' }).waitFor();
      assert.equal(await item().getAttribute('data-status'), 'open');
    });
    await T.step('합이 같게(4,000 + 6,000) 나누면 송장마다 상환', async () => {
      await item().locator(`[data-split-fp="${fps[1]}"]`).fill('6000');
      await item().locator('[data-testid="unalloc-split"]').click();
      await adm.locator('[data-testid="unalloc-msg"]', { hasText: '나눔을 적었습니다' }).waitFor();
      await item().locator('[data-testid="unalloc-apply"]').click();
      await adm.locator('[data-testid="unalloc-msg"]', { hasText: '반영했습니다' }).waitFor({ timeout: 40_000 });
      await adm.locator(`[data-unalloc="${id}"][data-status="applied"]`).waitFor();
      await E.shot(adm, '81c-unallocated');
      for (const fp of fps) {
        await E.go(adm, `/notes/${fp}`);
        assert.match(await adm.locator('h1 .chip').first().innerText(), /닫힘/);
      }
    });
    await T.step('업체 장부: 둘 다 전액, 보류 없음', async () => {
      await E.go(phone, '/s/receivables');
      await E.openFull(phone);
      for (const fp of fps) {
        const li = phone.locator(`li[data-fp="${fp}"]`);
        await li.waitFor();
        assert.equal(await li.getAttribute('data-pay'), 'full');
        assert.equal(await li.locator('[data-testid="receivable-hold"]').count(), 0);
      }
      await noSideScroll(phone, '반영 뒤 외상 장부');
    });
    await T.step('같은 송금 참조는 다시 묶지 않는다', async () => {
      await E.go(adm, '/o/unallocated');
      await adm.fill('#ua-remitter', '관리회사 M(합성)');
      await adm.fill('#ua-amount', '10000');
      await adm.fill('#ua-ref', `E2E-UA-${tag}`);
      await adm.locator('[data-testid="unalloc-park"]').click();
      await adm.locator('.errbox', { hasText: '이미 반영했습니다' }).waitFor();
    });
    for (const [role, p] of pages) assert.deepEqual(p.errors.filter((x) => !/status of 4\d\d/.test(x)), [], `${role} 화면 오류`);
  } catch (e) {
    for (const [role, p] of pages) await E.onFail(p, `81-${role}`);
    throw e;
  } finally {
    for (const [, p] of pages) await p.context().close().catch(() => {});
  }
});
