// secp256r1 사전 컴파일 명령: RFC 6979 A.2.5(P-256, SHA-256)의 알려진 값으로 낮은 S·압축 공개 키·배치를 맞춰 보고,
// Node 가 만든 P-256 서명(WebAuthn 과 같은 DER)으로 명령을 만들어 다시 풀어 검증한다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ECDH, createHash, createPublicKey, generateKeyPairSync, sign, verify } from 'node:crypto';
import { PublicKey } from '@solana/web3.js';
import { secp256r1 } from '../src/index.ts';

const { P256_N, P256_HALF_N, SECP256R1_PROGRAM_ID, compressP256, derToRaw, normalizeLowS, parseSecp256r1InstructionData, receiptChallenge,
  secp256r1FromAssertion, secp256r1InstructionData, webauthnSignedMessage, base64url } = secp256r1;

// RFC 6979 A.2.5 (NIST P-256)
const RFC = {
  x: 'C9AFA9D845BA75166B5C215767B1D6934E50C3DB36E89B127B8A622B120F6721',
  Ux: '60FED4BA255A9D31C961EB74C6356D68C049B8923B61FA6CE669622E60F29FB6',
  Uy: '7903FE1008B8BC99A41AE9E95628BC64F2F1B20C2D7E9F5177A3C294D4462299',
  // SHA-256, message "sample": s 가 n/2 보다 크다(높은 S)
  sample: { r: 'EFD48B2AACB6A8FD1140DD9CD45E81D69D2C877B56AAF991C34D0EA84EAF3716', s: 'F7CB1C942D657C41D436C7A1B6E29F65F3E900DBB9AFF4064DC4AB2F843ACDA8' },
  // SHA-256, message "test": 이미 낮은 S
  test: { r: 'F1ABB023518351CD71D881567B1EA663ED3EFCF6C5132B354F28D3B0B7D38367', s: '019F4113742A2B14BD25926B49C649155F267E60D3814B4C0CC84250E46F0083' },
};
const hex = (h: string) => Buffer.from(h, 'hex');
const uncompressed = Buffer.concat([Buffer.from([4]), hex(RFC.Ux), hex(RFC.Uy)]);
const rfcKey = createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: hex(RFC.Ux).toString('base64url'), y: hex(RFC.Uy).toString('base64url') }, format: 'jwk' });

/** r, s 를 DER 로(앞자리가 0x80 이상이면 0 을 붙인다) */
function der(rHex: string, sHex: string): Buffer {
  const int = (h: string) => {
    let b = hex(h);
    while (b.length > 1 && b[0] === 0 && b[1] < 0x80) b = b.subarray(1);
    if (b[0] & 0x80) b = Buffer.concat([Buffer.from([0]), b]);
    return Buffer.concat([Buffer.from([2, b.length]), b]);
  };
  const body = Buffer.concat([int(rHex), int(sHex)]);
  return Buffer.concat([Buffer.from([0x30, body.length]), body]);
}

test('RFC 6979 값: 원래 서명이 검증되고, 높은 S 는 n − s 로 바뀌어도 검증된다', () => {
  for (const [msg, v] of [['sample', RFC.sample], ['test', RFC.test]] as const) {
    const raw = derToRaw(der(v.r, v.s));
    assert.equal(raw.toString('hex').toUpperCase(), v.r + v.s);
    assert.ok(verify('sha256', Buffer.from(msg), { key: rfcKey, dsaEncoding: 'ieee-p1363' }, raw), `${msg} 원래 서명`);
    const low = normalizeLowS(raw);
    assert.ok(BigInt('0x' + low.subarray(32).toString('hex')) <= P256_HALF_N);
    assert.ok(verify('sha256', Buffer.from(msg), { key: rfcKey, dsaEncoding: 'ieee-p1363' }, low), `${msg} 낮은 S`);
  }
  const lowSample = normalizeLowS(derToRaw(der(RFC.sample.r, RFC.sample.s)));
  // n − s (python3 으로 따로 셈한 값)
  assert.equal(lowSample.subarray(32).toString('hex').toUpperCase(), (P256_N - BigInt('0x' + RFC.sample.s)).toString(16).toUpperCase().padStart(64, '0'));
  assert.equal(lowSample.subarray(32).toString('hex').toUpperCase(), '0834E36AD29A83BF2BC9385E491D6099C8FDF9D1ED67AA7EA5F51F93782857A9');
  // 이미 낮은 S 는 그대로
  assert.equal(normalizeLowS(derToRaw(der(RFC.test.r, RFC.test.s))).toString('hex').toUpperCase(), RFC.test.r + RFC.test.s);
});

