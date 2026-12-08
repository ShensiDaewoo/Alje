// 역할별 시험 키. app/.data/keys/<역할>.json 에 둔다(저장소에 넣지 않는다). 처음 쓸 때 만든다.
// 1단계(지금)는 서버가 이 키로 서명한다. 실제 운영 키가 아니다.
import { randomBytes } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Keypair } from '@solana/web3.js';
import type { RoleKind } from '../../shared/types.ts';

export type RoleId = 'admin' | 'att0' | 'att1' | 'att2' | 'supplierA' | 'supplierB' | 'investor' | 'investor2' | 'junior' | 'public';

export type RoleDef = { id: RoleId; kind: RoleKind; label: string; short: string; attestorIndex?: number; memberRole?: 1 | 2 | 3; note?: string };

export const ROLE_DEFS: RoleDef[] = [
  { id: 'supplierA', kind: 'supplier', label: '영도 선용품 A(합성)', short: '업체 A', memberRole: 1 },
  { id: 'supplierB', kind: 'supplier', label: '남항 선박용품 B(합성)', short: '업체 B', memberRole: 1 },
  { id: 'att1', kind: 'attestor', label: '심사 담당 1(매입 금융회사)', short: '심사 담당 1', attestorIndex: 1 },
  { id: 'att2', kind: 'attestor', label: '심사 담당 2(매입 금융회사)', short: '심사 담당 2', attestorIndex: 2 },
  // 관리자 키(config.admin)는 매입 금융회사가 쥔다. 운영자는 쥐지 않는다(기획 3.5절, 하지 않는 말 70번)
  {
    id: 'admin', kind: 'admin', label: '매입 금융회사(관리자, 합성)', short: '매입 금융회사',
    note: '관리자 키: 선지급 요청, 상환, 분쟁 판정, 취소, 감액, 상각, 회원, 멈춤. 입항 서명은 하지 않는다(자리 0은 운영자)',
  },
  // 검증 자리 0. 운영자가 공개 입항 기록과 맞춰 본 뒤 손으로 입항·출항에 서명한다. 관리자 키와 다른 키다
  { id: 'att0', kind: 'operator', label: '운영자(검증 자리 0, 입항 기록 대조, 합성)', short: '운영자', attestorIndex: 0, note: '관리자 키는 쥐지 않는다' },
  { id: 'investor', kind: 'investor', label: '선순위 투자자(합성)', short: '투자자', memberRole: 2 },
  { id: 'investor2', kind: 'investor', label: '선순위 투자자 2(합성, 승인 전)', short: '투자자 2', memberRole: 2 },
  { id: 'junior', kind: 'junior', label: '후순위 투자자(합성)', short: '후순위', memberRole: 3 },
  { id: 'public', kind: 'public', label: '공개 조회', short: '공개', note: '연체 표시처럼 누구나 부르는 명령은 서버의 외부인 시험 키로 서명한다' },
];

export const roleDef = (id: string): RoleDef | undefined => ROLE_DEFS.find((r) => r.id === id);

export class Keys {
  readonly dir: string;
  private cache = new Map<string, Keypair>();
  constructor(dataDir: string) {
    this.dir = join(dataDir, 'keys');
    mkdirSync(this.dir, { recursive: true });
  }
  /** 이름으로 키를 읽는다. 없으면 만든다(역할 키, 민트 키, 선장 키 등) */
  get(name: string): Keypair {
    const hit = this.cache.get(name);
    if (hit) return hit;
    if (!/^[A-Za-z0-9_.-]+$/.test(name)) throw new Error(`키 이름이 이상하다: ${name}`);
    const p = join(this.dir, `${name}.json`);
    let kp: Keypair;
    if (existsSync(p)) {
      kp = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(p, 'utf8'))));
    } else {
      kp = Keypair.generate();
      writeFileSync(p, JSON.stringify([...kp.secretKey]), { mode: 0o600 });
    }
    this.cache.set(name, kp);
    return kp;
  }
  role(id: RoleId): Keypair { return this.get(id); }
  get admin() { return this.get('admin'); }
  get att0() { return this.get('att0'); }
  get att1() { return this.get('att1'); }
  get att2() { return this.get('att2'); }
  /** 공개 역할(외부인)의 키 */
  get stranger() { return this.get('public'); }
  /**
   * G-013: 발주 회사 지문을 만드는 매입 금융회사의 HMAC 키(32바이트, hex). `.data/keys/financier-hmac.key`, 권한 0600.
   * 추가 설정 `debtor_key_by_financier`가 켜진 원장에서 매입 금융회사 역할(심사 자리 1·2)의 경로만 읽는다.
   * 업체 경로는 이 키를 읽지 않고, 업체는 지문을 받지 않는다. 처음 쓸 때 만든다(시험 키. 실제 운영 키가 아니다).
   */
  financierHmacKey(): Buffer {
    const p = join(this.dir, 'financier-hmac.key');
    if (!existsSync(p)) writeFileSync(p, randomBytes(32).toString('hex'), { mode: 0o600 });
    chmodSync(p, 0o600);
    const k = Buffer.from(readFileSync(p, 'utf8').trim(), 'hex');
    if (k.length !== 32) throw new Error('financier-hmac.key 는 32바이트 hex 여야 한다');
    return k;
  }
}
