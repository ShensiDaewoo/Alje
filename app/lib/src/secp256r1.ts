// Solana secp256r1 사전 컴파일 명령(SIMD-0075)을 WebAuthn 확인 응답(assertion)에서 만든다.
//
// 패스키(P-256)가 서명한 내용은 authenticatorData ‖ sha256(clientDataJSON)이다(WebAuthn 7.2절 20단계).
// 사전 컴파일 명령은 그 내용(message), 압축 공개 키(33바이트), 서명 r‖s(64바이트, 낮은 S)를 한 명령 안에 담는다.
// 프로그램은 명령 sysvar 에서 이 명령을 찾아 공개 키와 내용을 맞춰 본다(docs/passkey-onchain-spec.md).
//
// 명령 데이터 배치(solana-secp256r1-program 의 new_secp256r1_instruction 과 같다):
//   [0]      서명 수(u8) = 1
//   [1]      채움(u8) = 0
//   [2..16]  Secp256r1SignatureOffsets(u16 LE 일곱 개): signature_offset, signature_instruction_index,
//            public_key_offset, public_key_instruction_index, message_data_offset, message_data_size, message_instruction_index
//   [16..49] 압축 공개 키(33)
//   [49..113] 서명 r‖s(64)
//   [113..]  내용
// 명령 번호 칸은 모두 u16::MAX(= 이 명령 안의 자료)로 둔다. 다른 명령의 자료를 가리키게 두면 프로그램 쪽 검사가 복잡해진다.
import { createHash } from 'node:crypto';
import { PublicKey, TransactionInstruction } from '@solana/web3.js';

export const SECP256R1_PROGRAM_ID = new PublicKey('Secp256r1SigVerify1111111111111111111111111');
/** P-256 곡선의 차수 n 과 n/2 */
export const P256_N = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n;
export const P256_HALF_N = P256_N >> 1n;
const P256_P = 0xffffffff00000001000000000000000000000000ffffffffffffffffffffffffn;

export const OFFSETS_START = 2;
export const OFFSETS_SIZE = 14;
export const DATA_START = OFFSETS_START + OFFSETS_SIZE; // 16
export const PUBKEY_SIZE = 33;
export const SIGNATURE_SIZE = 64;
export const THIS_INSTRUCTION = 0xffff;

const sha256 = (b: Uint8Array) => createHash('sha256').update(b).digest();
const toBig = (b: Uint8Array) => BigInt('0x' + (Buffer.from(b).toString('hex') || '0'));
const to32 = (n: bigint) => Buffer.from(n.toString(16).padStart(64, '0'), 'hex');

/** DER(ECDSA-Sig-Value: SEQUENCE { r INTEGER, s INTEGER })를 r‖s 64바이트로. WebAuthn 의 P-256 서명은 DER 이다 */
export function derToRaw(der: Uint8Array): Buffer {
  const d = Buffer.from(der);
  let i = 0;
  const expect = (cond: boolean, what: string) => { if (!cond) throw new Error(`DER 서명이 아니다: ${what}`); };
  expect(d[i++] === 0x30, 'SEQUENCE');
  let len = d[i++];
  if (len & 0x80) { const n = len & 0x7f; len = 0; for (let k = 0; k < n; k++) len = (len << 8) | d[i++]; }
  expect(len === d.length - i, '길이');
  const int = () => {
    expect(d[i++] === 0x02, 'INTEGER');
    const l = d[i++];
    const v = d.subarray(i, i + l);
    i += l;
    expect(v.length === l && l > 0 && l <= 33, 'INTEGER 길이');
    return toBig(v);
  };
  const r = int();
  const s = int();
  expect(i === d.length, '남은 바이트');
  expect(r > 0n && r < P256_N && s > 0n && s < P256_N, '범위');
  return Buffer.concat([to32(r), to32(s)]);
}

/** r‖s 의 s 가 n/2 보다 크면 n − s 로 바꾼다(사전 컴파일은 낮은 S 만 받는다). 같은 서명의 다른 표현이다 */
export function normalizeLowS(raw: Uint8Array): Buffer {
  if (raw.length !== 64) throw new Error('서명은 r‖s 64바이트여야 한다');
  const r = raw.subarray(0, 32);
  const s = toBig(raw.subarray(32));
  return Buffer.concat([Buffer.from(r), to32(s > P256_HALF_N ? P256_N - s : s)]);
}

/** 압축하지 않은 공개 키(0x04 ‖ x ‖ y, 65바이트) 또는 {x, y}를 압축 공개 키(0x02|0x03 ‖ x, 33바이트)로 */
export function compressP256(pub: Uint8Array | { x: Uint8Array; y: Uint8Array }): Buffer {
  let x: Uint8Array, y: Uint8Array;
  if (pub instanceof Uint8Array) {
    if (pub.length === 33 && (pub[0] === 2 || pub[0] === 3)) return Buffer.from(pub);
    if (pub.length !== 65 || pub[0] !== 4) throw new Error('P-256 공개 키는 65바이트(0x04‖x‖y)여야 한다');
    x = pub.subarray(1, 33); y = pub.subarray(33);
  } else ({ x, y } = pub);
  if (x.length !== 32 || y.length !== 32) throw new Error('x, y 는 32바이트여야 한다');
  // 곡선 위의 점인지 본다: y² = x³ − 3x + b (mod p)
  const B = 0x5ac635d8aa3a93e7b3ebbd55769886bc651d06b0cc53b0f63bce3c3e27d2604bn;
  const X = toBig(x), Y = toBig(y);
  const mod = (a: bigint) => ((a % P256_P) + P256_P) % P256_P;
  if (mod(Y * Y) !== mod(X * X * X - 3n * X + B)) throw new Error('P-256 곡선 위의 점이 아니다');
  return Buffer.concat([Buffer.from([Y & 1n ? 0x03 : 0x02]), Buffer.from(x)]);
}

