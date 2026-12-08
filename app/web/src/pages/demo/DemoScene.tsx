// 시연 장면: 발표 대본(3분 판) 순서대로 화면을 넘긴다. 문제 → 장면 → 다음 송장의 값 → 손실 순서 → 필요한 것 → 없는 것.
// 합성선 S-08 의 거래는 모두 합성이다. 실제 기록(V-01)은 체류 시간만 보인다.
import { useIsMobile } from '../../lib/useIsMobile';
import { Usd } from '../../components/Brief';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Hero } from '../../components/Hero';
import { Link, useLocation } from 'wouter';
import type { ApiError, BankApplyResult, NoteDetail, TxResult } from '../../api/types';
import { ApiFailure } from '../../api/types';
import { LinkTable, NextInvoiceCompare, PilotLossTable, RealCallCard, UNPAID_TITLE, UnpaidChip } from '../../components/DemoParts';
import { ErrorBox, GradeBadge, Panel, Spinner, StatusChip, Tag } from '../../components/ui';
import { toCsv } from '../../lib/csv';
import { pct, usd } from '../../lib/format';
import { useChainNow, useData, useSession } from '../../lib/session';

const PREFILL = 'hj-bank-prefill';
/** 은행 화면에 넘길 은행 내역(합성). 은행 화면이 한 번 읽고 지운다 */
export function putBankPrefill(csv: string, name: string) { try { sessionStorage.setItem(PREFILL, JSON.stringify({ csv, name })); } catch { /* 저장 못 함 */ } }
export function takeBankPrefill(): { csv: string; name: string } | null {
  try {
    const v = sessionStorage.getItem(PREFILL);
    if (!v) return null;
    sessionStorage.removeItem(PREFILL);
    return JSON.parse(v) as { csv: string; name: string };
  } catch { return null; }
}

const errOf = (e: unknown): ApiError => (e instanceof ApiFailure ? e.error : { code: 'ClientError', message: String(e) });

function Beat({ n, title, say, links, children }: { n: number; title: string; say: string; links?: ReactNode; children?: ReactNode }) {
  return (
    <section className="panel" id={`beat-${n}`} aria-labelledby={`beat-${n}-h`} data-beat={n}>
      <div className="ph">
        <div className="stack" style={{ ['--gap' as string]: '2px' }}>
          <h2 id={`beat-${n}-h`}><span className="num sub">{n}.</span> {title}</h2>
          <p>{say}</p>
        </div>
      </div>
      <div className="pb stack">
        {children}
        {links && <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>{links}</div>}
      </div>
    </section>
  );
}

