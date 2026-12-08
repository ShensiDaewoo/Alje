// 로컬 검증기가 secp256r1 사전 컴파일을 켜 두었는지 작은 거래 두 건으로 본다.
//   npx tsx lib/scripts/probe-secp256r1.ts [RPC URL]     기본 http://127.0.0.1:8899
// 1) 맞는 서명의 사전 컴파일 명령 하나만 든 거래 → 들어가면 켜져 있다
// 2) 내용 한 바이트를 바꾼 거래 → 거절돼야 실제로 검증한다는 뜻이다
// 로컬 주소(127.0.0.1·localhost)에만 보낸다. 수수료 SOL 은 로컬 검증기의 airdrop 으로 받는다(개발망·faucet 에는 보내지 않는다).
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { Connection, Keypair, LAMPORTS_PER_SOL, Transaction } from '@solana/web3.js';
import { P256_N, SECP256R1_PROGRAM_ID, secp256r1FromAssertion, secp256r1Instruction, base64url } from '../src/secp256r1.ts';
import { TransactionInstruction } from '@solana/web3.js';
import { confirmSignature } from '../src/tx.ts';

const url = process.argv[2] ?? 'http://127.0.0.1:8899';
if (!/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/?$/.test(url)) {
  console.error('로컬 검증기 주소만 받는다(127.0.0.1·localhost).');
  process.exit(2);
}
const conn = new Connection(url, 'confirmed');

const payer = Keypair.generate();
const air = await conn.requestAirdrop(payer.publicKey, LAMPORTS_PER_SOL);
await confirmSignature(conn, air);

const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const jwk = publicKey.export({ format: 'jwk' });
const authenticatorData = Buffer.concat([createHash('sha256').update('localhost').digest(), Buffer.from([0x05, 0, 0, 0, 1])]);
const clientDataJSON = Buffer.from(JSON.stringify({ type: 'webauthn.get', challenge: base64url(Buffer.alloc(32, 9)), origin: 'http://localhost' }));
const signed = Buffer.concat([authenticatorData, createHash('sha256').update(clientDataJSON).digest()]);
const built = secp256r1FromAssertion({
  authenticatorData, clientDataJSON, signatureDer: sign('sha256', signed, privateKey),
  publicKey: { x: Buffer.from(jwk.x!, 'base64url'), y: Buffer.from(jwk.y!, 'base64url') },
});

async function send(label: string, ix: ReturnType<typeof secp256r1Instruction>) {
  const { blockhash, lastValidBlockHeight } = await conn.getLatestBlockhash('confirmed');
  const tx = new Transaction({ feePayer: payer.publicKey, blockhash, lastValidBlockHeight }).add(ix);
  tx.sign(payer);
  try {
    const sig = await conn.sendRawTransaction(tx.serialize(), { preflightCommitment: 'confirmed' });
    const err = await confirmSignature(conn, sig, lastValidBlockHeight);
    console.log(`${label}: ${err ? `실행 오류 ${JSON.stringify(err)}` : '들어감'} (${sig})`);
    return err ? 'error' : 'ok';
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    console.log(`${label}: 보내기 전 거절 — ${msg.replace(/\s+/g, ' ').slice(0, 300)}`);
    return 'rejected';
  }
}

const version = await conn.getVersion();
console.log(`검증기 ${url} 판 ${version['solana-core']} (feature-set ${version['feature-set']})`);
const good = await send('맞는 서명', built.instruction);
const tampered = Buffer.from(built.message); tampered[tampered.length - 1] ^= 1;
const bad = await send('내용 한 바이트 바꾼 서명', secp256r1Instruction({ publicKey: built.publicKey, signature: built.signature, message: tampered }));
// 3) 같은 서명의 높은 S 표현(n − s) → 사전 컴파일이 낮은 S 만 받는지
const sHigh = P256_N - BigInt('0x' + built.signature.subarray(32).toString('hex'));
const highSig = Buffer.concat([built.signature.subarray(0, 32), Buffer.from(sHigh.toString(16).padStart(64, '0'), 'hex')]);
const lowData = built.instruction.data;
const highData = Buffer.concat([lowData.subarray(0, 49), highSig, lowData.subarray(113)]);
const high = await send('같은 서명의 높은 S 표현', new TransactionInstruction({ programId: SECP256R1_PROGRAM_ID, keys: [], data: highData }));
console.log(`높은 S: ${high === 'ok' ? '받는다' : '받지 않는다(낮은 S 로 바꿔 보내야 한다)'}`);
const verdict = good === 'ok' && bad !== 'ok' ? '켜져 있고 서명을 검증한다' : good === 'ok' ? '들어가지만 틀린 서명도 들어갔다(검증하지 않음)' : '켜져 있지 않거나 거래를 받지 않는다';
console.log(`결과: secp256r1 사전 컴파일 — ${verdict}`);
process.exit(good === 'ok' && bad !== 'ok' ? 0 : 1);
