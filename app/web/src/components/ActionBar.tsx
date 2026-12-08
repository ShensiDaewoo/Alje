import { useRef, useState, type ReactNode } from 'react';
import { useLocation } from 'wouter';
import type { ActionId, ActionState, ApiError, NoteActionPath, NoteX, TxResult } from '../api/types';
import { usd, pct } from '../lib/format';
import { useSession } from '../lib/session';
import { readFileForUpload } from '../lib/files';
import { Dialog, MoneyMove } from './Dialog';
import { ErrorBox, Spinner } from './ui';

const PATH: Partial<Record<ActionId, NoteActionPath>> = {
  countersign: 'countersign', verifyDocument: 'verify', advance: 'advance', recordPayment: 'payment', attestPaid: 'attest-paid',
  markOverdue: 'overdue', openDispute: 'dispute', resolveDispute: 'resolve', cancelUnadvanced: 'cancel', dismissDispute: 'dismiss',
  settleShort: 'settle-short', writeOff: 'write-off',
};
const PRIMARY: ActionId[] = ['advance', 'verifyDocument', 'attachReceipt', 'attestPaid', 'recordPayment', 'repay', 'resolveDispute'];
const DANGER: ActionId[] = ['writeOff', 'cancelUnadvanced', 'settleShort', 'markOverdue'];

type Pending = { a: ActionState; force: boolean } | null;
/** 체인 밖 규칙으로 화면이 막는 까닭(프로그램에 보내지 않는다). 매입 보류·보완 대기 */
const OFFCHAIN_HOLD = ['PurchaseHold', 'SupplementOpen', 'ShortConsentMissing'];

