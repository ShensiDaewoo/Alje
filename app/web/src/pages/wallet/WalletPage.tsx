// #/wallet: 서명 방식 고르기, Wallet Standard 지갑 연결, 대역 키(이 브라우저의 Ed25519 키) 만들기·내보내기,
// 관리자의 지갑 공개 키 회원 등록(register_member 그대로, 관리자 시연 키로 서명).
import { useEffect, useState } from 'react';
import { Link } from 'wouter';
import { Hero } from '../../components/Hero';
import { ErrorBox, Panel, Spinner, Tag } from '../../components/ui';
import { short } from '../../lib/format';
import { useSession } from '../../lib/session';
import { deleteStandIn, exportStandIn } from '../../lib/standInWallet';
import { KIND_LABEL, KIND_TAG, connect, disconnect, kindOf, setSignMode, useWalletState } from '../../lib/walletBridge';
import type { ApiError } from '../../api/types';
import { BEmpty, BriefWrap, SRows } from '../../components/Brief';
import { useIsMobile } from '../../lib/useIsMobile';

type Info = {
  feePayer: string; rpc: string; cluster: string; programId: string; airdrop: boolean;
  members: { pubkey: string; roleId: string; kind: string; label: string; tx: string | null; ts: number; onChain: boolean; active: boolean }[];
};

const MEMBER_ROLES = [
  { id: 'supplierA', label: '업체(영도 선용품 A 자리)' },
  { id: 'supplierB', label: '업체(남항 선박용품 B 자리)' },
  { id: 'investor', label: '선순위 투자자' },
  { id: 'junior', label: '후순위 투자자' },
];

