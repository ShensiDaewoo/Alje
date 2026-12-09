// 지문: logic.rs 시험 벡터, tools/fingerprint.py 출력과 같은 값인지 본다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHmac } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { groupKey, imoValid, maskPermitNo, maskBizNo, noteFingerprint, normalizePermitNo, normalizeVesselId, permitKey, vesselKey, DEMO_MEMBER_KEY } from '../src/index.ts';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const py = (...args: string[]) => execFileSync('python3', ['-I', join(REPO, 'tools', 'fingerprint.py'), ...args], { encoding: 'utf8' }).trim().split('\n');

test('채권 지문: logic.rs 의 시험 벡터와 같다', () => {
  const pk = Buffer.from(Array.from({ length: 32 }, (_, i) => i));
  assert.equal(noteFingerprint(pk, 1).toString('hex'), 'f111dba7ff399b0ec0f076b0859a035b8286d233517602d41a2dab7c7d1bbbca');
  assert.equal(noteFingerprint(pk, 258).toString('hex'), '6f8f8aa9199ab9d6304d9eccef549d5cbb3a4dcbc129331879bb8f8739097457');
});

test('IMO 검사 규칙: logic.rs 와 같다', () => {
  assert.ok(imoValid(9074729));
  assert.ok(imoValid('1234567'));
  assert.ok(!imoValid(9074728));
  assert.ok(!imoValid(123456));
});

test('허가 지문·채권 지문: tools/fingerprint.py 와 같은 값', () => {
  const keyHex = Buffer.from('68616e676a656f6b2d64656d6f2d72656769737472792d6b6579', 'hex') /* 시연용 고정 키. 기록된 실행과 같은 바이트 */.toString('hex');
  // 합성 입력(실제 허가번호·배가 아니다). IMO 자리는 검사 숫자만 맞춘 1234567
  const cases: [string, string][] = [['SYN-26-0001', '1234567'], ['syn 26 0001', 'IMO 1234567'], ['2026-030C0123-01-00042', '9074729']];
  for (const [permitNo, imo] of cases) {
    const out = py(keyHex, permitNo, imo, '1234567890', '1', '2', '258');
    const js = permitKey(permitNo, imo, Buffer.from(keyHex, 'hex'));
    assert.equal(js.toString('hex'), out[0], `허가 지문 ${permitNo}`);
    assert.equal(`1 ${noteFingerprint(js, 1).toString('hex')}`, out[1]);
    assert.equal(`2 ${noteFingerprint(js, 2).toString('hex')}`, out[2]);
    assert.equal(`258 ${noteFingerprint(js, 258).toString('hex')}`, out[3]);
  }
});

test('선박 지문: tools/fingerprint.py --vessel 과 같은 값', () => {
  const keyHex = DEMO_MEMBER_KEY.toString('hex');
  for (const imo of ['1234567', 'IMO 1234567', '9074729']) {
    assert.equal(vesselKey(imo).toString('hex'), py('--vessel', keyHex, imo)[0], imo);
  }
});

test('합성 식별자는 flow.mjs 처럼 원문 그대로 HMAC 한다', () => {
  const id = 'SYN-S-01-abcdef';
  assert.equal(normalizeVesselId(id), id);
  assert.equal(vesselKey(id).toString('hex'), createHmac('sha256', DEMO_MEMBER_KEY).update(`VESSEL|${id}`).digest('hex'));
  assert.equal(groupKey('SYN-COMPANY-M').toString('hex'), createHmac('sha256', DEMO_MEMBER_KEY).update('GROUP|SYN-COMPANY-M').digest('hex'));
});

test('허가번호 정규화와 가림', () => {
  assert.equal(normalizePermitNo('2026-030c 0123/01'), '2026030C012301');
  assert.equal(maskPermitNo('2026-030C0123-01-00042'), '2026-030C0123-01-*****');
  assert.equal(maskBizNo('123-45-67890'), '123-45-*****');
});