/** 채권 하나의 행동 단추. 모두 note.actions에서 나온다(서버가 역할·상태·시각으로 계산). 막힌 단추는 이유를 보이고, 시연으로 보내서 거절을 볼 수 있다 */
export function ActionBar({ note, exclude = [], compact = false, onDone }: { note: NoteX; exclude?: ActionId[]; compact?: boolean; onDone?: (r: TxResult) => void }) {
  const { api, txToast, bump, role } = useSession();
  const [, navigate] = useLocation();
  const [busy, setBusy] = useState<ActionId | null>(null);
  const [error, setError] = useState<{ a: string; e: ApiError } | null>(null);
  const [pending, setPending] = useState<Pending>(null);
  const [whyOpen, setWhyOpen] = useState<ActionId | null>(null);
  const [upheld, setUpheld] = useState<'yes' | 'no'>('no');
  const [payAmount, setPayAmount] = useState(String(note.face.usd));
  // 매입 금융회사가 연체로 표시하기 전 확인할 것(B-024). 화면 점검이고 프로그램 조건이 아니다
  const [od, setOd] = useState({ po: false, received: false, noDispute: false });
  const fileRef = useRef<HTMLInputElement>(null);
  const actions = note.actions.filter((a) => !exclude.includes(a.id));

  if (!role) return null;
  if (!actions.length) {
    if (compact) return null;
    return <p className="small sub">{role.kind === 'public' ? '공개 조회 역할은 만기와 유예가 지난 채권의 연체 표시만 합니다. 지금 할 일이 없습니다.' : '지금 이 역할로 할 일이 없습니다.'}</p>;
  }

  const send = async (a: ActionState, body?: Record<string, unknown>) => {
    const path = PATH[a.id];
    if (!path) return;
    setBusy(a.id); setError(null);
    const r = await api.act(note.fp, path, body);
    setBusy(null); setPending(null);
    txToast(a.label, r, note.fp);
    if (!r.ok) setError({ a: a.label, e: r.error });
    bump();
    onDone?.(r);
  };

  const start = (a: ActionState, force = false) => {
    setWhyOpen(null);
    if (force && a.code && OFFCHAIN_HOLD.includes(a.code)) return;
    if (a.id === 'markOverdue') setOd({ po: false, received: false, noDispute: false });
    if (a.id === 'verifyDocument' && !force) { navigate(`/a/review/${note.fp}`); return; }
    if (a.id === 'repay') { navigate('/o/bank'); return; }
    if (a.id === 'attachReceipt') { fileRef.current?.click(); return; }
    if (force) { void send(a, a.id === 'resolveDispute' ? { upheld: false } : a.id === 'recordPayment' ? { amountUsd: note.face.usd } : {}); return; }
    setPending({ a, force });
  };

  const onFile = async (f: File | undefined) => {
    if (!f) return;
    const a = actions.find((x) => x.id === 'attachReceipt')!;
    setBusy('attachReceipt'); setError(null);
    const up = await readFileForUpload(f);
    const r = await api.attachFile(note.fp, { kind: 'receipt', name: f.name, sha256: up.sha256, dataUrl: up.dataUrl });
    setBusy(null);
    txToast(a.label, r, note.fp);
    if (!r.ok) setError({ a: a.label, e: r.error });
    bump();
    onDone?.(r);
    if (fileRef.current) fileRef.current.value = '';
  };

  const unrecovered = Math.max(0, note.advance.usd - Math.min(note.repaid.usd, note.advance.usd));
  const advAmt = note.advanceRateBps ? Math.floor(note.face.usd * note.advanceRateBps) / 10000 : 0;
  const explain = (a: ActionState): { title: string; body: ReactNode; confirm: string; tone?: 'danger' } => {
    switch (a.id) {
      case 'advance':
        return {
          title: '선지급할까요?', confirm: `${usd(advAmt)} 선지급`,
          body: <>
            <p>풀 현금에서 업체에 바로 보냅니다. 수수료는 상환 때 액면에서 뗍니다.</p>
            <MoneyMove rows={[
              ['풀 현금 → ' + (note.supplier.label ?? '업체'), usd(advAmt)],
              ['선지급 비율', pct(note.advanceRateBps)],
              ['수수료(액면 기준, 상환 때 뗌)', `${pct(note.feeBps)}, ${usd(Math.floor(note.face.usd * note.feeBps) / 10000)}`],
              ['미상환 원금', '+' + usd(advAmt)],
            ]} />
          </>,
        };
      case 'markOverdue':
        if (note.advance.usd > 0 && note.status === 'advanced' && /연체 원금에만/.test(a.label)) {
          return {
            title: '연체 원금에 넣을까요?', confirm: '연체 원금에 넣기', tone: 'danger',
            body: <>
              <p>입금 반영 기간 안입니다. 상태는 '선지급됨'으로 남고, 돌아오지 않은 원금만 손상 원금으로 잡아 환매 값에서 뺍니다.</p>
              <MoneyMove rows={[['손상 원금(환매 값에서 뺌)', usd(unrecovered)], ['상태', '선지급됨 그대로'], ['연체 표시', '반영 기간이 끝난 뒤 누구나, 그 전에는 매입 금융회사(관리자)만']]} />
              <p className="small sub" style={{ marginTop: 8 }}>반영 기간 안에 다시 부르면 프로그램이 거절합니다(PostingLagNotOver).</p>
            </>,
          };
        }
        return {
          title: '연체로 표시할까요?', confirm: '연체 표시', tone: 'danger',
          body: <>
            {role.kind === 'admin' && (
              <div className="callout warn" style={{ marginBottom: 10 }} data-testid="overdue-checklist">
                <div className="t">표시하기 전에 확인합니다(체인 밖)</div>
                <label className="check" style={{ marginTop: 6 }}><input type="checkbox" checked={od.po} onChange={(e) => setOd((x) => ({ ...x, po: e.target.checked }))} /><span>발주서(PO)가 이 채무자 이름으로 있습니다</span></label>
                <label className="check" style={{ marginTop: 4 }}><input type="checkbox" checked={od.received} onChange={(e) => setOd((x) => ({ ...x, received: e.target.checked }))} /><span>송장 접수일과 만기를 채무자에게 확인했습니다</span></label>
                <label className="check" style={{ marginTop: 4 }}><input type="checkbox" checked={od.noDispute} onChange={(e) => setOd((x) => ({ ...x, noDispute: e.target.checked }))} /><span>품질, 수량 다툼(분쟁)이 없습니다</span></label>
                <p className="tiny sub" style={{ marginTop: 6 }}>연체 기록은 이 앱의 공개 조회에만 보이고, 다른 곳에 내보내지 않습니다.</p>
              </div>
            )}
            <p>돈은 움직이지 않습니다. {note.advance.usd > 0 ? '돌아오지 않은 원금을 손상 원금으로 잡아 환매 값 계산에서 뺍니다.' : '선지급하지 않은 채권이라 배 기록만 바뀝니다.'}</p>
            <MoneyMove rows={[
              ...(note.advance.usd > 0 ? [['손상 원금(환매 값에서 뺌)', usd(unrecovered)] as [ReactNode, ReactNode], ['채무자 그룹 점수', '−150점'] as [ReactNode, ReactNode]] : []),
              ['배 점수', '−150점'],
            ]} />
            <p className="small sub" style={{ marginTop: 8 }}>입금이 뒤에 들어와 입금일이 만기+유예 안이면 제때로 다시 셉니다(입금일 소급 건수가 하나 늘어납니다).</p>
          </>,
        };
      case 'settleShort': {
        const loss = Math.max(0, note.advance.usd - note.repaid.usd);
        return {
          title: '감액 종결할까요?', confirm: '감액 종결', tone: 'danger',
          body: <>
            <p>들어온 돈으로 이 채권을 닫습니다. 업체의 서면 동의가 있어야 합니다(운영 규칙). 동의 기록과 동의서 해시는 채권 화면의 「감액 종결 동의」 칸에 있습니다.</p>
            <MoneyMove rows={[
              ['액면', usd(note.face)], ['받은 돈', usd(note.repaid)], ['못 받은 원금(손실)', usd(loss)],
              ['손실을 메우는 순서', '업체 유보금 → 후순위 → 선순위'], ['결제 이력', '감액 1건'],
            ]} />
          </>,
        };
      }
      case 'writeOff':
        return {
          title: '상각할까요?', confirm: `${usd(unrecovered)} 상각`, tone: 'danger',
          body: <>
            <p>돌아오지 않은 원금을 손실로 잡습니다. 되돌릴 수 없습니다.</p>
            <MoneyMove rows={[
              ['손실(선지급 원금 − 받은 원금)', usd(unrecovered)], ['메우는 순서', '업체 유보금 → 후순위 → 선순위'],
              ['채무자, 배 기록', '부도 1건(점수 −300)'],
            ]} />
          </>,
        };
      case 'cancelUnadvanced':
        return {
          title: '선지급 전에 취소할까요?', confirm: '취소', tone: 'danger',
          body: <>
            <p>돈은 움직이지 않습니다. 선지급 전 취소가 곧 매입 승인 철회입니다(따로 철회하는 기능은 없습니다). 같은 줄 번호는 다시 쓸 수 없고, 고친 줄은 새 줄 번호로 올립니다.</p>
            <MoneyMove rows={[['허가 건 배정액', '−' + usd(note.face)], ['풀 현금', '변화 없음']]} />
          </>,
        };
      case 'dismissDispute':
        return { title: '분쟁을 기각할까요?', confirm: '분쟁 기각', body: <p>선지급 전 분쟁을 기각하고 이전 상태로 되돌립니다. 돈은 움직이지 않습니다.</p> };
      case 'resolveDispute':
        return {
          title: '분쟁을 판정합니다', confirm: '판정 보내기',
          body: <>
            <fieldset className="seg" style={{ border: 0, padding: 0, margin: '0 0 10px' }}>
              <legend className="sr-only">판정</legend>
              <label><input type="radio" name="up" checked={upheld === 'no'} onChange={() => setUpheld('no')} />기각(이전 상태로)</label>
              <label><input type="radio" name="up" checked={upheld === 'yes'} onChange={() => setUpheld('yes')} />인용(채권 취소)</label>
            </fieldset>
            {upheld === 'yes'
              ? <MoneyMove rows={[['채권', '취소'], ['허가 건 배정액', '−' + usd(note.face)], ...(note.advance.usd > 0 ? [['손실(돌아오지 않은 원금)', usd(unrecovered)] as [ReactNode, ReactNode], ['메우는 순서', '업체 유보금 → 후순위 → 선순위'] as [ReactNode, ReactNode]] : [['풀 현금', '변화 없음'] as [ReactNode, ReactNode]])]} />
              : <MoneyMove rows={[['채권', '분쟁 전 상태로'], ['돈', '움직이지 않음']]} />}
          </>,
        };
      case 'recordPayment':
        return {
          title: '수금을 신고합니다', confirm: '수금 신고',
          body: <>
            <div className="field">
              <label htmlFor="payamt">받은 금액(US$)</label>
              <input id="payamt" className="input" inputMode="decimal" value={payAmount} onChange={(e) => setPayAmount(e.target.value)} />
            </div>
            <p className="small sub" style={{ marginTop: 8 }}>업체 신고라 점수에는 들어가지 않습니다. 심사 담당 두 사람이 은행 입금을 보고 입금 확인 서명을 해야 이 업체–채무자의 첫 거래로 셉니다. 액면 전액을 받았다는 신고만 셉니다.</p>
          </>,
        };
      case 'attestPaid':
        return {
          title: '입금 확인 서명', confirm: '입금 확인 서명',
          body: <p>은행 입금 내역에서 채무자({note.debtor.label ?? '미확인'})가 액면 {usd(note.face)}(은행 수수료 허용폭 안)을 보낸 것을 확인했습니다. 두 사람이 서명하면 이 업체–채무자의 첫 거래가 닫힙니다.</p>,
        };
      case 'openDispute':
        return { title: '분쟁 제기 서명', confirm: '분쟁 서명', tone: 'danger', body: <p>심사 담당 두 사람이 서명하면 분쟁 상태가 됩니다. 분쟁 중인 채권은 연체로 세지 않습니다. 돈은 움직이지 않습니다.</p> };
      case 'countersign':
        return { title: '선장 서명', confirm: '보내기', body: <p>관문 2에서는 선장 서명 경로를 쓰지 않습니다.</p> };
      default:
        return { title: a.label, confirm: a.label, body: null };
    }
  };

  const sorted = [...actions].sort((x, y) => (Number(y.enabled) - Number(x.enabled)) || (PRIMARY.indexOf(y.id) >= 0 ? 1 : 0) - (PRIMARY.indexOf(x.id) >= 0 ? 1 : 0));
  const firstEnabled = sorted.find((a) => a.enabled && PRIMARY.includes(a.id));

  return (
    <div>
      <div className="actbar">
        {sorted.map((a) => {
          const cls = !a.enabled ? 'btn' : a === firstEnabled ? 'btn route' : DANGER.includes(a.id) ? 'btn danger' : 'btn secondary';
          return (
            <div className="act pop" key={a.id}>
              <button type="button" className={`${cls}${compact ? ' small' : ''}`} aria-disabled={!a.enabled || undefined}
                title={a.enabled ? undefined : a.reason} data-action={a.id}
                onClick={() => (a.enabled ? start(a) : setWhyOpen(whyOpen === a.id ? null : a.id))}
                aria-expanded={!a.enabled ? whyOpen === a.id : undefined}>
                {busy === a.id && <Spinner />}{a.label}{a.id === 'verifyDocument' && a.enabled ? ' (대조 화면)' : ''}
              </button>
              {!a.enabled && !compact && a.reason && <span className="why">{a.reason}</span>}
              {!a.enabled && whyOpen === a.id && (
                <div className="popbox" role="dialog" aria-label={`${a.label}: 지금 할 수 없는 이유`}>
                  <p><b>지금은 할 수 없습니다.</b> {a.reason}</p>
                  {a.code && OFFCHAIN_HOLD.includes(a.code) ? (
                    <>
                      {a.hint && <p className="small" style={{ marginTop: 6 }}>{a.hint}</p>}
                      <div className="row" style={{ marginTop: 8 }}><button type="button" className="btn small ghost" onClick={() => setWhyOpen(null)}>닫기</button></div>
                      <p className="tiny sub" style={{ marginTop: 6 }} data-testid="offchain-hold-note">{a.code === 'ShortConsentMissing' ? '체인 밖 운영 규칙(업체 동의)입니다. 프로그램은 감액 종결을 거절하지 않으므로 화면이 보내지 않습니다.' : '매입 금융회사의 체인 밖 심사 규칙입니다. 프로그램은 이 줄을 거절하지 않으므로 화면이 보내지 않습니다.'}</p>
                    </>
                  ) : (
                    <>
                      <div className="row" style={{ marginTop: 8 }}>
                        <button type="button" className="btn small secondary" onClick={() => start(a, true)} data-force={a.id}>그래도 보내서 거절 보기</button>
                        <button type="button" className="btn small ghost" onClick={() => setWhyOpen(null)}>닫기</button>
                      </div>
                      <p className="tiny sub" style={{ marginTop: 6 }}>시연: 거래를 보내면 프로그램이 같은 이유로 거절합니다.</p>
                    </>
                  )}
                </div>
              )}
            </div>
          );
        })}
        <input ref={fileRef} type="file" accept="image/*,application/pdf" hidden onChange={(e) => onFile(e.target.files?.[0])} aria-label="인수증 파일" />
      </div>
      {error && <div style={{ marginTop: 10 }}><ErrorBox error={error.e} title={`${error.a} 거절`} /></div>}
      {pending && (() => {
        const ex = explain(pending.a);
        return (
          <Dialog open title={ex.title} onClose={() => setPending(null)} footer={<>
            <button type="button" className="btn secondary" onClick={() => setPending(null)}>그만두기</button>
            <button type="button" className={ex.tone === 'danger' ? 'btn danger' : 'btn route'} data-confirm={pending.a.id}
              disabled={busy !== null || (pending.a.id === 'markOverdue' && role.kind === 'admin' && !/연체 원금에/.test(pending.a.label) && !(od.po && od.received && od.noDispute))}
              onClick={() => send(pending.a, pending.a.id === 'resolveDispute' ? { upheld: upheld === 'yes' } : pending.a.id === 'recordPayment' ? { amountUsd: Number(payAmount.replace(/[,$\s]/g, '')) } : undefined)}>
              {busy !== null && <Spinner />}{ex.confirm}
            </button>
          </>}>
            {ex.body}
          </Dialog>
        );
      })()}
    </div>
  );
}