test('압축 공개 키: RFC 키(y 홀수 → 0x03)와 Node ECDH 의 압축 결과가 같다', () => {
  const c = compressP256(uncompressed);
  assert.equal(c.length, 33);
  assert.equal(c[0], 0x03);
  assert.equal(c.subarray(1).toString('hex').toUpperCase(), RFC.Ux);
  assert.deepEqual(c, ECDH.convertKey(uncompressed, 'prime256v1', undefined, undefined, 'compressed') as Buffer);
  assert.deepEqual(compressP256({ x: hex(RFC.Ux), y: hex(RFC.Uy) }), c);
  assert.deepEqual(compressP256(c), c);
  const bad = Buffer.from(uncompressed); bad[64] ^= 1;
  assert.throws(() => compressP256(bad), /곡선/);
});

test('명령 데이터 배치: 머리 16바이트, 공개 키 16, 서명 49, 내용 113, 번호 칸 u16::MAX', () => {
  const publicKey = compressP256(uncompressed);
  const signature = normalizeLowS(derToRaw(der(RFC.sample.r, RFC.sample.s)));
  const message = Buffer.from('sample');
  const data = secp256r1InstructionData({ publicKey, signature, message });
  assert.equal(data.subarray(0, 16).toString('hex'), '0100' + '3100' + 'ffff' + '1000' + 'ffff' + '7100' + '0600' + 'ffff');
  assert.deepEqual(data.subarray(16, 49), publicKey);
  assert.deepEqual(data.subarray(49, 113), signature);
  assert.deepEqual(data.subarray(113), message);
  assert.equal(data.length, 113 + 6);
  const back = parseSecp256r1InstructionData(data);
  assert.deepEqual(back.publicKey, publicKey);
  assert.deepEqual(back.signature, signature);
  assert.deepEqual(back.message, message);
  // 높은 S 는 받지 않는다
  assert.throws(() => secp256r1InstructionData({ publicKey, signature: derToRaw(der(RFC.sample.r, RFC.sample.s)), message }), /낮은 S/);
  // 다른 명령을 가리키는 번호 칸은 풀지 않는다
  const other = Buffer.from(data); other.writeUInt16LE(0, 2 + 2);
  assert.throws(() => parseSecp256r1InstructionData(other), /다른 명령/);
});

test('WebAuthn 모양의 확인 응답으로 명령을 만들면 내용 = authenticatorData ‖ sha256(clientDataJSON) 이고 서명이 검증된다', () => {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwk = publicKey.export({ format: 'jwk' });
  const x = Buffer.from(jwk.x!, 'base64url'), y = Buffer.from(jwk.y!, 'base64url');
  const challenge = receiptChallenge(Buffer.alloc(32, 1), new PublicKey(Buffer.alloc(32, 2)), Buffer.alloc(32, 3));
  const clientDataJSON = Buffer.from(JSON.stringify({ type: 'webauthn.get', challenge: base64url(challenge), origin: 'http://localhost:5173', crossOrigin: false }));
  const rpIdHash = createHash('sha256').update('localhost').digest();
  const authenticatorData = Buffer.concat([rpIdHash, Buffer.from([0x05]), Buffer.from([0, 0, 0, 7])]);
  const signed = webauthnSignedMessage(authenticatorData, clientDataJSON);
  assert.equal(signed.length, 37 + 32);
  // 여러 번 서명해 높은 S·낮은 S 가 둘 다 나와도 늘 낮은 S 로 검증되는지 본다
  let sawHigh = false;
  for (let i = 0; i < 24; i++) {
    const sigDer = sign('sha256', signed, privateKey);
    sawHigh ||= BigInt('0x' + derToRaw(sigDer).subarray(32).toString('hex')) > P256_HALF_N;
    const out = secp256r1FromAssertion({ authenticatorData, clientDataJSON, signatureDer: sigDer, publicKey: { x, y } });
    assert.ok(out.instruction.programId.equals(SECP256R1_PROGRAM_ID));
    assert.equal(out.instruction.keys.length, 0);
    const p = parseSecp256r1InstructionData(out.instruction.data);
    assert.deepEqual(p.message, signed);
    assert.ok(verify('sha256', p.message, { key: publicKey, dsaEncoding: 'ieee-p1363' }, p.signature));
    assert.ok(BigInt('0x' + p.signature.subarray(32).toString('hex')) <= P256_HALF_N);
  }
  assert.ok(sawHigh, '24번 중 높은 S 가 한 번도 안 나왔다(확률상 거의 없다)');
});

test('도전값: sha256(영수 내용 해시 ‖ 기항 주소 ‖ 채권 지문), 하나만 달라도 바뀐다', () => {
  const rh = Buffer.alloc(32, 0xaa), call = new PublicKey(Buffer.alloc(32, 0xbb)), fp = Buffer.alloc(32, 0xcc);
  const c = receiptChallenge(rh, call, fp);
  assert.deepEqual(c, createHash('sha256').update(Buffer.concat([rh, call.toBuffer(), fp])).digest());
  assert.notDeepEqual(receiptChallenge(rh, call, Buffer.alloc(32, 0xcd)), c);
  assert.notDeepEqual(receiptChallenge(rh, new PublicKey(Buffer.alloc(32, 0xbc)), fp), c);
  assert.equal(base64url(Buffer.from([0xfb, 0xff])), '-_8');
});
