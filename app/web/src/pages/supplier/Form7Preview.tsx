// 등록 결과 아래 양식 7 한 행 미리보기(B-018). 서버의 tools/form7.py 결과에서 이 허가서의 행을 찾아 보인다.
import { useEffect, useState } from 'react';
import { Link } from 'wouter';
import { useGate1, type Form7Row } from '../../api/gate1';
import { ApiFailure } from '../../api/types';
import { Tag } from '../../components/ui';
import { useSession } from '../../lib/session';
import './supplier.css';

export const FORM7_TITLE = '선용품 선적 실적 확인서(양식 7, 부산항만공사 공고 제2026-142호) 초안';

export function Form7Preview({ permitNo }: { permitNo: string }) {
  const { role, version } = useSession();
  const g = useGate1();
  const [state, setState] = useState<{ row: Form7Row | null; n: number; total: number; error?: string } | null>(null);
  useEffect(() => {
    if (!role?.pubkey) return;
    let alive = true;
    g.form7Rows(role.pubkey).then(
      ({ rows }) => {
        const i = rows.findIndex((r) => r.no.trim().toUpperCase() === permitNo.trim().toUpperCase());
        if (alive) setState({ row: i >= 0 ? rows[i] : null, n: i + 1, total: rows.length });
      },
      (e) => { if (alive) setState({ row: null, n: 0, total: 0, error: e instanceof ApiFailure ? e.error.message : String(e) }); },
    );
    return () => { alive = false; };
  }, [g, role?.pubkey, permitNo, version]);

  return (
    <div className="panel f7-row" data-testid="form7-preview">
      <div className="ph"><h3>양식 7 한 행 미리보기</h3><span className="small sub">{FORM7_TITLE}</span></div>
      <div className="pb">
        {!state && <p className="small sub">행을 만드는 중…</p>}
        {state?.error && <p className="small" style={{ color: 'var(--bad)' }}>{state.error}</p>}
        {state && !state.error && !state.row && <p className="small sub">이 허가서는 행에 들지 않았습니다(기준일 앞 1년 밖이거나 원본 위치가 없음). <Link href="/s/report">실적 확인서 초안</Link>에서 빠진 줄을 봅니다.</p>}
        {state?.row && (
          <div className="tbl-wrap">
            <table className="tbl">
              <thead><tr><th>순번</th><th>적재 허가 일자</th><th>적재허가서 신청번호</th><th className="r">금액(KRW)</th><th className="r">금액(USD)</th><th>원본 위치</th></tr></thead>
              <tbody>
                <tr data-testid="form7-preview-row">
                  <td>{state.n} / {state.total}</td><td>{state.row.date}</td><td className="mono">{state.row.no}</td>
                  <td className="r num">{state.row.krw.toLocaleString('en-US')}</td><td className="r num">{state.row.usd.toFixed(2)}</td>
                  <td className="small">{state.row.src}{state.row.page ? ` ${state.row.page}쪽` : ''}</td>
                </tr>
              </tbody>
            </table>
          </div>
        )}
        <p className="tiny sub" style={{ marginTop: 8 }}>
          업체가 스스로 만드는 정리본입니다. 부산항만공사의 확인, 인증이 아니고, 원본 적재허가서를 붙여 냅니다. 원화는 시연 환율(1 USD = 1,400 KRW) <Tag kind="demo" />. 전체 표는 <Link href="/s/report">실적 확인서 초안</Link>에서 내려받습니다.
        </p>
      </div>
    </div>
  );
}
