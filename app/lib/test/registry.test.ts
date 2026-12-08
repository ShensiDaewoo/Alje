// 공용 등록부 클라이언트를 programs/registry/src/lib.rs 와 맞춰 본다(명령 이름·계정 수·오류 이름과 문장), 입항 경보 이벤트 해독.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Keypair } from '@solana/web3.js';
import { registry, arrivalAlertsFromLogs, encodeArrivalAlertLog, accountDisc } from '../src/index.ts';

const PROGRAMS = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'programs');
const SRC = readFileSync(join(PROGRAMS, 'registry', 'src', 'lib.rs'), 'utf8');

test('등록부: 프로그램 주소가 declare_id! 와 같다', () => {
  assert.equal(registry.REGISTRY_PROGRAM_ID.toBase58(), /declare_id!\("(\w+)"\)/.exec(SRC)![1]);
});

test('등록부: 명령 셋이 lib.rs 의 pub fn 과 같다', () => {
  const fns = [...SRC.matchAll(/pub fn (\w+)\(/g)].map((m) => m[1]);
  assert.deepEqual(fns, [...registry.REGISTRY_INSTRUCTIONS]);
});

test('등록부: 계정 수와 서명·쓰기 표시', () => {
  const a = Keypair.generate().publicKey;
  const fp = Buffer.alloc(32, 7);
  const s = registry.setFinanciers({ admin: a, financiers: [a, a] });
  assert.equal(s.keys.length, 3);
  assert.equal(s.data.length, 8 + 4 + 64);
  const c = registry.claim({ financier: a, fingerprint: fp });
  assert.deepEqual(c.keys.map((k) => [k.isSigner, k.isWritable]), [[true, true], [false, false], [false, true], [false, false]]);
  assert.ok(c.keys[2].pubkey.equals(registry.claimPda(fp)));
  const r = registry.release({ financier: a, fingerprint: fp });
  assert.equal(r.keys.length, 2);
});

test('등록부: 오류 이름·문장이 lib.rs 의 RegistryError 와 같다', () => {
  const body = /pub enum RegistryError \{([^}]*)\}/.exec(SRC)![1];
  const rows = [...body.matchAll(/#\[msg\("([^"]+)"\)\]\s*(\w+),/g)].map((m) => ({ code: m[2], message: m[1] }));
  assert.deepEqual(rows, registry.REGISTRY_ERRORS.map((e) => ({ code: e.code, message: e.message })));
  registry.REGISTRY_ERRORS.forEach((e, i) => assert.equal(e.number, 6000 + i));
  assert.equal(registry.registryErrorFromLogs(['Program log: AnchorError caused by account: config. Error Code: NotFinancier. Error Number: 6001. Error Message: x.'])?.code, 'NotFinancier');
  assert.equal(registry.registryErrorFromLogs(['Allocate: account Address { address: X, base: None } already in use'])?.code, 'AlreadyClaimed');
});

test('등록부: 계정 해독', () => {
  const a = Keypair.generate().publicKey;
  const cfg = Buffer.concat([accountDisc('RegistryConfig'), a.toBuffer(), Buffer.from([1, 0, 0, 0]), a.toBuffer(), Buffer.from([254])]);
  const d = registry.decodeRegistryConfig(cfg);
  assert.ok(d.admin.equals(a));
  assert.equal(d.financiers.length, 1);
  assert.equal(d.bump, 254);
  const ts = Buffer.alloc(8); ts.writeBigInt64LE(123n);
  const cl = registry.decodeRegistryClaim(Buffer.concat([accountDisc('Claim'), a.toBuffer(), ts, Buffer.from([9])]));
  assert.equal(cl.claimedTs, 123n);
});

test('입항 경보 이벤트: events.rs 배치로 해독', () => {
  const src = readFileSync(join(PROGRAMS, 'hangjeok', 'src', 'events.rs'), 'utf8');
  const ev = /pub struct ArrivalAlert \{([^}]*)\}/.exec(src)![1];
  assert.deepEqual([...ev.matchAll(/pub (\w+):/g)].map((m) => m[1]), ['vessel_key', 'arrival', 'overdue_open', 'outstanding', 'overdue_unconfirmed']);
  const e = { vesselKey: Buffer.alloc(32, 3), arrival: 1_700_000_000n, overdueOpen: 2, outstanding: 6_000_000_000n, overdueUnconfirmed: 1 };
  const got = arrivalAlertsFromLogs(['Program log: x', encodeArrivalAlertLog(e), 'Program data: AAAA']);
  assert.equal(got.length, 1);
  assert.deepEqual(got[0], e);
  // P4 전 판의 로그(60바이트)는 미확인 칸 없이 읽힌다
  const old = arrivalAlertsFromLogs([encodeArrivalAlertLog({ ...e, overdueUnconfirmed: null })]);
  assert.equal(old[0].overdueUnconfirmed, null);
});
