// 오프라인 모의: 공개·투자자 화면 추가분(서버 s3routes.ts 와 같은 모양). 출항 서명, 합성 공개 입항 기록 넣기, 입항 경보,
// 후순위 예치·준비금 적립 나누기, 값 0인 지분 정리, 실제 기록 한 줄, 공용 등록부(설계 시연). 체인에 아무것도 보내지 않는다.
import type {
  ApiError, ArrivalAlertView, PoolExtra, RealRecord, RegistryActorId, RegistryView, TxResult,
} from '@shared/types';
import { errorInfo } from '../errors';
import { money } from '../money';
import type { ExtraApi, PublicCallResult } from '../extra';
import { D, P, type MCall, type MockChain, type MVessel } from './core';
import { base58, fakeSig, sleep } from './util';

const SYN_SOURCE = 'PORT-MIS 공개 자료 칸(합성 행)';
const MIN_CALL_GAP = 6 * 3600;

type CallX = { overdueAtArrival: number; outstandingAtArrival: number; departureVotes: number[]; departureConfirmed: boolean; tx?: string };

function fail(code: string, detail?: string): { ok: false; error: ApiError } {
  const e = errorInfo(code);
  return { ok: false, error: { code, number: e.number, message: e.message, hint: detail ? (e.hint ? `${detail} ${e.hint}` : detail) : e.hint, logs: [`Program log: Error Code: ${code}. (오프라인 모의)`] } };
}
const err = (code: string, message: string, hint?: string): { ok: false; error: ApiError } => ({ ok: false, error: { code, message, hint } });

// 공용 등록부 오류(programs/registry/src/lib.rs 의 RegistryError 와 같은 문장)
const REG = {
  NotClaimant: { number: 6000, message: '이 송장을 잡은 금융회사만 놓을 수 있습니다', hint: '잡은 금융회사의 키로 놓으세요.' },
  NotFinancier: { number: 6001, message: '등록부의 회원 금융회사 목록에 없는 키는 송장을 잡을 수 없습니다', hint: '등록부 관리자가 회원 금융회사 목록에 이 키를 넣어야 합니다(이 시연에서는 합성 금융회사 1, 2만 있습니다).' },
  AlreadyClaimed: { number: undefined, message: '다른 금융회사가 이 송장 지문을 먼저 잡았습니다(지문의 계정이 이미 있습니다)', hint: '먼저 잡은 금융회사가 놓아야 다른 금융회사가 잡을 수 있습니다.' },
} as const;
const regFail = (code: keyof typeof REG): { ok: false; error: ApiError } => ({ ok: false, error: { code, number: REG[code].number, message: REG[code].message, hint: REG[code].hint, logs: [`Program log: Error Code: ${code}. (오프라인 모의)`] } });

export class MockExtra {
  private calls = new Map<string, CallX>();
  private groupSince = new Map<string, number>();
  private juniorDep: number;
  private juniorWd = 0;
  private reg = new Map<string, { financier: RegistryActorId; ts: number }>();
  private actors: { id: RegistryActorId; label: string; pubkey: string; listed: boolean }[] = [
    { id: 'fin1', label: '합성 매입 금융회사 1', pubkey: base58('reg-fin1', 44), listed: true },
    { id: 'fin2', label: '합성 매입 금융회사 2', pubkey: base58('reg-fin2', 44), listed: true },
    { id: 'outsider', label: '목록에 없는 키(합성)', pubkey: base58('reg-outsider', 44), listed: false },
  ];

  constructor(private c: MockChain, private emit: (type: string) => void) {
    // seed.ts 가 넣은 후순위 예치(600,000)
    this.juniorDep = c.pool.juniorCash > 0 ? 600_000_000_000 : 0;
    for (const v of c.vessels) {
      const first = v.calls.find((x) => x.confirmed);
      if (v.confirmedGroup && first) this.groupSince.set(v.key, first.arrival);
    }
    // 입항 경보 한 건(합성): 상각된 배 S-07 이 연체가 열려 있던 동안(연체 −34일, 상각 −9일) 다시 들어온 기항
    const v = c.vessel('S-07');
    const n = c.notes.find((x) => x.vesselKey === v?.key && x.status === 'defaulted');
    if (v && n) {
      const at = (d: number) => c.now() + Math.round(d * D);
      const arrival = at(-20);
      const call: MCall = {
        arrival, departure: at(-19), votes: [0, 1], confirmed: true,
        publicRecord: { source: SYN_SOURCE, vesselName: v.name, callSign: v.callSign, entryNo: '2026-0420-SYN', arrival, departure: at(-19), berth: '감천 1부두(합성)' },
      };
      v.calls = [...v.calls, call].sort((a, b) => a.arrival - b.arrival);
      this.calls.set(`${v.key}|${arrival}`, { overdueAtArrival: 1, outstandingAtArrival: n.advance, departureVotes: [], departureConfirmed: false, tx: fakeSig() });
    }
  }

