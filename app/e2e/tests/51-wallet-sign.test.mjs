// 흐름(G-025): 지갑으로 서명. 시험이 넣은 모의 Wallet Standard 지갑(실제 지갑 앱이 아니다)으로 업체 A 자리의 허가서 등록을 끝까지 한다.
//   관리자가 /wallet 에서 모의 지갑 공개 키를 회원으로 등록(register_member, 관리자 시연 키) →
//   업체 A 가 "지갑으로 서명"을 고르고 모의 지갑을 잇는다 → /s/new 마법사로 한 줄 등록 →
//   서버가 수수료 키로 먼저 서명한 거래(202)를 화면이 모의 지갑에 맡기고(/api/tx/submit) → 로컬 검증기에 들어간다.
// 모의 지갑의 키는 이 시험(Node)이 만든 Ed25519 키다. 서명은 Node 쪽 web3.js 가 한다(page.exposeFunction).
// 대역 키(이 브라우저의 IndexedDB 키)는 잇고 "대역"이 보이는지만 본다.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { Keypair, Transaction } from '@solana/web3.js';
import * as E from '../lib.mjs';

const T = E.timer('51 지갑 서명(모의 지갑)');
after(() => E.closeBrowser());

const MOCK_NAME = '모의 지갑(e2e)';

/** 페이지가 뜨기 전에 모의 Wallet Standard 지갑을 등록한다. 서명은 window.__mockSign(Node) 에 맡긴다 */
async function addMockWallet(ctx, kp) {
  const signed = [];
  await ctx.exposeFunction('__mockSign', (b64) => {
    const tx = Transaction.from(Buffer.from(b64, 'base64'));
    signed.push({ feePayer: tx.feePayer?.toBase58(), ixs: tx.instructions.length });
    tx.partialSign(kp);
    return tx.serialize({ requireAllSignatures: true, verifySignatures: true }).toString('base64');
  });
  await ctx.addInitScript(({ name, address, pk }) => {
    const bytes = Uint8Array.from(pk);
    const account = { address, publicKey: bytes, chains: ['solana:localnet'], features: ['solana:signTransaction'] };
    const b64e = (u) => btoa(String.fromCharCode(...u));
    const b64d = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
    const wallet = {
      version: '1.0.0', name, icon: 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciLz4=',
      chains: ['solana:localnet', 'solana:devnet'], accounts: [account],
      features: {
        'standard:connect': { version: '1.0.0', connect: async () => ({ accounts: [account] }) },
        'standard:disconnect': { version: '1.0.0', disconnect: async () => {} },
        'standard:events': { version: '1.0.0', on: () => () => {} },
        'solana:signTransaction': {
          version: '1.0.0', supportedTransactionVersions: ['legacy'],
          signTransaction: async (...inputs) => Promise.all(inputs.map(async (i) => ({ signedTransaction: b64d(await window.__mockSign(b64e(i.transaction))) }))),
        },
        'hangjeok:mock': { version: '1.0.0' },
      },
    };
    const cb = ({ register }) => register(wallet);
    // Wallet Standard 등록 약속: 앱이 먼저 떴으면 바로, 나중에 뜨면 app-ready 때 받는다
    try { window.dispatchEvent(new CustomEvent('wallet-standard:register-wallet', { detail: cb })); } catch { /* 없음 */ }
    try { window.addEventListener('wallet-standard:app-ready', ({ detail: api }) => cb(api)); } catch { /* 없음 */ }
  }, { name: MOCK_NAME, address: kp.publicKey.toBase58(), pk: [...kp.publicKey.toBytes()] });
  return signed;
}

