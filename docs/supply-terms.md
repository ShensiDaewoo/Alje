# 공급 약관 조항 초안

법률 검토 메모에서 나온 결론을 계약 문구로 옮긴 초안이다. **변호사 검토 전이며, 그대로 쓰는 문서가 아니다.** 공급업체가 견적서·주문확인서·인수증에 넣는 조항으로, 각 조항이 어느 조문에 근거하는지를 함께 적었다. 외국 선주와 주고받는 문서이므로 영문을 정본으로 둔다.

| # | 목적 | 조항 초안(영문 정본) | 근거 |
|---|---|---|---|
| 1 | 채무자를 선박 소유자로 맞춘다 | "This order is placed by the Master for and on behalf of the Owners of MV [name], IMO [number]. The supplies/services are furnished to the Vessel on the credit of the Vessel and her Owners." | 가압류는 채무자가 소유자여야 한다. 라이베리아 §114·마셜제도 §319는 "소유자 또는 권한 있는 자의 주문"을 우선특권의 요건으로 둔다 |
| 2 | 선장의 권한을 확인받는다 | "The Master confirms that he/she is authorized to procure necessaries for the Vessel and that no charter party or other agreement prohibits the creation of liens on the Vessel in respect of this order." | 마셜제도 §319(3): 공급자가 권한 없음을 알았거나 알 수 있었으면 우선특권이 생기지 않는다 |
| 3 | 전자서명 방식을 약정한다 | "The parties agree that delivery shall be acknowledged by the Master's electronic signature made through the Hangjeok application, and that such signature shall have the same effect as a handwritten signature and ship's stamp." | 전자서명법 제3조 제2항: 약정에 따라 전자서명을 선택하면 서명의 효력을 가진다 |
| 4 | 채권양도에 미리 승낙받는다 | "The Owners consent in advance to the assignment or transfer in trust of the Supplier's receivable under this order to a financial institution or securitization vehicle, and agree to pay to the account notified in writing by the Supplier or the assignee." | 민법 제450조 제1항, 자산유동화법 제7조 제1항: 채무자에게 대항하려면 통지 또는 승낙이 필요하다 |
| 5 | 결제 이력 기록에 동의받는다 | "The Owners acknowledge that the facts of this transaction — the Vessel's IMO number, due date, and whether payment was made on time — may be recorded in a shared ledger accessible to participating suppliers and financiers. A disputed invoice will be marked as disputed and will not be shown as overdue until the dispute is resolved." | 신용정보법 제2조 제7호: 회원이 자기 영업에서 얻은 거래 사실을 제공하는 구조. 이의 절차는 프로그램의 `open_dispute` |
| 6 | 만기를 분명히 한다 | "Payment is due [30/60/90] days from the date of delivery acknowledged under clause 3." | 연체 판정의 기준일. 프로그램은 만기와 유예가 지나야 연체로 표시한다 |
| 7 | 준거법과 관할 | "This order is governed by Korean law. Nothing in this clause limits any maritime lien or right in rem available to the Supplier under the law of the Vessel's flag or of the place of arrest." | 국제사법 제94조: 선박우선특권은 선적국법에 따른다. 준거법 조항으로 선적국법상의 권리를 포기한 것처럼 읽히지 않게 한다 |

## 인수증에 반드시 남길 것

1. 선명과 IMO 번호
2. 납품 일시와 장소(부두)
3. 세관 적재허가번호
4. 금액과 통화, 만기
5. 선장(또는 권한을 위임받은 항해사)의 성명과 서명

## 등록할 때 등급을 낮추는 경우

| 경우 | 이유 |
|---|---|
| 발주자가 용선자 또는 그 대리인이고 선장 확인이 없다 | 소유자를 구속하는 주문인지 불분명하다 |
| 조항 2의 확인을 받지 못했다 | 용선계약의 우선특권 금지 조항이 있을 수 있다 |
| 선적국이 공급 채권에 우선특권을 주지 않거나 확인되지 않았다 | 재입항 때 쓸 수 있는 수단이 가압류뿐이다 |
| 선장 서명이 없고 직인된 인수증만 있다 | 증빙이 한 겹 얇다 |

## 남는 문제

- 외국 선주의 사전 승낙(조항 4)과 기록 동의(조항 5)가 그 선주의 본국법에서도 유효한지는 확인하지 못했다.
- 대리점을 통해 주문이 들어오는 경우, 대리점이 누구를 대리하는지에 따라 조항 1의 효력이 달라진다.
- 조항 7이 한국 법원에서 의도대로 읽히는지는 판례 확인이 필요하다.
