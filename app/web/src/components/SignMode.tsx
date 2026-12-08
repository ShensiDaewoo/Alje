// 위 띠의 서명 방식 표시와 바꾸기. 기본은 시연 키(서버 서명)이고, 지갑 모드면 어떤 지갑(모의·대역·그 밖)인지 늘 보인다.
import { Link } from 'wouter';
import { KIND_LABEL, KIND_TAG, setSignMode, useWalletState } from '../lib/walletBridge';
import { short } from '../lib/format';
import '../styles/wallet.css';

export function SignNotice({ mock }: { mock: boolean }) {
  const w = useWalletState();
  const wallet = !mock && w.mode === 'wallet';
  return (
    <>
      {wallet ? (
        <b data-testid="sign-mode" data-mode="wallet">
          지갑으로 서명: {w.account ? <>{KIND_LABEL[w.kind ?? 'wallet']} <span className="mono">{short(w.account.address, 4, 4)}</span></> : '연결한 지갑 없음'}
        </b>
      ) : (
        <b data-testid="sign-mode" data-mode="demo">시연: 서버가 역할별 시험 키로 서명합니다</b>
      )}
      <span className="more">
        {wallet
          ? '고른 역할의 서명 자리는 이 지갑이, 수수료는 서버 키가 맡습니다. 다른 자리(선지급의 업체 키 등)는 서버 시연 키 그대로입니다. 자료는 모두 합성이고, 검증기는 로컬입니다.'
          : '자료는 모두 합성입니다. 지갑 서명 모드는 모의 지갑과 대역 키로만 시험했습니다.'}
      </span>
      {!mock && (
        <span className="signmode" role="group" aria-label="서명 방식">
          <button type="button" aria-pressed={!wallet} onClick={() => setSignMode('demo')}>시연 키(서버 서명)</button>
          <button type="button" aria-pressed={wallet} data-testid="sign-mode-wallet" onClick={() => setSignMode('wallet')}>지갑으로 서명{wallet && w.kind ? `, ${KIND_TAG[w.kind]}` : ''}</button>
          <Link href="/wallet" className="signmode-link">지갑</Link>
        </span>
      )}
    </>
  );
}

/** 지갑 서명을 기다리는 동안 오른쪽 아래에 무엇을 서명하는지 보인다 */
export function SignPending() {
  const w = useWalletState();
  if (!w.pending) return null;
  const p = w.pending;
  return (
    <div className="sign-pending" role="status" data-testid="sign-pending">
      <b>지갑 서명을 기다립니다</b>
      <span>명령: {p.instructions.map((i) => i.name).join(' + ')}</span>
      <span>수수료: 서버 키 <span className="mono">{short(p.feePayer, 4, 4)}</span>{p.topUpLamports > 0 ? `, 임대료 보충 ${p.topUpLamports / 1e9} SOL(서버 키가 냄)` : ''}</span>
      <span>{p.cluster === 'solana:localnet' ? '로컬 검증기' : p.cluster}</span>
    </div>
  );
}