export function WalletPage() {
  const { roleId, role, mode, toast, version, bump } = useSession();
  const w = useWalletState();
  const [info, setInfo] = useState<Info | null>(null);
  const [err, setErr] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [regKey, setRegKey] = useState('');
  const [regRole, setRegRole] = useState('supplierA');
  const isAdmin = role?.kind === 'admin' || roleId === 'admin';
  const mobile = useIsMobile();

  useEffect(() => {
    let alive = true;
    fetch('/api/wallet/info', { headers: { 'X-Role': roleId, 'X-Sign-Mode': 'demo' } })
      .then((r) => r.json()).then((j) => { if (alive) setInfo(j?.ok === false ? null : j); }).catch(() => { if (alive) setInfo(null); });
    return () => { alive = false; };
  }, [roleId, version, busy]);
  useEffect(() => { if (w.account && !regKey) setRegKey(w.account.address); }, [w.account, regKey]);

  const me = w.account ? info?.members.find((m) => m.pubkey === w.account!.address) : undefined;

  const doConnect = async (name: string) => {
    const target = w.wallets.find((x) => x.name === name);
    if (!target) return;
    setBusy(name); setErr(null);
    try { await connect(target); } catch (e) { setErr({ code: 'WalletConnect', message: `지갑을 잇지 못했습니다: ${e instanceof Error ? e.message : e}` }); }
    setBusy(null);
  };

  const register = async () => {
    setBusy('register'); setErr(null);
    const kind = w.account?.address === regKey.trim() ? w.kind ?? 'wallet' : 'wallet';
    try {
      const r = await fetch('/api/wallet/members', {
        method: 'POST', headers: { 'X-Role': roleId, 'X-Sign-Mode': 'demo', 'Content-Type': 'application/json' },
        body: JSON.stringify({ wallet: regKey.trim(), roleId: regRole, kind }),
      });
      const j = await r.json();
      if (!r.ok || j.ok === false) setErr(j.error ?? { code: `HTTP${r.status}`, message: '회원 등록이 거절됐습니다.' });
      else { toast({ kind: 'ok', title: '지갑 공개 키 회원 등록: 보냈습니다', tx: j.tx }); bump(); }
    } catch (e) { setErr({ code: 'ClientError', message: String(e) }); }
    setBusy(null);
  };

  const download = async () => {
    const t = await exportStandIn();
    if (!t) return;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([t], { type: 'application/json' }));
    a.download = 'hangjeok-standin-key(대역).json';
    a.click();
    URL.revokeObjectURL(a.href);
  };

  if (mode === 'mock' && mobile) {
    return (
      <div className="page">
        <Hero title="지갑" />
        <div className="bw-brief">
          <BEmpty><b>지갑 서명은 서버에 이어야 씁니다</b></BEmpty>
          <Link href="/" className="btn route wide b-cta">업무 화면으로 돌아가기</Link>
          <p className="b-note">지금은 오프라인 모의 모드</p>
        </div>
      </div>
    );
  }
  if (mode === 'mock') {
    return (
      <div className="page">
        <Hero title="지갑" />
        <div className="wallet-off">
          <Panel title="지갑 서명은 서버 연결이 필요합니다">
            <p className="sub">지금은 오프라인 모의 모드입니다.</p>
            <Link href="/" className="btn">업무 화면으로 돌아가기</Link>
          </Panel>
        </div>
      </div>
    );
  }

  // 휴대폰 기본 화면(시안 Wallet): 서명 열쇠, 값 네 줄, 주소 복사
  const copy = async () => {
    if (!w.account) return;
    try { await navigator.clipboard.writeText(w.account.address); toast({ kind: 'ok', title: '주소를 복사했습니다' }); }
    catch { toast({ kind: 'info', title: '지갑 주소', body: w.account.address }); }
  };
  const brief = !mobile ? null : (
    <>
      <section className="ms-card">
        <span className="ms-k">{role?.label ?? roleId}의 서명 열쇠</span>
        <b className="ms-v mw-key" data-testid="wallet-brief-key">{w.account ? short(w.account.address, 4, 4) : '시연 키'}</b>
        <span className={`ms-s ${w.mode === 'wallet' && !w.account ? 'warn' : 'ok'}`}>{w.mode === 'wallet' ? (w.account ? '지갑으로 서명' : '지갑을 잇지 않음') : '서버가 시연 키로 서명'}</span>
      </section>
      <SRows rows={[
        { k: '서명 방식', v: w.mode === 'wallet' ? '지갑' : '시연 키' },
        { k: '지갑', v: w.account && w.wallet ? `${w.wallet.name}${w.kind ? `, ${KIND_TAG[w.kind]}` : ''}` : `보이는 지갑 ${w.wallets.length}개` },
        { k: '회원', v: !w.account ? '-' : me ? (me.onChain && me.active ? '등록됨' : '체인에 없음') : '등록 기록 없음', tone: !w.account ? undefined : me?.onChain && me.active ? 'ok' : 'warn' },
        { k: '망', v: info ? (info.cluster === 'solana:localnet' ? '로컬 검증기' : info.cluster) : '-' },
      ]} />
      <ErrorBox error={err} title="지갑" />
      {w.account && <button type="button" className="btn route wide b-cta" onClick={copy}>주소 복사</button>}
    </>
  );

  return (
    <div className="page" data-testid="wallet-page">
      {mobile && <Hero title="지갑" />}
      <BriefWrap more={w.account ? '자세히 보기' : '지갑 잇기'} brief={brief}>
      <div className="page-head">
        <h1>지갑 서명 <Tag kind="demo" /></h1>
        <p className="sub">
          기본은 시연 키(서버가 역할별 시험 키로 서명)입니다. 지갑 모드에서는 서버가 서명하지 않은 거래를 만들어 주고(수수료는 서버 키가 먼저 서명),
          고른 역할의 자리를 이 화면에서 고른 지갑이 서명한 뒤 서버가 보냅니다. 이 앱이 시험한 지갑은 <b>모의 지갑</b>(자동 시험이 넣은 것)과
          <b> 대역 키</b>(이 브라우저가 만든 키)뿐입니다. 실제 지갑 앱으로는 시험하지 않았습니다.
        </p>
      </div>

      <Panel title="서명 방식" meta="위 노란 띠에서도 바꿉니다">
        <div className="seg" role="radiogroup" aria-label="서명 방식">
          <label><input type="radio" name="signmode" checked={w.mode === 'demo'} onChange={() => setSignMode('demo')} />시연 키(서버 서명)</label>
          <label><input type="radio" name="signmode" checked={w.mode === 'wallet'} onChange={() => setSignMode('wallet')} data-testid="mode-wallet" />지갑으로 서명</label>
        </div>
        <p className="small sub" style={{ marginTop: 8 }}>
          지금 역할: <b>{role?.label ?? roleId}</b>. 지갑 모드에서도 역할은 위의 「역할」로 고릅니다. 프로그램이 다른 키의 서명을 요구하는 곳(매입 금융회사가 누르는 선지급의 업체 서명,
          선장 키 등록 등)은 서버의 시연 키 그대로입니다.
        </p>
      </Panel>

      <Panel title="지갑" meta="Wallet Standard로 이 브라우저에 보이는 솔라나 지갑">
        {w.wallets.length === 0 ? <p className="sub">보이는 지갑이 없습니다.</p> : (
          <ul className="wallet-list">
            {w.wallets.map((x) => {
              const k = kindOf(x)!;
              const active = w.wallet?.name === x.name && Boolean(w.account);
              return (
                <li key={x.name} data-active={active} data-wallet-kind={k}>
                  <img src={x.icon} alt="" />
                  <div className="grow">
                    <b>{x.name}</b> <span className={`tag ${k === 'wallet' ? 'design' : 'demo'}`}>{KIND_TAG[k]}</span>
                    <div className="small sub">{KIND_LABEL[k]}</div>
                    {active && <div className="small mono addr" data-testid="wallet-address">{w.account!.address}</div>}
                  </div>
                  {active
                    ? <button type="button" className="btn small secondary" onClick={disconnect}>연결 끊기</button>
                    : <button type="button" className="btn small" data-testid={`connect-${k}`} disabled={busy !== null} onClick={() => doConnect(x.name)}>{busy === x.name && <Spinner />}잇기</button>}
                </li>
              );
            })}
          </ul>
        )}
        {w.account && (
          <p className="small" style={{ marginTop: 10 }} data-testid="wallet-member">
            회원: {me ? (me.onChain && me.active ? <span className="chip ok">등록됨, {me.label}</span> : <span className="chip warn">체인에 없음</span>) : <span className="chip plain">이 앱으로 등록한 기록 없음</span>}
            {!me && ' 관리자(매입 금융회사)가 아래에서 이 공개 키를 회원으로 등록해야 업체, 투자자로 거래할 수 있습니다. 등록 전 거래는 프로그램이 거절합니다.'}
          </p>
        )}
        {w.last && <p className={`small ${w.last.ok ? '' : 'sub'}`} style={{ marginTop: 6 }} data-testid="wallet-last">마지막 지갑 서명: {w.last.text}</p>}
        <ErrorBox error={err} title="지갑" />
      </Panel>

      <Panel title={<>대역 키 <Tag kind="demo">대역</Tag></>} meta="실제 지갑이 아닙니다">
        <p className="small">
          이 브라우저가 만든 Ed25519 키입니다(IndexedDB). 위 목록의 「{w.wallets.find((x) => kindOf(x) === 'standin')?.name ?? '대역 키'}」로 이으면 처음 한 번 만듭니다.
          비밀 키는 서버로 보내지 않습니다. 브라우저 자료를 지우면 사라집니다. 실제 자금을 넣지 마세요.
        </p>
        <div className="row" style={{ marginTop: 8 }}>
          <button type="button" className="btn small secondary" onClick={download} disabled={w.kind !== 'standin'}>대역 키 내보내기(JSON)</button>
          <button type="button" className="btn small secondary" onClick={() => { void deleteStandIn(); if (w.kind === 'standin') disconnect(); }}>대역 키 지우기</button>
        </div>
      </Panel>

      <Panel title="회원 등록(관리자)" meta="register_member를 관리자 시연 키로 보냅니다">
        {!isAdmin && <p className="small sub">역할을 「매입 금융회사」로 바꾸면 등록할 수 있습니다. 지금 역할로 보내면 거절됩니다.</p>}
        <div className="grid-2" style={{ gap: 10 }}>
          <label className="field"><span>지갑 공개 키</span><input id="reg-wallet" value={regKey} onChange={(e) => setRegKey(e.target.value)} placeholder="base58 공개 키" className="mono" /></label>
          <label className="field"><span>역할</span>
            <select id="reg-role" value={regRole} onChange={(e) => setRegRole(e.target.value)}>
              {MEMBER_ROLES.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
            </select>
          </label>
        </div>
        <div className="row" style={{ marginTop: 10 }}>
          <button type="button" className="btn small" data-testid="register-wallet" disabled={busy !== null || !regKey.trim()} onClick={register}>{busy === 'register' && <Spinner />}회원으로 등록</button>
          <span className="small sub">투자자 승인(지분 계좌 동결 풀기)은 아직 이 화면에 없습니다. 업체 자리만 시험했습니다.</span>
        </div>
        {info && info.members.length > 0 && (
          <ul className="list small" style={{ marginTop: 10 }}>
            {info.members.map((m) => (
              <li key={m.pubkey} className="row between" style={{ padding: '6px 0' }}>
                <span>{m.label}</span>
                <span><code title={m.pubkey}>{short(m.pubkey, 6, 4)}</code> {m.onChain && m.active ? <span className="chip ok">체인 회원</span> : <span className="chip warn">체인에 없음</span>}</span>
              </li>
            ))}
          </ul>
        )}
      </Panel>

      {info && (
        <Panel title="연결" meta="서버 설정(HJ_RPC)">
          <dl className="kv">
            <dt>클러스터</dt><dd>{info.cluster === 'solana:localnet' ? '로컬 검증기' : info.cluster} <span className="small sub">{info.rpc}</span></dd>
            <dt>수수료 내는 서버 키</dt><dd className="mono">{short(info.feePayer, 6, 6)} <span className="small sub">{info.airdrop ? '(로컬 검증기 airdrop으로 채움)' : '(서버가 채우지 않음. 운영자가 직접 채워야 함)'}</span></dd>
            <dt>프로그램</dt><dd className="mono">{short(info.programId, 6, 6)}</dd>
          </dl>
          <p className="small sub" style={{ marginTop: 6 }}>서버를 <code>HJ_RPC</code>로 다른 검증기(예: 개발망)에 붙이면 이 화면도 그 클러스터를 씁니다. 이 앱은 개발망으로 거래를 보내 본 적이 없습니다.</p>
        </Panel>
      )}
      </BriefWrap>
    </div>
  );
}
