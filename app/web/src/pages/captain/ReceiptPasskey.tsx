// #/receipt/:fp: 선장 패스키(WebAuthn, P-256)로 물품 인수 확인. 체인 밖 검증이다(서버가 검증, 프로그램은 아직 검증하지 않는다).
// 시험은 브라우저 가상 인증기로만 했다. 실제 선장·실제 휴대전화로 시험하지 않았다.
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'wouter';
import { startAuthentication, startRegistration } from '@simplewebauthn/browser';
import { ErrorBox, Panel, Spinner, Tag } from '../../components/ui';
import { chainTime, short } from '../../lib/format';
import { useSession } from '../../lib/session';
import type { ApiError } from '../../api/types';
import { SRows, SubScreen } from '../../components/Brief';
import { useIsMobile } from '../../lib/useIsMobile';
import '../../styles/wallet.css';

type Confirmation = {
  id: number; ts: number; receiptHash: string; assertionHash: string; passkeyPubkeyHash: string; challenge: string; credentialId: string;
  counter: number; userVerified: boolean; receipt: Record<string, unknown> | null; verifiedBy: 'server'; onChain: false;
  precompile: { programId: string; dataHex: string };
};
type Status = {
  fp: string; portCall: string; vessel: { key: string; label: string | null }; arrival: number | null; departed: boolean;
  passkey: { credentialId: string; pubkeyHash: string; p256: string; rpId: string; label: string; createdTs: number } | null;
  confirmations: Confirmation[]; verifiedBy: 'server'; onChain: false; note: string;
};

