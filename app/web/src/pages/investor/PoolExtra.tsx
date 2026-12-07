import { useState } from 'react';
import { extraOf } from '../../api/extra';
import type { ApiError, PoolExtra } from '../../api/types';
import { ErrorBox, Panel, Spinner, Tag } from '../../components/ui';
import { pct, short, usd } from '../../lib/format';
import { useData, useSession } from '../../lib/session';

/** 시범 풀 모의 손실표(sim/results/pilot_v6.md 1-2절 그대로). 약정 자금 0원, 회수 0·상환청구권 없음의 가장 나쁜 가정 */
const PILOT_ROWS: [string, string, string, string, string][] = [
  ['그 밖의 채무자 1곳(2%)', '4,800만', '4,800만', '0', '5.52억'],
  ['공급업체 1곳의 채권이 전부 허위(5%)', '1.20억', '1.20억', '0', '4.80억'],
  ['대형 채무자 1곳(10%)', '2.40억', '2.40억', '0', '3.60억'],
  ['허위 공급업체 1곳 + 대형 채무자 1곳', '3.60억', '3.60억', '0', '2.40억'],
  ['대형 채무자 2곳(20%)', '4.80억', '4.80억', '0', '1.20억'],
  ['대형 채무자 3곳(30%)', '7.20억', '6.00억', '1.20억 (선순위 24억의 5.0%)', '0'],
];

/** 풀 화면 아래쪽: 후순위 예치와 준비금 적립, 값 0인 지분 정리, 집중도, 시범 풀 모의 손실표, 알려진 위험 */
export function PoolExtraSections() {
  const { roleId } = useSession();
  const { data: x, error } = useData((a) => extraOf(a, roleId).poolExtra(), [roleId]);
  return (
    <>
      <ErrorBox error={error} />
      {x && (
        <div className="grid-2">
          <JuniorSplit x={x} />
          <WriteDown x={x} />
        </div>
      )}
      {x?.concentration && x.concentration.top5Bps > x.concentration.designBps && (
        <div className="callout warn" data-testid="concentration-warning">
          <div className="t">집중도 경고(화면 계산)</div>
          <p className="small" style={{ marginTop: 4 }}>나가 있는 원금이 큰 채무자 상위 5곳의 합이 {usd(x.concentration.top5)}로 순자산의 {pct(x.concentration.top5Bps)}입니다. 설계 한도 {pct(x.concentration.designBps)}를 넘습니다. 이 한도는 프로그램에 없습니다. 서버가 세어 경고만 합니다.</p>
        </div>
      )}
      {x?.concentration && x.concentration.top5Bps <= x.concentration.designBps && (
        <p className="small sub">집중도: 상위 5곳 {usd(x.concentration.top5)}(순자산의 {pct(x.concentration.top5Bps)}). 설계 한도 {pct(x.concentration.designBps)}는 프로그램에 없고 화면이 세어 보입니다. <Tag kind="design" /></p>
      )}
      <div className="stack">
        <Panel title="시범 풀 모의 손실표" meta={<>모의 · 약정 자금 0원 · 원화 <Tag kind="design">모의</Tag></>} className="flush">
          <div className="tbl-wrap">
            <table className="tbl" data-testid="pilot-loss">
              <thead><tr><th>일어난 일(전액 미지급, 회수 0)</th><th className="r">잃은 선지급 원금</th><th className="r">후순위</th><th className="r">선순위</th><th className="r">남는 후순위</th></tr></thead>
              <tbody>{PILOT_ROWS.map((r) => <tr key={r[0]}><td>{r[0]}</td><td className="r num">{r[1]}</td><td className="r num">{r[2]}</td><td className="r num">{r[3]}</td><td className="r num">{r[4]}</td></tr>)}</tbody>
            </table>
          </div>
          <p className="small sub" style={{ padding: '8px 18px 14px' }}>
            조건: 풀 30억 원(선순위 24억, 후순위 6억), 한도는 선순위 순자산 기준, 첫 회전이라 유보금 0으로 본 가장 나쁜 경우. 그 밖의 채무자 한 곳 4,800만 원 전액 미지급 → 후순위 4,800만 원, 선순위 0.
            숫자는 sim/results/pilot_v6.md 1-2절 그대로입니다. 위의 지금 풀(달러, 합성)과는 다른 모의입니다.
          </p>
        </Panel>
        <Panel title="알려진 위험: 상환 직전 예치(G2)" meta="고치지 않음">
          <p className="small" data-testid="g2-note">
            선순위 수익은 채권이 닫힐 때 풀 현금에 한꺼번에 들어옵니다. 그래서 상환 직전에 예치하고 직후에 빼면 기다리지 않은 수익을 가져갑니다.
            프로그램은 이것을 고치지 않습니다. 승인된 투자자만 예치하고, 시범 풀에서 시작합니다. 손해는 그 채권 수수료 크기로 묶입니다.
          </p>
        </Panel>
      </div>
    </>
  );
}