  // ── MockApi 가 부르는 고리 ──
  /** 입항이 확정되는 순간(attestPortCall) 그 배의 열린 연체와 나가 있는 원금을 남긴다(프로그램 PortCall 과 같다) */
  callConfirmed(v: MVessel, call: MCall) {
    const x = this.callX(v, call);
    x.overdueAtArrival = v.h.overdueOpen;
    x.outstandingAtArrival = this.c.outstanding((n) => n.vesselKey === v.key);
    if (x.overdueAtArrival > 0) x.tx = fakeSig();
  }
  junior(kind: 'dep' | 'wd', amount: number) { if (kind === 'dep') this.juniorDep += amount; else this.juniorWd += amount; }
  vesselFields(v: MVessel) { return { groupSince: v.confirmedGroup ? this.groupSince.get(v.key) ?? null : null }; }
  callFields(v: MVessel, call: MCall) {
    const x = this.calls.get(`${v.key}|${call.arrival}`);
    return {
      overdueAtArrival: x?.overdueAtArrival ?? 0, outstandingAtArrival: money(x?.outstandingAtArrival ?? 0),
      departureVotes: x?.departureVotes ?? [], departureConfirmed: x?.departureConfirmed ?? false,
    };
  }
  debtorFields(key: string) {
    const g = this.c.group(key);
    const h = g?.h;
    return {
      vessels: this.c.vessels.filter((v) => v.confirmedGroup === key).map((v) => ({ key: v.key, name: v.name, groupSince: this.groupSince.get(v.key) ?? null })),
      noHistory: !h || h.onTime + h.late + h.shortPaid + h.overdueOpen + h.defaults === 0,
    };
  }
  private callX(v: MVessel, call: MCall): CallX {
    const id = `${v.key}|${call.arrival}`;
    let x = this.calls.get(id);
    if (!x) { x = { overdueAtArrival: 0, outstandingAtArrival: 0, departureVotes: [], departureConfirmed: false }; this.calls.set(id, x); }
    return x;
  }