test('51. 모의 지갑: 관리자 회원 등록 → 업체 A 가 지갑으로 서명해 허가서 한 줄 등록', async () => {
  let page = null;
  try {
    const kp = Keypair.generate();
    const addr = kp.publicKey.toBase58();
    let ctx;
    ({ ctx, page } = await E.open('admin'));
    const signed = await addMockWallet(ctx, kp);

    await T.step('기본은 시연 키 모드, 위 띠에 그렇게 보인다', async () => {
      await E.go(page, '/');
      const m = page.locator('[data-testid="sign-mode"]').first();
      assert.equal(await m.getAttribute('data-mode'), 'demo');
      assert.match(await m.innerText(), /시연: 서버가 역할별 시험 키로 서명합니다/);
    });

    await T.step('관리자: /wallet 에서 모의 지갑을 잇고 업체 A 자리로 회원 등록', async () => {
      await E.go(page, '/wallet');
      await page.locator(`[data-wallet-kind="mock"]`).waitFor();
      await page.locator('[data-testid="connect-mock"]').click();
      assert.equal((await page.locator('[data-testid="wallet-address"]').innerText()).trim(), addr);
      assert.equal(await page.inputValue('#reg-wallet'), addr);
      await page.selectOption('#reg-role', 'supplierA');
      await E.clearToasts(page);
      await page.locator('[data-testid="register-wallet"]').click();
      await E.expectToastOk(page, '회원 등록');
      await page.locator('[data-testid="wallet-member"] .chip.ok', { hasText: '모의 지갑' }).waitFor({ timeout: 20_000 });
      assert.equal(signed.length, 0, '회원 등록은 관리자 시연 키로 서명한다(모의 지갑은 서명하지 않음)');
    });

    await T.step('관리자: 회원 화면에 그 지갑이 보이고, 회원 추가로 다른 지갑을 후순위 자리에 등록', async () => {
      const k2 = Keypair.generate().publicKey.toBase58();
      await E.go(page, '/o/members');
      await page.locator('td .mono', { hasText: addr.slice(0, 4) }).first().waitFor({ timeout: 20_000 });
      await page.locator('[data-testid="member-add"]').click();
      await page.locator('dialog label', { hasText: '후순위' }).click();
      await page.fill('#add-wallet', k2);
      await E.clearToasts(page);
      await page.locator('[data-confirm="member-add"]').click();
      await E.expectToastOk(page, '회원 추가');
      await page.locator('tr', { hasText: '후순위 투자자, 지갑 ' + k2.slice(0, 4) }).first().waitFor({ timeout: 20_000 });
      assert.equal(signed.length, 0, '회원 추가도 관리자 시연 키로 서명한다');
    });

    await T.step('업체 A: 지갑으로 서명 모드, 위 띠에 모의 지갑과 주소', async () => {
      await E.switchRole(page, 'supplierA');
      await E.go(page, '/wallet');
      await page.locator('label', { has: page.locator('[data-testid="mode-wallet"]') }).click();
      const m = page.locator('[data-testid="sign-mode"]').first();
      await page.waitForFunction(() => document.querySelector('[data-testid="sign-mode"]')?.getAttribute('data-mode') === 'wallet');
      const t = await m.innerText();
      assert.match(t, /모의 지갑/);
      assert.ok(t.includes(addr.slice(0, 4)), '주소 앞부분');
      await E.shot(page, '51a-wallet-mode');
    });

    const permitNo = E.permitNo('51');
    await T.step('업체 A: 허가서 마법사로 한 줄 등록(모의 지갑 서명)', async () => {
      await E.go(page, '/s/new');
      await E.fillPermitFields(page, { permitNo, vessel: '합성선 S-01', masterName: 'MASTER S-01(합성)', totalUsd: 2100 });
      await page.getByRole('button', { name: '다음: 사진 가리기' }).click();
      await page.getByRole('button', { name: '합성 견본으로 해 보기' }).click();
      await page.waitForFunction(() => (document.querySelector('.mask-stage canvas')?.width ?? 0) > 0);
      await page.getByRole('button', { name: '추천 칸 덮기' }).click();
      await page.locator('[data-testid="mask-confirm"]').check();
      await page.locator('text=보낼 사진:').waitFor();
      await page.getByRole('button', { name: '다음: 송장 줄' }).click();
      await E.fillLine(page, 0, { debtor: '관리회사 W(합성)', face: 2100, dueDays: 45, recipient: 'owner' });
      await page.getByRole('button', { name: '다음: 확인' }).click();
      await page.locator('[data-testid="submit"]').click();
      await page.locator('[data-line-result]').first().waitFor({ timeout: 60_000 });
      if (await page.locator('[data-line-result="bad"]').count()) assert.fail(await page.locator('#results').innerText());
      assert.ok(signed.length >= 1, '모의 지갑이 서명했다');
      assert.ok(signed.every((s) => s.feePayer && s.feePayer !== addr), '수수료는 서버 수수료 키가 낸다');
      await E.shot(page, '51b-registered');
    });

    await T.step('채권 항적: 업체 이름표가 모의 지갑', async () => {
      await page.locator('[data-line-result="ok"] a', { hasText: '채권 항적 보기' }).first().click();
      await page.locator('main .page').first().waitFor();
      await page.waitForFunction(() => !document.querySelector('main [aria-busy="true"]'));
      await page.locator('main', { hasText: '모의 지갑' }).first().waitFor({ timeout: 20_000 });
    });

    await T.step('대역 키: 이으면 "대역"이 보인다(서명은 하지 않음)', async () => {
      await E.go(page, '/wallet');
      await page.locator('[data-testid="connect-standin"]').click();
      await page.locator('[data-wallet-kind="standin"][data-active="true"]').waitFor();
      assert.match(await page.locator('[data-testid="sign-mode"]').first().innerText(), /대역 키/);
    });
    assert.deepEqual(page.errors, [], '화면 오류');
  } catch (e) {
    await E.onFail(page, '51-wallet-sign');
    throw e;
  } finally {
    console.log(T.rows.map((r) => `  ${String(r.ms).padStart(6)}ms  ${r.step}`).join('\n'));
  }
});