function JuniorSplit({ x }: { x: PoolExtra }) {
  const j = x.junior;
  return (
    <Panel title="후순위 준비금이 어디서 왔나" meta={<>공동 준비금(장부) {usd(j.juniorCash)} <Tag kind="chain" /></>}>
      <dl className="kv" data-testid="junior-split">
        <dt>후순위 예치</dt><dd className="num">{usd(j.deposited)}</dd>
        <dt>후순위 인출</dt><dd className="num">− {usd(j.withdrawn)}</dd>
        <dt>상환 준비금 적립(나머지)</dt><dd className="num">{j.accrualNetNegative ? '− ' : ''}{usd(j.accrualNet)}</dd>
      </dl>
      <p className="small sub" style={{ marginTop: 8 }}>어떻게 셌나: {j.method}{j.txs ? ` (읽은 거래 ${j.txs}건)` : ''}</p>
    </Panel>
  );
}

function WriteDown({ x }: { x: PoolExtra }) {
  const { api, roleId, txToast, bump } = useSession();
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<ApiError | null>(null);
  const send = async (kind: 'junior' | 'senior', owner: string) => {
    setBusy(kind + owner); setErr(null);
    const r = await extraOf(api, roleId).writeDown({ kind, owner });
    setBusy(null);
    txToast(r.ok ? '값 0인 지분 정리' : '값 0인 지분 정리 거절', r);
    if (!r.ok) setErr(r.error); else bump();
  };
  return (
    <Panel title="값 0인 지분 정리" meta="누구나 부릅니다 · 돈은 움직이지 않습니다">
      <p className="small">
        손실로 값이 0이 된 지분을 주인이 태우지 않고 두면(키 분실, 해산, 버티기) 새 예치가 막힙니다. 그때 누구나 그 지분을 0으로 정리합니다.
        후순위는 공동 준비금(장부)이 0일 때만, 선순위는 순자산(풀 현금 + 나가 있는 원금)이 0일 때만 됩니다. 값이 남아 있으면 프로그램이 거절합니다(BadStatus).
      </p>
      <ul className="list small" style={{ marginTop: 8 }} data-testid="write-down">
        {x.writeDown.rows.map((r) => (
          <li key={r.kind + r.owner} style={{ padding: '6px 0' }} data-testid={`write-down-${r.kind}`}>
            <div className="row" style={{ justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
              <span>{r.kind === 'junior' ? '후순위' : '선순위'} · {r.label ?? short(r.owner, 6, 4)} · 지분 {(Number(r.shares) / 1e6).toLocaleString('en-US', { maximumFractionDigits: 2 })}좌</span>
              <span className="row" style={{ gap: 6 }}>
                <button type="button" className="btn secondary small" disabled={!r.enabled || !!busy} title={r.reason} data-testid="write-down-btn"
                  onClick={() => send(r.kind, r.owner)}>{busy === r.kind + r.owner && <Spinner />}정리하기</button>
                {!r.enabled && <button type="button" className="btn ghost small" disabled={!!busy} onClick={() => send(r.kind, r.owner)} data-testid="write-down-force">그래도 보내서 거절 보기</button>}
              </span>
            </div>
            {!r.enabled && r.reason && <div className="sub" data-testid="write-down-reason">못 하는 까닭: {r.reason}{r.code ? ` (${r.code})` : ''}</div>}
          </li>
        ))}
      </ul>
      <ErrorBox error={err} title="거절" />
    </Panel>
  );
}
