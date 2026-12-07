# 공급 약관 조항 초안

> **2회차(2026-12-02) 설계의 초안이다.** 조항 1·3·4·5와 "등록할 때 등급을 낮추는 경우" 표는 지금 기획과 다르다. 지금은 송장을 돈 낼 회사 앞으로 내고, 양도는 매입 묶음마다 확정일자 있는 통지로 갖추며 구매자의 가입·서명을 받지 않는다. 다른 업체가 결제 결과를 조회하는 일은 허가 뒤다. 선지급 삭감은 수신인이 "선장 및 선주"가 아니면 −5%p, 우선특권 인정 선적국이 아니면 −5%p다.

법률 검토 메모에서 나온 결론을 계약 문구로 옮긴 초안이다. **변호사 검토 전이며, 그대로 쓰는 문서가 아니다.** 공급업체가 견적서·주문확인서·인수증에 넣는 조항으로, 각 조항이 어느 조문에 근거하는지를 함께 적었다. 외국 선주와 주고받는 문서이므로 영문을 정본으로 둔다.

먼저 짚어 둔다. **선장의 확인은 물건이 인도됐다는 것과, 선장이 그 자리에서 받을 권한이 있었다는 것의 증거다.** 계약 그 자체가 아니고, 그것만으로 선박우선특권이 생기지도 않는다(대법원 91다32206). 그래서 발주 주체, 양도 승낙, 준거법을 따로 조항으로 받는다.

| # | 목적 | 조항 초안(영문 정본) | 근거 |
|---|---|---|---|
| 1 | 채무자를 선박 소유자로 맞춘다 | "This order is placed by the Master for and on behalf of the Owners of MV [name], IMO [number]. The supplies/services are furnished to the Vessel on the credit of the Vessel and her Owners." | 가압류는 채무자가 소유자여야 한다[2차]. 라이베리아 §114·마셜제도 §319는 "소유자 또는 권한 있는 자의 주문"을 우선특권의 요건으로 둔다. 실제 발주가 본사·관리회사에서 왔으면 그 회사 명의도 함께 적는다 |
| 2 | 선장의 권한을 확인받는다 | "The Master confirms that he/she is authorized to procure necessaries for the Vessel and that no charter party or other agreement prohibits the creation of liens on the Vessel in respect of this order." | 마셜제도 §319(3): 공급자가 권한 없음을 알았거나 알 수 있었으면 우선특권이 생기지 않는다 |
| 3 | 전자서명 방식을 약정한다 | "The parties agree that delivery shall be acknowledged by the Master's electronic signature made through the Hangjeok application, and that such signature shall have the same effect as a handwritten signature and ship's stamp as evidence of delivery and of the Master's authority to receive the supplies/services." | 전자서명법 제3조 제2항: 약정에 따라 전자서명을 선택하면 서명의 효력을 가진다. 효력이 미치는 것은 인도와 권한의 확인이다 |
| 4 | 채권양도에 승낙받는다 | "The Owners consent to the assignment or transfer in trust of the Supplier's receivable under this order to any financial institution or securitization vehicle. This consent is given without reservation of any defence the Owners may have against the Supplier. The Owners waive any right of set-off against the Supplier or any assignee in respect of this receivable, and agree to pay to the account notified in writing by the Supplier or the assignee." | 민법 제450조 제1항: 채무자에게 대항하려면 통지 또는 승낙. 민법 제451조 제1항(조문 파일 미보관): 이의를 보류하지 않은 승낙이면 양도인에게 대항할 수 있던 사유로 양수인에게 대항하지 못한다. 승낙에 조건을 붙이면 조건이 이루어질 때 효력을 잃으므로(대법원 2011다8614) 조건 없이 쓴다 |
| 5 | 결제 이력 기록에 동의받는다 | "The Owners acknowledge that the facts of this transaction — the Vessel's IMO number, due date, and whether payment was made on time — may be recorded in a shared ledger accessible to participating suppliers and financiers. A disputed invoice will be marked as disputed and will not be shown as overdue until the dispute is resolved." | 신용정보법 제2조 제7호: 회원이 자기 영업에서 얻은 거래 사실을 제공하는 구조. 이의 절차는 프로그램의 `open_dispute`(검증자 정족수) |
| 6 | 만기를 분명히 한다 | "Payment is due [30/60/90] days from the date of delivery acknowledged under clause 3." | 연체 판정의 기준일. 프로그램은 만기와 유예가 지나야 연체로 표시한다 |
| 7 | 준거법과 관할 | "This order and the receivable arising under it are governed by Korean law. The courts of Busan, Korea shall have jurisdiction. Nothing in this clause limits any maritime lien or right in rem available to the Supplier under the law of the Vessel's flag or of the place of arrest." | 채권양도의 채무자에 대한 효력은 그 채권의 준거법을 따른다[2차: 국제사법 제54조]. 선박우선특권은 선적국법에 따른다(국제사법 제94조). 준거법 조항으로 선적국법상의 권리를 포기한 것처럼 읽히지 않게 한다 |

