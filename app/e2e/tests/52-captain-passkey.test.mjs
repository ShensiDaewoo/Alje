// 흐름(G-033): 선장 패스키로 "물품 인수 확인". 실제 선장·실제 휴대전화가 아니라 Chromium 의 가상 인증기(CDP WebAuthn)로만 시험한다.
//   업체 A 가 허가서 한 줄을 등록(시연 키) → 채권 화면의 "인수 확인 화면 열기" → localhost 주소(패스키는 IP 주소에서 안 됨)에서
//   가상 인증기로 P-256 패스키 등록 → 물품 인수 확인 서명 → 서버가 검증(체인 밖)하고 해시 셋을 보인다.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import * as E from '../lib.mjs';

const T = E.timer('52 선장 패스키(가상 인증기)');
after(() => E.closeBrowser());

const LOCAL = E.BASE.replace('://127.0.0.1', '://localhost');
const HEX64 = /^[0-9a-f]{64}$/;

test('52. 가상 인증기: 선장 패스키 등록 → 물품 인수 확인 → 서버 검증(체인 밖)', async () => {
  let page = null;
  try {
    let ctx;
    ({ ctx, page } = await E.open('supplierA'));
    let fp = '';
    await T.step('업체 A: 허가서 한 줄 등록(시연 키)', async () => {
      await E.go(page, '/s/new');
      await E.fillPermitFields(page, { permitNo: E.permitNo('52'), vessel: '합성선 S-01', totalUsd: 1800, masterName: 'MASTER S-01(합성)' });
      await page.getByRole('button', { name: '다음: 사진 가리기' }).click();
      await page.getByRole('button', { name: '합성 견본으로 해 보기' }).click();
      await page.waitForFunction(() => (document.querySelector('.mask-stage canvas')?.width ?? 0) > 0);
      await page.getByRole('button', { name: '추천 칸 덮기' }).click();
      await page.locator('[data-testid="mask-confirm"]').check();
      await page.locator('text=보낼 사진:').waitFor();
      await page.getByRole('button', { name: '다음: 송장 줄' }).click();
      await E.fillLine(page, 0, { debtor: '관리회사 P(합성)', face: 1800, dueDays: 30, recipient: 'owner' });
      await page.getByRole('button', { name: '다음: 확인' }).click();
      await page.locator('[data-testid="submit"]').click();
      await page.locator('[data-line-result]').first().waitFor({ timeout: 30_000 });
      if (await page.locator('[data-line-result="bad"]').count()) assert.fail(await page.locator('#results').innerText());
      const href = await page.locator('[data-line-result="ok"] a', { hasText: '채권 기록 보기' }).first().getAttribute('href');
      fp = href.split('/notes/')[1];
      assert.match(fp, HEX64);
    });

    await T.step('채권 화면 → 인수 확인 화면, IP 주소에서는 안내만', async () => {
      await E.go(page, `/notes/${fp}`);
      await page.locator('[data-testid="open-receipt-passkey"]').click();
      await page.locator('[data-testid="receipt-passkey"]').waitFor();
      await page.locator('text=패스키는 IP 주소에서 동작하지 않습니다').waitFor();
      const note = await page.locator('[data-testid="offchain-note"]').innerText();
      assert.match(note, /체인 밖 검증/);
      assert.match(note, /가상 인증기로만 시험/);
      assert.match(note, /실제 선장, 실제 휴대전화로 시험하지 않았습니다/);
    });

    const cdp = await ctx.newCDPSession(page);
    await cdp.send('WebAuthn.enable');
    const { authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', {
      options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
    });

    await T.step('localhost 에서 가상 인증기로 선장 패스키 등록', async () => {
      await page.goto(`${LOCAL}/#/receipt/${fp}`);
      await page.locator('[data-testid="receipt-passkey"]').waitFor();
      assert.equal(await page.locator('text=패스키는 IP 주소에서 동작하지 않습니다').count(), 0);
      await E.clearToasts(page);
      await page.locator('[data-testid="passkey-enroll"]').click();
      await E.expectToastOk(page, '선장 패스키 등록');
      await page.locator('[data-testid="passkey-enrolled"]').waitFor();
      assert.match((await page.locator('[data-testid="pubkey-hash"]').innerText()).trim(), HEX64);
      const { credentials } = await cdp.send('WebAuthn.getCredentials', { authenticatorId });
      assert.equal(credentials.length, 1, '가상 인증기에 자격 증명 하나');
    });

    await T.step('물품 인수 확인: 가상 인증기 서명 → 서버 검증(체인 밖)', async () => {
      await page.fill('#receipt-items', '식료품 8상자, 청수 20톤(합성)');
      await E.clearToasts(page);
      await page.locator('[data-testid="passkey-confirm"]').click();
      await E.expectToastOk(page, '물품 인수 확인');
      const r = page.locator('[data-testid="passkey-result"]');
      await r.waitFor();
      assert.equal((await r.locator('[data-testid="verified-by"]').innerText()).trim(), '체인 밖 검증(서버)');
      assert.match(await r.innerText(), /프로그램 검증 아님/);
      assert.match((await page.locator('[data-testid="assertion-hash"]').innerText()).trim(), HEX64);
      assert.match((await page.locator('[data-testid="receipt-hash"]').innerText()).trim(), HEX64);
      const { credentials } = await cdp.send('WebAuthn.getCredentials', { authenticatorId });
      assert.ok(credentials[0].signCount >= 1, '가상 인증기가 서명했다');
      await E.shot(page, '52-passkey-receipt');
    });

    await T.step('채권 화면에 기록 1건', async () => {
      await page.goto(`${LOCAL}/#/notes/${fp}`);
      await page.locator('[data-testid="open-receipt-passkey"]').waitFor();
      await page.locator('main', { hasText: '선장 패스키 물품 인수 확인' }).first().waitFor({ timeout: 20_000 });
    });
    await cdp.send('WebAuthn.removeVirtualAuthenticator', { authenticatorId });
    assert.deepEqual(page.errors, [], '화면 오류');
  } catch (e) {
    await E.onFail(page, '52-captain-passkey');
    throw e;
  } finally {
    console.log(T.rows.map((r) => `  ${String(r.ms).padStart(6)}ms  ${r.step}`).join('\n'));
  }
});