/** WebAuthn 이 서명한 내용: authenticatorData ‖ sha256(clientDataJSON) */
export function webauthnSignedMessage(authenticatorData: Uint8Array, clientDataJSON: Uint8Array): Buffer {
  return Buffer.concat([Buffer.from(authenticatorData), sha256(clientDataJSON)]);
}

/** 사전 컴파일 명령의 데이터(위 배치) */
export function secp256r1InstructionData(a: { publicKey: Uint8Array; signature: Uint8Array; message: Uint8Array }): Buffer {
  if (a.publicKey.length !== PUBKEY_SIZE) throw new Error('압축 공개 키는 33바이트');
  if (a.signature.length !== SIGNATURE_SIZE) throw new Error('서명은 64바이트');
  if (toBig(a.signature.subarray(32)) > P256_HALF_N) throw new Error('낮은 S 가 아니다(normalizeLowS 를 먼저)');
  const pubOff = DATA_START;
  const sigOff = pubOff + PUBKEY_SIZE;
  const msgOff = sigOff + SIGNATURE_SIZE;
  if (msgOff + a.message.length > 0xffff) throw new Error('내용이 너무 길다');
  const head = Buffer.alloc(DATA_START);
  head.writeUInt8(1, 0);
  head.writeUInt8(0, 1);
  [sigOff, THIS_INSTRUCTION, pubOff, THIS_INSTRUCTION, msgOff, a.message.length, THIS_INSTRUCTION].forEach((v, k) => head.writeUInt16LE(v, OFFSETS_START + k * 2));
  return Buffer.concat([head, Buffer.from(a.publicKey), Buffer.from(a.signature), Buffer.from(a.message)]);
}

export function secp256r1Instruction(a: { publicKey: Uint8Array; signature: Uint8Array; message: Uint8Array }): TransactionInstruction {
  return new TransactionInstruction({ programId: SECP256R1_PROGRAM_ID, keys: [], data: secp256r1InstructionData(a) });
}

export type ParsedSecp256r1 = { publicKey: Buffer; signature: Buffer; message: Buffer };
/** 명령 데이터를 다시 푼다(프로그램이 할 검사를 화면·시험에서 똑같이 해 본다). 서명 하나, 번호 칸 u16::MAX 만 받는다 */
export function parseSecp256r1InstructionData(data: Uint8Array): ParsedSecp256r1 {
  const d = Buffer.from(data);
  if (d.length < DATA_START || d[0] !== 1) throw new Error('서명 수가 1이 아니다');
  const u = (k: number) => d.readUInt16LE(OFFSETS_START + k * 2);
  const [sigOff, sigIx, pubOff, pubIx, msgOff, msgLen, msgIx] = [0, 1, 2, 3, 4, 5, 6].map(u);
  if (sigIx !== THIS_INSTRUCTION || pubIx !== THIS_INSTRUCTION || msgIx !== THIS_INSTRUCTION) throw new Error('다른 명령의 자료를 가리킨다');
  if (pubOff + PUBKEY_SIZE > d.length || sigOff + SIGNATURE_SIZE > d.length || msgOff + msgLen > d.length) throw new Error('범위 밖');
  return { publicKey: d.subarray(pubOff, pubOff + PUBKEY_SIZE), signature: d.subarray(sigOff, sigOff + SIGNATURE_SIZE), message: d.subarray(msgOff, msgOff + msgLen) };
}

/**
 * WebAuthn 확인 응답 하나로 사전 컴파일 명령을 만든다.
 * publicKey: 압축하지 않은 65바이트, {x,y}, 또는 이미 압축한 33바이트. signature: 인증기가 준 DER.
 */
export function secp256r1FromAssertion(a: {
  authenticatorData: Uint8Array; clientDataJSON: Uint8Array; signatureDer: Uint8Array; publicKey: Uint8Array | { x: Uint8Array; y: Uint8Array };
}): { instruction: TransactionInstruction; publicKey: Buffer; signature: Buffer; message: Buffer } {
  const publicKey = compressP256(a.publicKey);
  const signature = normalizeLowS(derToRaw(a.signatureDer));
  const message = webauthnSignedMessage(a.authenticatorData, a.clientDataJSON);
  return { instruction: secp256r1Instruction({ publicKey, signature, message }), publicKey, signature, message };
}

/**
 * 영수 확인 도전값(challenge): sha256(영수 내용 해시 32 ‖ 기항 계정 주소 32 ‖ 채권 지문 32).
 * clientDataJSON 의 challenge 는 이 32바이트의 base64url 이다. 프로그램도 같은 식으로 다시 만든다.
 */
export function receiptChallenge(receiptHash: Uint8Array, portCall: PublicKey, noteFingerprint: Uint8Array): Buffer {
  if (receiptHash.length !== 32 || noteFingerprint.length !== 32) throw new Error('해시·지문은 32바이트');
  return sha256(Buffer.concat([Buffer.from(receiptHash), portCall.toBuffer(), Buffer.from(noteFingerprint)]));
}

export const base64url = (b: Uint8Array) => Buffer.from(b).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
