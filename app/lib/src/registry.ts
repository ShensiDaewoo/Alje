// 공용 등록부(programs/registry, 설계 시연) 클라이언트: 프로그램 주소, PDA, 명령 셋, 계정 해독, 오류 표.
// 등록부는 알제(hangjeok)과 이어져 있지 않다. 알제의 선지급은 등록부를 부르지 않는다(연결은 설계).
import { PublicKey, SystemProgram, TransactionInstruction, type AccountMeta } from '@solana/web3.js';
import { accountDisc, bytes32, disc, pk, u32 } from './encode.ts';

/** programs/registry/src/lib.rs 의 declare_id! */
export const REGISTRY_PROGRAM_ID = new PublicKey('4rufgeKnwvwi1xD8djoC6FsA71h4GPpszoWLaXnqHmDJ');
/** 회원 금융회사 목록의 최대 길이(MAX_FINANCIERS) */
export const REGISTRY_MAX_FINANCIERS = 8;

const find = (...seeds: Buffer[]) => PublicKey.findProgramAddressSync(seeds, REGISTRY_PROGRAM_ID)[0];
export const REGISTRY_CONFIG = find(Buffer.from('config'));
export const claimPda = (fingerprint: Uint8Array) => find(Buffer.from('claim'), bytes32(fingerprint, '송장 지문'));

const acc = (pubkey: PublicKey, w = false, s = false): AccountMeta => ({ pubkey, isWritable: w, isSigner: s });
const rix = (name: string, keys: AccountMeta[], ...data: Buffer[]) =>
  new TransactionInstruction({ programId: REGISTRY_PROGRAM_ID, keys, data: Buffer.concat([disc(name), ...data]) });

/** 등록부 명령 이름 셋 */
export const REGISTRY_INSTRUCTIONS = ['set_financiers', 'claim', 'release'] as const;

/** 회원 금융회사 목록을 통째로 정한다. 설정이 없으면 만들고 처음 서명한 키가 등록부 관리자가 된다 */
export const setFinanciers = (a: { admin: PublicKey; financiers: PublicKey[] }) =>
  rix('set_financiers', [acc(a.admin, true, true), acc(REGISTRY_CONFIG, true), acc(SystemProgram.programId)],
    u32(a.financiers.length), ...a.financiers.map(pk));

/** 송장을 잡는다(지문당 계정 하나라 먼저 들어온 금융회사만 성공). 목록에 없는 키는 NotFinancier */
export const claim = (a: { financier: PublicKey; fingerprint: Uint8Array }) =>
  rix('claim', [acc(a.financier, true, true), acc(REGISTRY_CONFIG), acc(claimPda(a.fingerprint), true), acc(SystemProgram.programId)],
    bytes32(a.fingerprint, '송장 지문'));

/** 잡은 송장을 놓는다(잡은 금융회사만) */
export const release = (a: { financier: PublicKey; fingerprint: Uint8Array }) =>
  rix('release', [acc(a.financier, true, true), acc(claimPda(a.fingerprint), true)], bytes32(a.fingerprint, '송장 지문'));

export type RegistryConfig = { admin: PublicKey; financiers: PublicKey[]; bump: number };
export type RegistryClaim = { financier: PublicKey; claimedTs: bigint; bump: number };

function checkDisc(buf: Buffer, name: string) {
  if (!buf.subarray(0, 8).equals(accountDisc(name))) throw new Error(`${name} 계정이 아니다(구분자 불일치)`);
}
export function decodeRegistryConfig(data: Uint8Array): RegistryConfig {
  const b = Buffer.from(data);
  checkDisc(b, 'RegistryConfig');
  const admin = new PublicKey(b.subarray(8, 40));
  const n = b.readUInt32LE(40);
  const financiers = Array.from({ length: n }, (_, i) => new PublicKey(b.subarray(44 + 32 * i, 76 + 32 * i)));
  return { admin, financiers, bump: b[44 + 32 * n] };
}
export function decodeRegistryClaim(data: Uint8Array): RegistryClaim {
  const b = Buffer.from(data);
  checkDisc(b, 'Claim');
  return { financier: new PublicKey(b.subarray(8, 40)), claimedTs: b.readBigInt64LE(40), bump: b[48] };
}

/** programs/registry/src/lib.rs 의 RegistryError(번호는 6000부터. 알제 오류 번호와 겹치므로 이름으로 찾는다) */
export const REGISTRY_ERRORS = [
  { code: 'NotClaimant', number: 6000, message: '이 송장을 잡은 매입 금융회사만 놓을 수 있습니다', hint: '잡은 금융회사의 키로 놓으세요.' },
  { code: 'NotFinancier', number: 6001, message: '등록부의 회원 금융회사 목록에 없는 키는 송장을 잡을 수 없습니다', hint: '등록부 관리자가 목록에 넣은 금융회사만 송장을 잡습니다.' },
  { code: 'NotAdmin', number: 6002, message: '등록부 관리자만 회원 금융회사 목록을 바꿀 수 있습니다', hint: '등록부 설정을 처음 만든 키로 하세요.' },
  { code: 'TooManyFinanciers', number: 6003, message: '회원 금융회사 목록이 너무 깁니다', hint: `목록은 ${REGISTRY_MAX_FINANCIERS}곳까지입니다.` },
] as const;

/** 거래 로그에서 등록부 오류를 찾는다. 같은 지문을 두 번째로 잡으면 계정 만들기가 "이미 있는 계정"으로 실패한다(AlreadyClaimed) */
export function registryErrorFromLogs(logs: string[]): { code: string; number?: number; message: string; hint?: string } | null {
  const text = logs.join('\n');
  const m = text.match(/Error Code: (\w+)\. Error Number: (\d+)/);
  if (m) {
    const e = REGISTRY_ERRORS.find((x) => x.code === m[1]);
    if (e) return { code: e.code, number: e.number, message: e.message, hint: e.hint };
  }
  if (/already in use/.test(text)) {
    return {
      code: 'AlreadyClaimed', message: '다른 금융회사가 이 송장 지문을 먼저 잡았습니다(지문의 계정이 이미 있습니다)',
      hint: '먼저 잡은 금융회사가 놓기 전에는 다른 금융회사가 잡을 수 없습니다.',
    };
  }
  return null;
}
