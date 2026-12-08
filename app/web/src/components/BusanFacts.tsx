// 부산항 실제 기록 세 줄. 해양수산부 PORT-MIS 공개 조회(부산항, 2025-12-01~2026-11-30)를 data/portmis/calls.csv로 받아 센 값이다.
// 입항 22,203건, 체류 중앙값 20.1시간, "최근 365일 안에 부산 입항 2회 이상"을 채우는 입항 87.6%(docs/plan.md 2절·4.2절).
// 앱 속 거래와 금액은 합성이고, 이 세 숫자만 실제 공개 기록이다.
export const BUSAN_FACTS = {
  period: '2025년 12월~2026년 11월',
  source: '해양수산부 PORT-MIS 공개 조회',
  calls: 22203,
  dwellHours: 20,
  recurPct: 87.6,
};

export function BusanFacts() {
  const f = BUSAN_FACTS;
  return (
    <section className="card busan" aria-labelledby="busan-h" data-testid="busan-facts">
      <div className="busan-head">
        <b id="busan-h">부산항 실제 기록</b>
        <span className="muted">{f.source} · {f.period}</span>
      </div>
      <dl className="busan-row">
        <div><dt>외항선 입항</dt><dd className="num">{f.calls.toLocaleString('ko-KR')}<small>건</small></dd></div>
        <div><dt>머무는 시간 중앙값</dt><dd className="num">{f.dwellHours}<small>시간</small></dd></div>
        <div><dt>1년 안에 또 온 입항</dt><dd className="num">{f.recurPct}<small>%</small></dd></div>
      </dl>
      <p className="muted busan-note">배는 하루도 안 머물고 떠나고, 대금은 그 뒤에 들어옵니다. 이 세 숫자만 실제 기록이고, 이 화면의 거래와 금액은 합성입니다.</p>
    </section>
  );
}
