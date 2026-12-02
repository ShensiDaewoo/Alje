# 보안 검토 기록

## 누가 어떻게 했나

외부 감사 법인의 감사가 아니다. 2026-12-02에 **기획 내용을 전달받지 않은 별도의 AI 검토자**에게 프로그램 코드와 시험, 흐름 스크립트, 문서만 주고 "무엇이 틀렸는지 스스로 찾으라"고 했다. 검토자는 원본을 건드리지 않고 복사본에서 열 가지 공격을 실제로 돌려 수치를 냈다. 검토 대상은 커밋 `b79c678`이다.

## 발견과 처리

| ID | 심각도 | 발견 | 처리 | 막는 시험 |
|---|---|---|---|---|
| F-01 | 치명 | 아무나 1단위만 갚아도 채권이 "상환 완료"로 닫히고 손실이 풀로 넘어간다. 한도 3%에서 한 공급업체가 16번 반복해 풀 100,000 중 37,938을 가져갔다 | 상환은 쌓이고, 액면을 채워야 닫힌다. 깎아서 끝내는 것은 관리자만(`settle_short`), 상각은 기한 뒤에만. 남은 액면까지만 받는다 | `hardening.rs`: a_token_payment_cannot_close_a_note, settle_short_needs_money_on_the_table |
| F-02 | 치명 | 공급업체 혼자 채권을 지어낸다(해시만 붙이면 서류 증빙) | 서류 증빙은 검증자 정족수 대조(`verify_document`). 서류를 바꾸면 서명 무효. 공급업체당·채무자 그룹당 한도 | a_supplier_alone_cannot_create_evidence, one_supplier_cannot_take_the_whole_pool, one_owner_cannot_be_split_across_vessels |
| F-03 | 높음 | 자기 신고로 배의 점수를 올리고, 가짜 채권의 연체로 남의 배 점수를 깎는다 | 자기 신고는 따로 적고 점수에 넣지 않는다. 증빙 없는 채권은 연체로 남길 수 없다 | self_reported_payments_are_shown_but_do_not_move_the_score, an_unverified_claim_cannot_hurt_a_vessel |
| F-04 | 높음 | 연체를 먼저 안 투자자가 제값에 빠져나가고 남은 사람이 손실을 진다 | 연체 원금을 인출용 순자산에서 뺀다. 후순위도 연체 원금만큼 묶인다 | leaving_after_an_overdue_does_not_dump_the_loss_on_others, junior_takes_losses_before_senior_and_cannot_run_first |
| F-05 | 높음 | 검증자 한 곳이 확정된 출항을 되돌리고, 가짜 선장 키를 넣고, 심사를 지우고, 분쟁으로 채권을 묶는다 | 출항·심사는 확정 뒤 한 곳이 못 바꾼다. 선장 키와 분쟁 제기도 정족수 | one_attestor_cannot_undo_what_two_confirmed, one_attestor_cannot_plant_a_master_key, one_attestor_cannot_freeze_a_note_with_a_dispute |
| F-06 | 중간 | 첫 예치자가 금고에 돈을 던져 넣어 다음 예치자의 지분을 깎는다 | 순자산을 장부로 계산 | money_thrown_into_the_vault_does_not_move_the_share_price |
| F-07 | 중간 | 설정 선점, 운영 수단 없음, 관리자 단독 판정 | 멈춤, 검증자 교체, 관리자 두 단계 교체. 설정 선점은 **남음**(배포와 초기화를 한 번에) | pause_blocks_new_risk_but_never_traps_money, admin_handover_takes_two_steps_and_attestors_can_be_rotated |
| F-08 | 중간 | 같은 정박을 시각만 바꿔 여러 번 센다. 한도가 동시 잔액만 본다 | 기항 사이 최소 간격, 최근 1년 안의 기항만. 그룹 한도 | only_recent_calls_count_and_calls_cannot_be_split |
| F-09 | 중간 | 승인된 지분 계좌의 소유자를 바꿔 승인 목록을 우회한다 | 소유자 고정 확장이 있는 계좌만 승인 | share_accounts_must_have_a_fixed_owner |
| F-10 | 낮음 | 수수료 금고·준비금을 꺼내는 길이 없다. 후순위에 청구권이 없다 | 후순위 장부(`junior_deposit`/`junior_withdraw`). 수수료 인출은 **남음** | junior_earns_the_reserve_accruals |

## 남은 위험

| 위험 | 왜 남겼나 | 운영 전제 |
|---|---|---|
| 설정 계정 선점 | 고치려면 배포 권한 계정을 읽어야 하고 로컬 시험 환경과 맞지 않는다 | 배포 거래와 초기화 거래를 같은 사람이 곧바로 보낸다 |
| 관리자 키 하나가 검증자 두 자리를 바꿀 수 있다 | 교체에 유예가 없다 | 관리자 키는 매입 금융회사가 쥐고 운영자는 쥐지 않는다. 여러 서명 계정과 교체 유예는 설계 |
| 검증자 두 곳이 짜면 증빙이 뚫린다 | 정족수의 본질적 한계 | 매입 단계의 서류 대조 정족수는 매입 금융회사 안의 두 사람 확인 기록이고 독립 확인이 아니다. 입항·출항 확정에는 공개 입항 기록 대조 자리가 반드시 들어간다(구현: `port_attestor_mask`). 선석 스케줄·공개 위치 신호 대조는 설계 |
| "소유자 명의 발주"는 공급업체가 적는 값 | 대조 항목에 아직 없다 | 검증자 대조 때 함께 확인 |
| 금액·만기가 보인다 | 프로그램이 한도·워터폴에 정확한 금액을 써야 한다 | 실제 운영은 허가 사업자를 거친다 |
| 선박 지문은 회원에게 익명이 아니다 | 설계상 회원은 배를 알아야 한다 | 키 교체, 열람 기록 |
| 감액 합의가 점수에서 40점 깎인다 | 합의된 감액과 일방 감액을 프로그램이 구분하지 못한다 | 현장 관행 확인 뒤 조정 |
| 수수료 금고 인출, 설정 변경, 상각 뒤 회수 명령이 없다 | 운영 단계의 기능 | |

## 다시 검토할 때

검토자에게 줄 것은 코드와 시험뿐이다. 기획서를 주지 않는다. 그래야 "기획서가 말하는 대로 됐는가"가 아니라 "무엇이 깨지는가"를 본다.