## 승낙만으로 끝나지 않는 것

- 조항 4의 승낙은 미리 받는 승낙이다. 이런 승낙이 있어도 제3자에 대한 대항력은 실제로 양도한 날부터 생긴다(대법원 2009다90740). 그래서 여전사에 넘길 때 건마다 또는 묶음으로 양도 통지를 하고 확정일자를 받는다.
- 공급업체에서 여전사로 가는 첫 양도는 자산유동화법 제7조의 등록 특례 대상이 아니다. 등록 특례는 유동화계획에 따른 그다음 양도에만 쓴다.
- 체인에는 확정일자를 받은 통지 문서의 해시만 적는다. 체인 기록 자체는 대항요건이 아니다.

## 인수증에 반드시 남길 것

1. 선명과 IMO 번호
2. 납품 일시와 장소(부두)
3. 세관 적재허가번호
4. 금액과 통화, 만기
5. 선장(또는 권한을 위임받은 항해사)의 성명과 서명
6. 발주한 회사(선주, 관리회사, 대리점)와 발주서 번호

## 외국 발주자가 조항을 거절하면

외국 선주나 관리회사는 조항 4(이의 보류 없는 승낙, 상계 포기)나 조항 7(한국법 준거)을 받아들이지 않을 수 있다. 그런 인보이스는 기록과 조회에는 올리되, **선지급하지 않거나 낮은 비율로만 선지급한다.** 지금 프로그램에는 이 구분을 적는 칸이 없다. 검증자가 서류를 대조할 때 확인하는 항목으로 넣어야 한다.

## 등록할 때 등급을 낮추는 경우

| 경우 | 이유 |
|---|---|
| 발주자가 용선자 또는 그 대리인이고 선장 확인이 없다 | 소유자를 구속하는 주문인지 불분명하다 |
| 조항 2의 확인을 받지 못했다 | 용선계약의 우선특권 금지 조항이 있을 수 있다 |
| 조항 4·7을 받지 못했다 | 양도의 채무자 대항과 준거법이 불확실하다. 선지급하지 않거나 낮은 비율로 |
| 선적국이 우선특권 인정 선적국(라이베리아, 마셜제도, 파나마, 벨리즈)이 아니거나 확인되지 않았다 | 다시 들어왔을 때 쓸 수 있는 수단이 가압류뿐이다 |
| 선장 서명이 없고 직인된 인수증만 있다 | 검증자 대조가 필요하고 선지급 비율이 10%p 낮다 |

## 남는 문제

- 외국 선주의 승낙(조항 4)과 기록 동의(조항 5)가 그 선주의 본국법에서도 유효한지는 확인하지 못했다.
- 대리점을 통해 주문이 들어오는 경우, 대리점이 누구를 대리하는지에 따라 조항 1의 효력이 달라진다.
- 조항 7이 한국 법원에서 의도대로 읽히는지는 판례 확인이 필요하다.
- 상계 포기와 이의 보류 없는 승낙을 외국 발주자가 실제로 받아들일지는 모른다. 업체에 물어보지 못했다.
