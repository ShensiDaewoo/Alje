// 왜 부산항에 필요한가: 문제 한 줄과 그래서 이 앱이 하는 일 한 줄. 숫자 자랑이 아니라 필요를 적는다.
// 근거: 부산항 외항선 체류 중앙값 20시간(해양수산부 PORT-MIS 공개 조회, 2025-12~2026-11, data/portmis/calls.csv),
// 채무자는 발주자(docs/plan.md 3절), 부산항만공사 공고 제2026-142호 3항 아목(docs/plan.md 4.1절).
// 경남은행 회신(2026-12): "외국 선주(또는 선박관리회사)를 채무자로 하는 단기 외화 매출채권 팩토링을 취급한 사례가 없습니다". 은행명 인용은 허락받았다.
// 한 은행이 자기 사례를 말한 것이므로 "은행들이 안 해 준다"로 넓혀 쓰지 않는다. 돈을 미리 준다는 약속도 적지 않는다.
const WHY: { problem: string; answer: string; basis: string }[] = [
  {
    problem: '배는 하루 안팎 머물고 떠납니다',
    answer: '납품한 증빙을 세관 적재허가서 한 장으로 바로 남깁니다.',
    basis: '부산항 외항선이 머문 시간의 중앙값 20시간 (해양수산부 공개 입항 기록)',
  },
  {
    problem: '대금은 배가 떠난 뒤에 받습니다',
    answer: '돈 낼 회사별로 받을 돈과 수금을 끝까지 추적합니다.',
    basis: '돈 낼 곳은 배가 아니라 발주한 회사라서, 같은 배라도 회사별로 따로 남깁니다',
  },
  {
    problem: '경남은행은 이런 채권을 취급한 사례가 없다고 답했습니다',
    answer: '금융회사가 심사할 수 있게 증빙과 회사별 결제 이력부터 쌓습니다.',
    basis: '외국 선주·선박관리회사가 채무자인 단기 외화 매출채권 팩토링 (2026년 12월 회신, 은행 한 곳의 답)',
  },
  {
    problem: '부산항만공사는 실적을 적재허가서로만 인정합니다',
    answer: '올린 허가서로 실적표(양식 7)를 바로 만듭니다.',
    basis: '영도 국제선용품유통센터 입찰 기준 (공고 제2026-142호)',
  },
];

/** 공개조회 화면의 카드 */
export function WhyBusan() {
  return (
    <section className="card why" aria-labelledby="why-h" data-testid="why-busan">
      <b id="why-h" className="why-h">왜 부산항에 필요한가</b>
      <ol className="why-rows">
        {WHY.map((w) => (
          <li key={w.problem}>
            <b>{w.problem}</b>
            <span className="why-a">{w.answer}</span>
            <span className="muted why-b">{w.basis}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}

/** 웹 왼쪽 메뉴 아래의 짧은 판 */
export function WhyBusanSide() {
  return (
    <div className="why-side">
      <b>왜 부산항에 필요한가</b>
      <p>배는 하루 안팎 머물고 떠나고, 납품 대금은 그 뒤에 받습니다.</p>
      <p>경남은행은 이런 채권을 취급한 사례가 없다고 답했습니다.</p>
      <p>알제는 세관 적재허가서 한 장에서 증빙과 수금 기록을 쌓습니다.</p>
    </div>
  );
}
