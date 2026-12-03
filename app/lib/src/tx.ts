// 거래 보내기. 성공이면 서명, 실패면 Anchor 오류를 풀어 ApiError 모양으로 돌려준다(던지지 않는다).
// 확인은 웹소켓 구독(confirmTransaction) 대신 서명 상태를 짧게 되묻는다. 웹소켓을 열지 않으니 프로세스가 깔끔하게 끝난다.
import { Connection, Transaction, type Keypair, type TransactionError, type TransactionInstruction, SendTransactionError } from '@solana/web3.js';
import { decodeTxError, type ApiErrorShape } from './errors.ts';

export type SendResult = { ok: true; tx: string; logs: string[] } | { ok: false; error: ApiErrorShape; tx?: string };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** 서명이 confirmed 가 될 때까지 기다린다. 실행 오류가 있으면 그 오류를, 없으면 null 을 돌려준다. 블록해시가 만료되면 던진다 */
export async function confirmSignature(conn: Connection, sig: string, lastValidBlockHeight?: number, timeoutMs = 60_000): Promise<TransactionError | null> {
  const until = Date.now() + timeoutMs;
  for (let i = 0; ; i++) {
    const st = (await conn.getSignatureStatuses([sig])).value[0];
    if (st && (st.confirmationStatus === 'confirmed' || st.confirmationStatus === 'finalized')) return st.err;
    if (st?.err) return st.err;
    if (i % 10 === 9 && lastValidBlockHeight !== undefined && (await conn.getBlockHeight('confirmed')) > lastValidBlockHeight) {
      throw new Error('block height exceeded: 거래가 블록해시 만료 전에 들어가지 않았다');
    }
    if (Date.now() > until) throw new Error('block height exceeded: 확인을 기다리다 시간이 지났다');
    await sleep(i < 20 ? 100 : 300);
  }
}

export async function sendTx(
  conn: Connection,
  ixs: TransactionInstruction[],
  signers: Keypair[],
  opts: { context?: string; feePayer?: Keypair } = {},
): Promise<SendResult> {
  const payer = opts.feePayer ?? signers[0];
  const uniq = [payer, ...signers.filter((s) => !s.publicKey.equals(payer.publicKey))]
    .filter((s, i, arr) => arr.findIndex((x) => x.publicKey.equals(s.publicKey)) === i);
  let sig: string | undefined;
  try {
    const { blockhash, lastValidBlockHeight } = await conn.getLatestBlockhash('confirmed');
    const tx = new Transaction({ feePayer: payer.publicKey, blockhash, lastValidBlockHeight }).add(...ixs);
    tx.sign(...uniq);
    sig = await conn.sendRawTransaction(tx.serialize(), { preflightCommitment: 'confirmed' });
    const err = await confirmSignature(conn, sig, lastValidBlockHeight);
    if (err) {
      const got = await conn.getTransaction(sig, { commitment: 'confirmed', maxSupportedTransactionVersion: 0 }).catch(() => null);
      return { ok: false, tx: sig, error: decodeTxError(new Error(JSON.stringify(err)), got?.meta?.logMessages ?? [], opts.context) };
    }
    return { ok: true, tx: sig, logs: [] };
  } catch (e) {
    let logs: string[] = [];
    if (e instanceof SendTransactionError) {
      logs = (await e.getLogs(conn).catch(() => null)) ?? e.logs ?? [];
    }
    return { ok: false, tx: sig, error: decodeTxError(e, logs, opts.context) };
  }
}