async function call<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
  const r = await fetch('/api/passkey/' + path, { method, headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const j = await r.json().catch(() => null);
  if (!r.ok || j?.ok === false) throw Object.assign(new Error(j?.error?.message ?? `HTTP ${r.status}`), { api: (j?.error ?? { code: `HTTP${r.status}`, message: `서버가 ${r.status} 응답을 돌려주었습니다.` }) as ApiError });
  return j as T;
}
const apiErr = (e: unknown): ApiError => (e as { api?: ApiError }).api ?? { code: (e as Error)?.name === 'NotAllowedError' ? 'PasskeyCancelled' : 'Passkey', message: `패스키: ${e instanceof Error ? e.message : String(e)}` };
const isIp = () => /^\d+\.\d+\.\d+\.\d+$|^\[/.test(location.hostname);

/** 모의 모드에는 서버가 없다. 패스키 검증은 서버의 일이라 모의로 흉내 내지 않고, 서버를 부르지도 않는다 */
const MOCK_ERR: ApiError = { code: 'MockMode', message: '모의 모드에는 서버가 없어 선장 패스키 인수 확인을 쓸 수 없습니다. 서버에 이어서 여세요.' };

function usePasskeyStatus(fp: string) {
  const { version, mode } = useSession();
  const [st, setSt] = useState<Status | null>(null);
  const [err, setErr] = useState<ApiError | null>(null);
  const [n, setN] = useState(0);
  useEffect(() => {
    if (mode === 'mock') { setSt(null); setErr(MOCK_ERR); return; }
    let alive = true;
    call<Status>('GET', fp).then((s) => { if (alive) { setSt(s); setErr(null); } }, (e) => { if (alive) setErr(apiErr(e)); });
    return () => { alive = false; };
  }, [fp, version, n, mode]);
  return { st, err, mock: mode === 'mock', reload: useCallback(() => setN((x) => x + 1), []) };
}

const ServerCheck = () => (
  <span className="verified-by" data-testid="verified-by">체인 밖 검증(서버)</span>
);

export function ReceiptPasskeyPage({ fp }: { fp: string }) {
  const { st, err: loadErr, reload } = usePasskeyStatus(fp);
  const { bump, toast } = useSession();
  const [busy, setBusy] = useState<'enroll' | 'sign' | null>(null);
  const [err, setErr] = useState<ApiError | null>(null);
  const [items, setItems] = useState('송장 줄의 물품을 받았습니다(합성)');
  const [last, setLast] = useState<Confirmation | null>(null);
  const mobile = useIsMobile();
  const [full, setFull] = useState(false);
  const localhostUrl = `${location.protocol}//localhost${location.port ? `:${location.port}` : ''}${location.pathname}${location.hash}`;

  const enroll = async () => {
    setBusy('enroll'); setErr(null);
    try {
      const optionsJSON = await call<Parameters<typeof startRegistration>[0]['optionsJSON']>('POST', `${fp}/enroll/options`, {});
      const response = await startRegistration({ optionsJSON });
      await call('POST', `${fp}/enroll`, { response });
      toast({ kind: 'ok', title: '선장 패스키 등록: 서버가 검증했습니다(체인 밖)' });
      reload(); bump();
    } catch (e) { setErr(apiErr(e)); }
    setBusy(null);
  };
  const confirm = async () => {
    setBusy('sign'); setErr(null);
    try {
      const o = await call<{ options: Parameters<typeof startAuthentication>[0]['optionsJSON'] }>('POST', `${fp}/receipt/options`, { items });
      const response = await startAuthentication({ optionsJSON: o.options });
      const r = await call<{ confirmation: Confirmation }>('POST', `${fp}/receipt`, { response });
      setLast(r.confirmation);
      toast({ kind: 'ok', title: '물품 인수 확인: 서버가 패스키 서명을 검증했습니다(체인 밖)' });
      reload(); bump();
    } catch (e) { setErr(apiErr(e)); }
    setBusy(null);
  };

  const shown = last ?? st?.confirmations[0] ?? null;
  // 휴대폰 기본 화면(시안 Receipt): 배, 값 세 줄, 서명 상태 칸, 아래 단추 하나. 해시와 다시 등록은 「자세히 보기」 뒤에 있다
  if (mobile && !full) {
    const off = busy !== null || !st || st.departed;
    return (
      <div className="page rcp" data-testid="receipt-passkey">
        <SubScreen back={`/notes/${fp}`}
          title={<><span className="rcp-who">{st?.vessel.label ? `${st.vessel.label} 선장님` : '선장님'}</span>선용품을 받았습니까?</>}
          foot={<>
            {(err ?? loadErr) && <p className="sub-err" data-testid="receipt-err">{(err ?? loadErr)!.message}</p>}
            {isIp() && <p className="sub-err"><a href={localhostUrl}>localhost 주소로 열기</a></p>}
            <p className="b-note">가상 인물, 시연용 화면</p>
            {st && !st.passkey
              ? <button type="button" className="btn route" disabled={off} onClick={enroll}>{busy === 'enroll' && <Spinner />}이 기기에 패스키 등록</button>
              : <button type="button" className="btn route" disabled={off || !st?.passkey} onClick={confirm}>{busy === 'sign' && <Spinner />}받았음, 서명하기</button>}
            <button type="button" className="btn secondary" onClick={() => { setFull(true); window.scrollTo(0, 0); }}>자세히 보기</button>
          </>}>
          <SRows rows={[
            { k: '채권', v: <span className="mono">{short(fp, 8, 6)}</span>, href: `/notes/${fp}` },
            { k: '입항', v: st?.arrival ? chainTime(st.arrival) : '-' },
            { k: '패스키', v: !st ? '-' : st.passkey ? '등록됨' : '등록 전', tone: !st ? undefined : st.passkey ? 'ok' : 'warn' },
          ]} />
          <div className={`rcp-pad${shown ? ' done' : ''}`} data-testid="receipt-state">
            {shown ? <><b>서명 확인됨</b><span className="num">{st ? `${st.confirmations.length}건, ` : ''}마지막 {chainTime(shown.ts)}</span></>
              : <span>{st?.departed ? '출항이 확정돼 받지 않음' : '아직 서명 없음'}</span>}
          </div>
        </SubScreen>
      </div>
    );
  }
  return (
    <div className="page" data-testid="receipt-passkey">
      <div className="page-head">
        <h1>물품 인수 확인(선장 패스키) <Tag kind="demo" /> <Tag kind="synthetic" /></h1>
        <p className="sub">채권 <Link href={`/notes/${fp}`} className="mono">{short(fp, 8, 6)}</Link>{st?.vessel.label ? `, ${st.vessel.label}` : ''}{st?.arrival ? `, 입항 ${chainTime(st.arrival)}` : ''}</p>
      </div>

      <div className="callout warn" style={{ marginBottom: 16 }} data-testid="offchain-note">
        <div className="t">체인 밖 검증</div>
        <p style={{ marginTop: 2 }}>
          이 확인에서는 서버가 WebAuthn 서명을 검증하고 해시를 앱 서버 저장소에 남깁니다. 프로그램은 아직 이 서명을 검증하지 않습니다
          (프로그램 쪽은 설계: secp256r1 사전 컴파일 명령 대조). 선장은 합성이고, 이 화면은 브라우저 가상 인증기로만 시험했습니다.
          실제 선장, 실제 휴대전화로 시험하지 않았습니다.
        </p>
      </div>

      {isIp() && (
        <div className="callout bad" style={{ marginBottom: 16 }}>
          <div className="t">패스키는 IP 주소에서 동작하지 않습니다</div>
          <p><a href={localhostUrl}>localhost 주소로 열기</a></p>
        </div>
      )}
      <ErrorBox error={loadErr} title="불러오지 못했습니다" />

      {st && (
        <div className="passkey-steps">
          <Panel title="1. 선장 패스키 등록" meta="이 기항(port call)에 묶입니다. 체인 밖 등록이고 검증 자리의 정족수 승인은 아직 없습니다(설계)">
            {st.passkey ? (
              <div data-testid="passkey-enrolled">
                <span className="chip ok">등록됨</span> {st.passkey.label}, {st.passkey.rpId}
                <div className="hashes" style={{ marginTop: 8 }}>
                  <span>공개 키(P-256, 압축)</span><code>{st.passkey.p256}</code>
                  <span>공개 키 해시</span><code data-testid="pubkey-hash">{st.passkey.pubkeyHash}</code>
                </div>
              </div>
            ) : <p className="small sub">이 기항에 등록한 패스키가 없습니다.</p>}
            <div className="row" style={{ marginTop: 10 }}>
              <button type="button" className={`btn small ${st.passkey ? 'secondary' : ''}`} data-testid="passkey-enroll" disabled={busy !== null || st.departed} onClick={enroll}>
                {busy === 'enroll' && <Spinner />}{st.passkey ? '다른 패스키로 다시 등록' : '이 기기에 선장 패스키 등록'}
              </button>
            </div>
          </Panel>

          <Panel title="2. 물품 인수 확인" meta="도전값 = sha256(영수 내용 해시 ‖ 기항 계정 주소 ‖ 채권 지문)">
            <label className="field"><span>받은 물품(선장이 적는 칸, 합성)</span>
              <textarea id="receipt-items" rows={2} value={items} onChange={(e) => setItems(e.target.value)} maxLength={500} />
            </label>
            <div className="row" style={{ marginTop: 10 }}>
              <button type="button" className="btn" data-testid="passkey-confirm" disabled={busy !== null || !st.passkey || st.departed} onClick={confirm}>
                {busy === 'sign' && <Spinner />}물품 인수 확인(패스키로 서명)
              </button>
              {st.departed && <span className="small sub">출항이 확정돼 받지 않습니다.</span>}
            </div>
          </Panel>

          {shown && (
            <Panel title={<>인수 확인 기록 <Tag kind="offchain" /></>} meta={`${st.confirmations.length}건, 새것부터`}>
              <div data-testid="passkey-result">
                <ServerCheck /> <span className="small sub">프로그램 검증 아님, 체인에 올리지 않음</span>
                <div className="hashes" style={{ marginTop: 8 }}>
                  <span>패스키 공개 키 해시</span><code>{shown.passkeyPubkeyHash}</code>
                  <span>확인 응답 해시</span><code data-testid="assertion-hash">{shown.assertionHash}</code>
                  <span>영수 내용 해시</span><code data-testid="receipt-hash">{shown.receiptHash}</code>
                  <span>도전값(base64url)</span><code>{shown.challenge}</code>
                  <span>사용자 확인(UV)</span><span>{shown.userVerified ? '있음' : '없음'}, 카운터 {shown.counter}</span>
                </div>
                <details style={{ marginTop: 8 }}>
                  <summary className="small">secp256r1 사전 컴파일 명령(프로그램이 생기면 같은 거래에 넣을 것)</summary>
                  <p className="small sub">프로그램 {short(shown.precompile.programId, 10, 4)}, 데이터 {shown.precompile.dataHex.length / 2}바이트</p>
                  <code className="small" style={{ overflowWrap: 'anywhere' }}>{shown.precompile.dataHex}</code>
                </details>
                {shown.receipt && (
                  <details style={{ marginTop: 6 }}>
                    <summary className="small">영수 내용(서명한 것)</summary>
                    <pre className="small" style={{ whiteSpace: 'pre-wrap' }}>{JSON.stringify(shown.receipt, null, 2)}</pre>
                  </details>
                )}
              </div>
            </Panel>
          )}
        </div>
      )}
      <ErrorBox error={err} title="패스키" />
      {mobile && <button type="button" className="btn secondary wide ndm-less" onClick={() => { setFull(false); window.scrollTo(0, 0); }}>간단히 보기</button>}
    </div>
  );
}

/** 채권 화면에 붙는 작은 칸: 인수 확인 화면으로 가는 길과 남은 기록 수 */
export function PasskeyReceiptPanel({ fp }: { fp: string }) {
  const { st, mock } = usePasskeyStatus(fp);
  if (mock) return (
    <Panel title={<>선장 인수 확인(패스키) <Tag kind="demo" /></>} meta="체인 밖 검증(서버). 프로그램 검증은 설계">
      <p className="small sub" data-testid="passkey-mock-note">{MOCK_ERR.message}</p>
    </Panel>
  );
  return (
    <Panel title={<>선장 인수 확인(패스키) <Tag kind="demo" /></>} meta="체인 밖 검증(서버). 프로그램 검증은 설계">
      <p className="small">
        {st?.confirmations.length ? <><ServerCheck /> {st.confirmations.length}건, 마지막 {chainTime(st.confirmations[0].ts)}</> : '패스키 인수 확인 기록이 없습니다.'}
      </p>
      <Link href={`/receipt/${fp}`} className="btn small secondary" data-testid="open-receipt-passkey" style={{ marginTop: 8, display: 'inline-flex' }}>인수 확인 화면 열기</Link>
    </Panel>
  );
}
