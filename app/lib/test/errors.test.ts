// 오류 표: errors.rs 에서 새로 만든 표와 같은지(낡았으면 npm run gen), 로그 해독.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ERRORS_RS, render, OUT } from '../scripts/gen-errors.ts';
import { PROGRAM_ERRORS, ERROR_TABLE, HINTS, decodeTxError, parseErrorsRs, apiErrorFor } from '../src/index.ts';

test('오류 표가 errors.rs 와 같다(다르면 app/ 에서 npm run gen)', () => {
  assert.equal(readFileSync(OUT, 'utf8'), render(readFileSync(ERRORS_RS, 'utf8')));
});

test('번호는 6000 + enum 순서, 처음 50개는 이름이 고정이다', () => {
  const parsed = parseErrorsRs(readFileSync(ERRORS_RS, 'utf8'));
  assert.ok(parsed.length >= 50);
  parsed.forEach((e, i) => assert.equal(e.number, 6000 + i));
  assert.equal(parsed[0].code, 'BadImo');
  assert.equal(parsed[16].code, 'NoEvidence');
  assert.equal(parsed[44].code, 'DebtorNotConfirmed');
  assert.equal(parsed[47].code, 'PostingLagNotOver');
  assert.equal(parsed[49].code, 'MintExtensionNotAllowed');
  assert.equal(PROGRAM_ERRORS.length, parsed.length);
});

test('오류마다 한국어 힌트가 있다', () => {
  for (const e of PROGRAM_ERRORS) assert.ok(HINTS[e.code], `${e.code} 힌트 없음`);
  assert.ok(ERROR_TABLE.every((e) => e.message && e.hint));
});

test('Anchor 오류 로그를 이름·번호·한국어로 푼다', () => {
  const logs = [
    'Program BvgX3pdT45NXarWoRuEomSrrheWHjq5h8bVoAWcbVD2t invoke [1]',
    'Program log: Instruction: Advance',
    'Program log: AnchorError thrown in programs/hangjeok/src/lib.rs:1004. Error Code: NoEvidence. Error Number: 6016. Error Message: 증빙이 없어 선지급할 수 없습니다.',
    'Program BvgX3pdT45NXarWoRuEomSrrheWHjq5h8bVoAWcbVD2t failed: custom program error: 0x1780',
  ];
  const e = decodeTxError(new Error('Simulation failed'), logs);
  assert.equal(e.code, 'NoEvidence');
  assert.equal(e.number, 6016);
  assert.match(e.message, /증빙/);
  assert.match(e.hint!, /심사 담당 두 사람/);
  assert.equal(e.logs?.length, 4);
});

test('계정 검사 오류(ConstraintSeeds)', () => {
  const e = decodeTxError(new Error('x'), ['Program log: AnchorError caused by account: group. Error Code: ConstraintSeeds. Error Number: 2006. Error Message: A seeds constraint was violated.']);
  assert.equal(e.code, 'ConstraintSeeds');
  assert.equal(e.number, 2006);
});

test('같은 줄 두 번 등록(시스템 프로그램 "already in use")', () => {
  const e = decodeTxError(new Error('x'), ['Allocate: account Address { address: 9x, base: None } already in use', 'Program 11111111111111111111111111111111 failed: custom program error: 0x0'], 'register_note');
  assert.equal(e.code, 'AlreadyInUse');
  assert.match(e.message, /같은 줄/);
});

test('토큰 프로그램 오류: 동결된 지분 계좌(0x11)', () => {
  const e = decodeTxError(new Error('x'), ['Program TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb failed: custom program error: 0x11']);
  assert.equal(e.code, 'AccountFrozen');
  assert.match(e.hint!, /승인/);
});

test('로그 없이 메시지에 번호만 있을 때', () => {
  const e = decodeTxError(new Error('Transaction failed: custom program error: 0x179f'));
  assert.equal(e.code, 'PostingLagNotOver');
  assert.equal(apiErrorFor('Paused').number, 6028);
});

test('토큰 오류가 CPI 로 올라오면 안쪽(토큰 프로그램) 번호로 푼다', () => {
  const e = decodeTxError(new Error('x'), [
    'Program BvgX3pdT45NXarWoRuEomSrrheWHjq5h8bVoAWcbVD2t invoke [1]',
    'Program log: Instruction: Deposit',
    'Program TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb invoke [2]',
    'Program log: Error: Account is frozen',
    'Program TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb failed: custom program error: 0x11',
    'Program BvgX3pdT45NXarWoRuEomSrrheWHjq5h8bVoAWcbVD2t failed: custom program error: 0x11',
  ]);
  assert.equal(e.code, 'AccountFrozen');
  assert.equal(e.number, 0x11);
});