  // ── 화면이 부르는 것 ──
  client(roleId: string): ExtraApi {
    const c = this.c;
    const read = async <T,>(f: () => T): Promise<T> => { await sleep(60 + Math.random() * 60); return f(); };
    const write = async (f: () => TxResult): Promise<TxResult> => {
      await sleep(250 + Math.random() * 200);
      const r = f();
      this.emit(r.ok ? 'tx' : 'rejected');
      return r;
    };
    const kind = c.role(roleId)?.kind;
    return {
      arrivalAlerts: (vessel) => read(() => {
        const out: ArrivalAlertView[] = [];
        for (const v of c.vessels) {
          if (vessel && v.key !== vessel && v.label !== vessel) continue;
          for (const call of v.calls) {
            const x = this.calls.get(`${v.key}|${call.arrival}`);
            if (x && x.overdueAtArrival > 0) out.push({ vesselKey: v.key, vesselName: v.name, arrival: call.arrival, overdueOpen: x.overdueAtArrival, outstanding: money(x.outstandingAtArrival), tx: x.tx, source: 'event' });
          }
        }
        return out.sort((a, b) => b.arrival - a.arrival);
      }),
      attestDeparture: (vessel, body) => write(() => {
        if (kind !== 'operator' && kind !== 'attestor') return err('RoleNotAllowed', '출항 서명은 운영자(자리 0)나 심사 담당이 합니다.', '화면 위에서 역할을 바꾸세요.');
        const v = c.vessel(vessel);
        const call = v?.calls.find((x) => x.arrival === body.arrival);
        if (!v || !call) return fail('AccountMismatch', '그 입항 시각의 기항이 없습니다.');
        if (!call.confirmed) return fail('PortCallUnattested');
        const departure = body.departure ?? call.publicRecord?.departure ?? null;
        if (!departure) return err('NoPublicDeparture', '공개 입항 기록에 출항 시각이 아직 없습니다(정박 중).', '공개 기록에 출항 시각이 들어온 뒤 그 시각과 맞춰 서명합니다.');
        const slot = c.attestorSlot(roleId)!;
        const x = this.callX(v, call);
        if (x.departureVotes.includes(slot)) return fail('BadStatus', `이미 서명했습니다(자리 ${slot}).`);
        x.departureVotes = [...x.departureVotes, slot].sort();
        call.departure = departure;
        if (x.departureVotes.length >= P.threshold && x.departureVotes.includes(0)) x.departureConfirmed = true;
        return { ok: true, tx: fakeSig() };
      }),
      addPublicCall: async (vessel, body): Promise<PublicCallResult> => {
        await sleep(120);
        if (kind !== 'operator') return err('RoleNotAllowed', '공개 입항 기록을 들여오는 일은 운영자(자리 0)가 합니다.', '운영자 역할로 바꾸세요.');
        const v = c.vessel(vessel);
        if (!v) return err('VesselNotFound', '그런 배가 없습니다.');
        const now = c.now();
        if (body.kind === 'departure') {
          const call = v.calls.find((x) => x.arrival === body.arrival);
          if (!call) return err('NoPublicRecord', '그 입항 시각의 공개 기록 줄이 없습니다.');
          if (call.publicRecord?.departure) return err('AlreadyHasDeparture', '이 줄에는 이미 출항 시각이 있습니다.');
          const departure = Math.min(call.arrival + 20 * 3600, now - 60);
          call.publicRecord = { ...call.publicRecord!, departure };
          this.emit('vessel');
          return { ok: true, arrival: call.arrival, departure, message: '합성 공개 기록 줄에 출항 시각을 넣었습니다(체인 밖).' };
        }
        const newest = Math.max(0, ...v.calls.map((x) => x.arrival));
        const arrival = now - 3600;
        if (newest && arrival < newest + MIN_CALL_GAP) return err('TooSoon', '마지막 입항에서 6시간(실제 시간)이 지나야 새 입항을 받습니다.', '시연 자료의 입항 간격을 확인하세요.');
        v.calls = [...v.calls, {
          arrival, departure: null, votes: [], confirmed: false,
          publicRecord: { source: SYN_SOURCE, vesselName: v.name, callSign: v.callSign, entryNo: `2026-SYN-${v.label}-${v.calls.length + 1}`, arrival, departure: null, berth: '신선대 3선석(합성)' },
        }];
        this.emit('vessel');
        return { ok: true, arrival, message: '합성 공개 입항 기록 한 줄을 넣었습니다(체인 밖). 입항 확인 서명은 배 심사 화면에서 합니다.' };
      },
      poolExtra: () => read((): PoolExtra => {
        const p = c.pool;
        const nav = c.navFull();
        const net = p.juniorCash - this.juniorDep + this.juniorWd;
        const rows: PoolExtra['writeDown']['rows'] = [];
        for (const r of c.roles.filter((x) => x.kind === 'junior')) {
          const why = p.juniorCash > 0 ? { code: 'BadStatus', reason: `공동 준비금(장부) $${(p.juniorCash / 1e6).toLocaleString('en-US')}가 남아 있습니다. 0일 때만 정리합니다.` }
            : r.juniorShares === 0 ? { code: 'ZeroAmount', reason: '정리할 지분이 없습니다.' } : null;
          rows.push({ kind: 'junior', owner: r.pubkey ?? r.id, label: r.label, shares: String(r.juniorShares), enabled: !why, ...(why ?? {}) });
        }
        for (const r of c.roles.filter((x) => x.kind === 'investor')) {
          const why = nav > 0 ? { code: 'BadStatus', reason: `순자산(풀 현금 + 나가 있는 원금) $${(nav / 1e6).toLocaleString('en-US')}가 남아 있습니다. 0일 때만 정리합니다.` }
            : r.seniorShares === 0 ? { code: 'ZeroAmount', reason: '정리할 지분이 없습니다.' } : null;
          rows.push({ kind: 'senior', owner: r.pubkey ?? r.id, label: r.label, shares: String(r.seniorShares), enabled: !why, ...(why ?? {}) });
        }
        const outs = c.groups.map((g) => c.outstanding((n) => n.debtorKey === g.key)).filter((x) => x > 0).sort((a, b) => b - a);
        const top5 = outs.slice(0, 5).reduce((a, b) => a + b, 0);
        return {
          junior: {
            juniorCash: money(p.juniorCash), deposited: money(this.juniorDep), withdrawn: money(this.juniorWd), accrualNet: money(Math.abs(net)), accrualNetNegative: net < 0, txs: 0,
            method: '예치, 인출은 모의 장부에서 셉니다(서버에서는 준비금 금고를 건드린 체인 거래에서 셉니다). 적립은 장부(공동 준비금)에서 예치를 빼고 인출을 더한 나머지입니다. 손실을 메운 몫이 있으면 그만큼 작게 나옵니다.',
          },
          writeDown: { juniorCashZero: p.juniorCash === 0, navFull: money(nav), seniorNavZero: nav === 0, rows },
          caps: { groupCapBps: P.groupCapBps, vesselCapBps: P.vesselCapBps, supplierCapBps: P.supplierCapBps, juniorMinBps: P.juniorMinBps, navFull: money(nav) },
          concentration: { top5: money(top5), top5Bps: nav > 0 ? Math.floor((top5 * 10_000) / nav) : 0, designBps: 3000, groups: outs.length },
        };
      }),
      writeDown: (body) => write(() => {
        const r = c.roles.find((x) => x.id === body.owner || x.pubkey === body.owner);
        if (!r) return err('BadInput', 'owner 는 역할 id 나 공개 키입니다.');
        if (body.kind === 'junior') {
          if (c.pool.juniorCash > 0) return fail('BadStatus');
          if (r.juniorShares === 0) return fail('ZeroAmount');
          c.pool.juniorSharesTotal -= r.juniorShares; r.juniorShares = 0;
        } else {
          if (c.navFull() > 0) return fail('BadStatus');
          if (r.seniorShares === 0) return fail('ZeroAmount');
          c.pool.seniorSharesTotal -= r.seniorShares; r.seniorShares = 0;
        }
        return { ok: true, tx: fakeSig() };
      }),
      realRecord: () => read((): RealRecord => ({
        label: '시연선 V-01', dwellHours: 21.9, source: '실제 기록(PORT-MIS 공개 자료 한 건). 오프라인 모의에는 서버가 data/portmis/calls.csv 에서 읽은 값을 적어 두었습니다',
        hidden: '날짜, 시각, 선석, 선명, 신고 대리점은 보이지 않습니다',
      })),
      registry: () => read((): RegistryView => {
        const label = (fp: string) => {
          const n = c.note(fp);
          return n ? `${c.vessel(n.vesselKey)?.name ?? '배'}, 송장 ${n.line}, 액면 $${(n.face / 1e6).toLocaleString('en-US')}(합성)` : undefined;
        };
        return {
          loaded: true, programId: '4rufgeKnwvwi1xD8djoC6FsA71h4GPpszoWLaXnqHmDJ', admin: base58('reg-admin', 44), actors: this.actors,
          claims: [...this.reg.entries()].map(([fp, x]) => ({ fingerprint: fp, financier: this.actors.find((a) => a.id === x.financier)!.pubkey, financierLabel: this.actors.find((a) => a.id === x.financier)!.label, claimedTs: x.ts, noteLabel: label(fp) }))
            .sort((a, b) => b.claimedTs - a.claimedTs),
          candidates: [...c.notes].sort((a, b) => b.deliveryTs - a.deliveryTs).map((n) => ({ fingerprint: n.fp, label: `${label(n.fp)}${this.reg.has(n.fp) ? ', 잡힘' : ''}` })),
        };
      }),
      registryClaim: (body) => write(() => {
        const a = this.actors.find((x) => x.id === body.actor);
        if (!a) return err('BadInput', "actor 는 'fin1' | 'fin2' | 'outsider' 입니다.");
        if (!/^[0-9a-f]{64}$/.test(body.fingerprint)) return err('BadInput', '송장 지문은 64자 16진수입니다.');
        // 프로그램과 같은 순서: 지문 계정 만들기(이미 있으면 거절)가 회원 목록 검사보다 먼저다
        if (this.reg.has(body.fingerprint)) return regFail('AlreadyClaimed');
        if (!a.listed) return regFail('NotFinancier');
        this.reg.set(body.fingerprint, { financier: a.id, ts: c.now() });
        return { ok: true, tx: fakeSig() };
      }),
      registryRelease: (body) => write(() => {
        const a = this.actors.find((x) => x.id === body.actor);
        if (!a) return err('BadInput', "actor 는 'fin1' | 'fin2' | 'outsider' 입니다.");
        const got = this.reg.get(body.fingerprint);
        if (!got) return err('AccountNotInitialized', '이 지문을 잡은 금융회사가 없습니다.');
        if (got.financier !== a.id) return regFail('NotClaimant');
        this.reg.delete(body.fingerprint);
        return { ok: true, tx: fakeSig() };
      }),
    };
  }
}