export function DemoScenePage() {
  const { api, mode, setRole, chainNow, bump, toast } = useSession();
  const mobile = useIsMobile();
  const [full, setFull] = useState(false);
  const [, navigate] = useLocation();
  const now = useChainNow(1000);
  const { data: scene, error, reload } = useData((a) => a.demoScene());
  const [busy, setBusy] = useState<null | 'prep' | 'fresh' | 'retry' | 'late'>(null);
  const [prepErr, setPrepErr] = useState<ApiError | null>(null);
  const [retry, setRetry] = useState<TxResult | null>(null);
  const [late, setLate] = useState<{ ok: boolean; error?: ApiError; out?: BankApplyResult } | null>(null);

  const building = scene?.phase === 'building' || busy === 'prep' || busy === 'fresh';
  // 준비하는 동안 1초마다 다시 읽는다(원장을 새로 시작하는 동안에는 서버가 잠깐 답하지 않는다)
  useEffect(() => {
    if (!building) return;
    const t = setInterval(() => reload(), 1000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [building]);
  // 준비가 끝나면 다른 화면의 값도 다시 읽게 한다
  const was = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (was.current === 'building' && scene && scene.phase !== 'building') bump();
    was.current = scene?.phase;
  }, [scene, bump]);

  const ready = scene?.phase === 'ready' || scene?.phase === 'partial';
  const fps = scene?.notes.map((x) => x.fp).join(',') ?? '';
  const { data: notes } = useData((a) => (scene && ready ? Promise.all(scene.notes.map((x) => a.note(x.fp).catch(() => null))) : Promise.resolve([] as (NoteDetail | null)[])), [fps, ready]);
  const { data: debtors } = useData((a) => (scene && ready ? Promise.all(scene.notes.map((x) => a.debtor(x.debtorKey).catch(() => null))) : Promise.resolve([])), [fps, ready]);
  const { data: vessel } = useData((a) => (scene && ready ? a.vessel(scene.vessel.key).catch(() => null) : Promise.resolve(null)), [scene?.vessel.key, ready]);

  const prepare = async (fresh: boolean) => {
    setBusy(fresh ? 'fresh' : 'prep'); setPrepErr(null); setRetry(null); setLate(null);
    try { await api.demoScenePrepare({ fresh }); } catch (e) { setPrepErr(errOf(e)); }
    reload();
    setBusy(null);
  };

  const [nA, nB] = [notes?.[0] ?? null, notes?.[1] ?? null];
  const [dA, dB] = [debtors?.[0] ?? null, debtors?.[1] ?? null];
  const sA = scene?.notes[0];

  /** 셋째 줄을 다시 올려 본다(업체 A로). 프로그램이 거절한다 */
  const tryThird = async () => {
    if (!scene) return;
    setBusy('retry'); setRetry(null);
    setRole(scene.supplier);
    const r = await api.registerNote({ permitKey: scene.permit.key, line: 3, debtorName: '', faceUsd: 1_000, dueDays: 7, recipient: 'buyer', invoiceNo: 'S08-X-0803' });
    setRetry(r);
    setBusy(null);
  };
  /** A의 늦은 입금을 은행 내역(합성)으로 맞춰 넣는다(운영자로) */
  const lateCsv = () => {
    if (!nA || !sA) return null;
    const left = Math.round((nA.face.usd - nA.repaid.usd) * 100) / 100;
    return toCsv([['paid_on', 'remitter', 'amount', 'memo', 'ref'], [String(chainNow()), sA.debtorName, left.toFixed(2), sA.invoiceNo, `SYN-S08-A-${chainNow()}`]]);
  };
  const applyLate = async () => {
    const csv = lateCsv();
    if (!csv || !nA) return;
    setBusy('late'); setLate(null);
    setRole('admin');
    try {
      const res = await api.bankStatements(csv);
      const mine = res.proposals.filter((p) => p.fp === nA.fp && !p.alreadyApplied);
      if (!mine.length) setLate({ ok: false, error: { code: 'Unmatched', message: '은행 내역에서 A의 송금을 맞추지 못했습니다.', hint: '은행 화면에서 직접 맞춰 보세요.' } });
      else {
        const out = await api.bankApply(mine);
        const ok = out.every((x) => x.result.ok);
        setLate({ ok, out, error: ok ? undefined : (out.find((x) => !x.result.ok)?.result as { error: ApiError }).error });
        toast({ kind: ok ? 'ok' : 'bad', title: ok ? 'A의 늦은 입금을 반영했습니다' : 'A의 입금 반영이 거절됐습니다' });
      }
    } catch (e) { setLate({ ok: false, error: errOf(e) }); }
    bump();
    setBusy(null);
  };
  const toBank = () => {
    const csv = lateCsv();
    if (!csv) return;
    putBankPrefill(csv, '시연 장면 A의 늦은 입금(합성).csv');
    setRole('admin');
    navigate('/o/bank');
  };

  const rejected = (n: NoteDetail | null) => (n?.timeline ?? []).filter((t) => !t.ok && /register/.test(t.action));
  const elapsed = scene?.elapsedMs ? `${(scene.elapsedMs / 1000).toFixed(1)}초` : null;

  if (mobile && !full) {
    // 휴대폰 간단 화면(시안 Demo): 다섯 줄과 단추 하나. 자세한 표는 「자세히 보기」 뒤에 있다
    const rejectedNow = !!retry && !retry.ok;
    const n = !ready ? 0 : nA?.status === 'repaid' ? 5 : rejectedNow ? 3 : 2;
    const adv = (nA && nB) ? nA.advance.usd + nB.advance.usd : null;
    const rows: { t: string; s: React.ReactNode; href?: string }[] = [
      { t: '송장 두 건 등록', s: scene ? <><Usd v={scene.permit.totalUsd} />, 합계와 같음</> : '', href: scene && ready ? `/notes/${scene.notes[0].fp}` : undefined },
      { t: '심사 서명과 선지급', s: adv !== null ? <>선지급 <Usd v={adv} /></> : '두 건 선지급됨' },
      { t: '셋째 송장 거절', s: rejectedNow ? <code>{retry.error?.code}</code> : '금액합계를 넘어 거절' },
      { t: '늦은 입금 반영', s: dA ? `A 지연 ${dA.late}건` : 'A 지연 기록' , href: scene && ready ? `/p/debtors/${scene.notes[0].debtorKey}` : undefined },
      { t: '다음 송장의 값', s: dA && dB ? `A ${dA.grade} ${dA.score}점, B ${dB.grade} ${dB.score}점` : '회사마다 다른 값' , href: '/p' },
    ];
    const errMsg = (prepErr ?? (scene?.error ? { message: scene.error } : null) ?? (late && !late.ok ? late.error : null) ?? (error && !scene ? error : null)) as { message?: string } | null;
    return (
      <div className="page dm" data-scene-phase={scene?.phase ?? 'loading'} data-n={n} data-a={nA?.status ?? ''}>
        <Hero title="시연 장면" />
        <div className="dm-head"><b className="num">{Math.min(n + 1, 5)} / 5</b><span className="chip synthetic">합성</span><button type="button" className="dm-more" onClick={() => setFull(true)}>자세히 보기</button></div>
        <ol className="dm-rows">
          {rows.map((r, i) => {
            const st = i < n ? 'done' : i === n ? 'now' : 'wait';
            const inner = <><span className="dm-dot">{st === 'done' ? '끝' : i + 1}</span><span className="dm-t"><b>{r.t}</b><span>{st === 'done' ? r.s : st === 'now' ? '지금 할 차례' : '기다림'}</span></span></>;
            return <li key={i} className={`dm-row ${st}`} data-row={i} data-state={st}>{st === 'done' && r.href ? <Link href={r.href}>{inner}</Link> : <div>{inner}</div>}</li>;
          })}
        </ol>
        <div className="dm-foot">
          {errMsg?.message && <p className="sub-err" role="alert">{errMsg.message}</p>}
          {scene?.canReset && <button type="button" className="btn secondary" disabled={building || busy !== null} onClick={() => prepare(true)}>처음부터</button>}
          {n === 0 && <button type="button" className="btn route" data-testid="scene-prepare" disabled={building} onClick={() => prepare(false)}>{building ? <><Spinner /> 준비하는 중</> : '장면 준비'}</button>}
          {n === 2 && <button type="button" className="btn route" data-testid="scene-retry" disabled={busy !== null} onClick={tryThird}>{busy === 'retry' ? <Spinner /> : null}셋째 송장 올려 보기</button>}
          {n === 3 && <button type="button" className="btn route" data-testid="scene-late" disabled={busy !== null || !nA || nA.status !== 'overdue'} onClick={applyLate}>{busy === 'late' ? <Spinner /> : null}늦은 입금 반영</button>}
          {n === 5 && <Link href="/p" className="btn route">공개 조회 보기</Link>}
        </div>
      </div>
    );
  }

  return (
    <div className="page stack" data-scene-phase={scene?.phase ?? 'loading'}>
      <Hero title={<>시연 장면 <Tag kind="demo" /> <Tag kind="synthetic" /></>} />
      {mobile && <button type="button" className="btn secondary wide dm-less" onClick={() => { setFull(false); window.scrollTo(0, 0); }}>간단히 보기</button>}
      <div className="page-head">
        <div>
          <p className="lead">발표 대본(3분 판)의 순서대로 넘깁니다. 실제 기록은 체류 시간 한 줄뿐이고, 합성선 S-08의 거래는 모두 합성입니다.</p>
        </div>
      </div>

      <Panel title="장면 준비" meta={mode === 'mock' ? '오프라인 모의: 이 브라우저 안의 가짜 서버라 장면이 처음 자료에 들어 있습니다.' : '로컬 검증기에 장면을 세웁니다. 하루 = 몇 초인 시연 시계로 만기와 유예를 지납니다.'}>
        <div className="row" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <button type="button" className="btn route" data-testid="scene-prepare" disabled={building} onClick={() => prepare(false)}>
            {building ? <><Spinner /> 준비하는 중</> : scene?.phase === 'ready' ? '장면 준비됨(다시 확인)' : '장면 준비'}
          </button>
          {scene?.canReset && (
            <button type="button" className="btn" disabled={building} onClick={() => prepare(true)} title="원장을 지우고 새로 시작한 뒤 장면만 먼저 세웁니다">
              {mode === 'mock' ? '처음 자료로 돌아가기' : '원장을 새로 시작하고 준비'}
            </button>
          )}
          <span className="small sub" data-testid="scene-status">
            {scene ? { none: '아직 장면이 없습니다', building: '준비하는 중', partial: '장면이 일부만 서 있습니다. 준비를 다시 누르세요', ready: '준비됨', failed: '준비 실패' }[scene.phase] : '읽는 중'}
            {elapsed ? `, ${elapsed}` : ''}
          </span>
        </div>
        <ErrorBox error={prepErr ?? (scene?.error ? { code: 'SceneFailed', message: scene.error, hint: '원장을 새로 시작하고 준비해 보세요.' } : null) ?? (error && !scene ? error : null)} />
        {scene && (
          <ol className="small" style={{ margin: '12px 0 0', paddingLeft: 20 }} data-testid="scene-steps">
            {scene.steps.map((s) => (
              <li key={s.id} style={{ color: s.done ? 'var(--ink)' : s.current ? 'var(--route)' : 'var(--sub)' }}>
                {s.done ? '✓ ' : s.current ? '… ' : ''}{s.label}
              </li>
            ))}
          </ol>
        )}
      </Panel>

      <Beat n={1} title="문제" say="부산항 외항선은 하루 안팎 머물고 떠납니다. 업체 실적은 세관 적재허가서로만 인정됩니다."
        links={<Link href="/p" className="btn">공개 조회 열기</Link>}>
        <ul className="small" style={{ margin: 0, paddingLeft: 18 }}>
          <li>부산항 외항선 체류 중앙값 20시간, 컨테이너선 22.4시간</li>
          <li>적재허가서 실적만 인정. 알제는 그 허가서 한 장에서 시작합니다.</li>
        </ul>
      </Beat>

      <Beat n={2} title="실제 기항 한 줄, 허가서 한 장 두 줄" say="여기까지가 실제 기록이고, 그 아래는 합성 거래입니다. 합계를 넘는 셋째 송장은 프로그램이 받지 않습니다."
        links={scene && ready ? <>
          <Link href={`/p/vessels/${scene.vessel.key}`} className="btn">합성선 S-08 화면</Link>
          {scene.notes.map((x) => <Link key={x.fp} href={`/notes/${x.fp}`} className="btn">{x.who} 앞 송장 채권</Link>)}
        </> : undefined}>
        {scene && <RealCallCard dwellHours={scene.realCall.dwellHours} kind={scene.realCall.kind} source={scene.realCall.source} label={scene.realCall.label} />}
        <div className="small sub" style={{ borderTop: '1px dashed var(--line)', paddingTop: 8 }}>아래는 합성 거래입니다 <Tag kind="synthetic" /></div>
        {!ready ? <p className="small sub">장면을 준비하면 합성선 S-08의 허가서 한 장(금액합계 8,000)과 두 줄이 여기에 나옵니다.</p> : (
          <>
            <div className="tbl-wrap">
              <table className="tbl" data-testid="scene-lines" style={{ minWidth: 600 }}>
                <thead><tr><th>송장</th><th>발주 회사(돈 낼 회사)</th><th className="r">액면</th><th className="r">선지급</th><th className="r">비율, 수수료</th><th>지금</th></tr></thead>
                <tbody>
                  {scene!.notes.map((x, i) => {
                    const n = notes?.[i];
                    return (
                      <tr key={x.fp} data-line={x.who}>
                        <td>{x.who} 앞 송장</td>
                        <td>{x.debtorName}</td>
                        <td className="r num">{usd(x.faceUsd)}</td>
                        <td className="r num" data-advance>{n ? usd(n.advance) : '…'}</td>
                        <td className="r num">{n ? `${pct(n.advanceRateBps)}, ${pct(n.feeBps)}` : '…'}</td>
                        <td>{n ? <><StatusChip status={n.status} impaired={n.impaired} /> <UnpaidChip n={n} now={now} /></> : '…'}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <p className="small sub" style={{ margin: 0 }}>
              허가서 금액합계 {usd(scene!.permit.totalUsd)}. 두 쌍(업체 A×A, 업체 A×B) 모두 앞선 거래 하나를 심사 담당 두 사람이 은행 입금 확인 서명(합성)으로 닫은 뒤라 같은 날 같은 조건으로 샀습니다. 수신인이 각 발주 회사라 5%p를 깎았습니다.
            </p>
            <div>
              <b className="small">프로그램이 받지 않은 송장</b>
              <ul className="small" style={{ margin: '4px 0 0', paddingLeft: 18 }} data-testid="scene-rejections">
                {[...rejected(nA), ...rejected(nB)].map((t, i) => <li key={i}>{t.label} <code>{t.error?.code}</code></li>)}
              </ul>
              <div className="row" style={{ gap: 8, marginTop: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                <button type="button" className="btn" data-testid="scene-retry" disabled={busy !== null} onClick={tryThird}>{busy === 'retry' ? <Spinner /> : null}셋째 송장 올려 보기</button>
                {retry && retry.ok && <span className="chip bad">들어갔습니다(예상 밖)</span>}
              </div>
              {retry && !retry.ok && <ErrorBox error={retry.error} title="거절" />}
              <p className="small sub" style={{ margin: '6px 0 0' }}>같은 허가 지문의 같은 줄과 금액합계를 넘는 줄을 거절합니다. 바깥의 이중 양도는 모릅니다.</p>
            </div>
            {nA && <LinkTable n={nA} now={now} />}
            <p className="small sub" style={{ margin: 0 }}>A는 지정 계좌 입금 미확인까지만 표시합니다. <span title={UNPAID_TITLE}>다른 계좌 수금이나 상계까지 조사한 결과는 없습니다.</span></p>
          </>
        )}
      </Beat>

      <Beat n={3} title="다음 송장의 값" say="연체는 A와 그 배에 남고 B에는 남지 않습니다. 같은 배의 다음 송장은 회사마다 값이 다릅니다. 돈 낼 회사를 확인하지 못한 송장은 사지 않습니다."
        links={scene && ready ? <>
          {scene.notes.map((x) => <Link key={x.debtorKey} href={`/p/debtors/${x.debtorKey}`} className="btn">채무자 {x.who} 화면</Link>)}
          <button type="button" className="btn" onClick={toBank} disabled={!nA || nA.status !== 'overdue'}>은행 화면에서 A의 늦은 입금 맞추기(운영자)</button>
        </> : undefined}>
        {!ready ? <p className="small sub">장면을 준비하면 나옵니다.</p> : (
          <>
            <div className="tbl-wrap">
              <table className="tbl" data-testid="scene-records">
                <thead><tr><th>기록</th><th>점수, 등급</th><th>제때, 지연, 열린 연체</th></tr></thead>
                <tbody>
                  {[['채무자 A', dA], ['채무자 B', dB]].map(([k, d]) => {
                    const x = d as typeof dA;
                    return <tr key={k as string}><td>{k as string}</td><td>{x ? <GradeBadge grade={x.grade} score={x.score} /> : '…'}</td><td className="num">{x ? `${x.onTime}, ${x.late}, ${x.overdueOpen}` : '…'}</td></tr>;
                  })}
                  <tr><td>합성선 S-08</td><td>{vessel ? <GradeBadge grade={vessel.grade} score={vessel.score} /> : '…'}</td><td className="num">{vessel ? `${vessel.onTime}, ${vessel.late}, ${vessel.overdueOpen}` : '…'}</td></tr>
                </tbody>
              </table>
            </div>
            <NextInvoiceCompare vessel={scene!.vessel.label} supplier={scene!.supplier}
              rows={scene!.notes.map((x) => ({ who: `${x.who} 앞`, debtorName: x.debtorName, debtorKey: x.debtorKey }))} />
            <div className="row" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              <button type="button" className="btn route" data-testid="scene-late" disabled={busy !== null || !nA || nA.status !== 'overdue'} onClick={applyLate}>
                {busy === 'late' ? <Spinner /> : null}A의 늦은 입금 반영(운영자, 은행 내역 대조)
              </button>
              <span className="small sub">{nA?.status === 'repaid' ? 'A는 입금이 늦게 들어와 닫혔습니다. 지연 1건이 A와 배에 남습니다.' : 'B는 만기 전에 입금이 들어왔습니다. A는 아직 입금 미확인입니다.'}</span>
            </div>
            {late && !late.ok && <ErrorBox error={late.error} title="A 입금 반영" />}
          </>
        )}
      </Beat>

      <Beat n={4} title="손실 순서" say="손실은 그 업체의 유보금, 후순위, 선순위 순서로 프로그램이 나눕니다. 시범 풀에서 채무자 한 곳이 한도 4,800만 원을 다 떼어도 후순위가 지고 선순위는 잃지 않습니다. 숫자는 모의입니다."
        links={<Link href="/i" className="btn">풀 화면</Link>}>
        <PilotLossTable />
      </Beat>

      <Beat n={5} title="필요한 것" say="영도 업체 한 곳의 납품 한 건, 그 건을 심사해 사거나 보완 사유를 돌려줄 금융회사 한 곳이 필요합니다.">
        <ul className="small" style={{ margin: 0, paddingLeft: 18 }}>
          <li>첫 실증은 체인 밖에서 합니다.</li>
          <li>체인의 자리: 금융회사가 둘 이상일 때의 공용 등록부. 같은 송장을 하나만 잡는 것은 로컬 시험까지이고, 선지급과 묶는 것은 <Tag kind="design" />입니다. 둘째 금융회사는 아직 없습니다.</li>
        </ul>
      </Beat>

    </div>
  );
}
