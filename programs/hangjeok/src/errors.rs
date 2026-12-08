use anchor_lang::prelude::*;

#[error_code]
pub enum HjError {
    #[msg("IMO 번호가 올바르지 않습니다")]
    BadImo,
    #[msg("권한이 없습니다")]
    Unauthorized,
    #[msg("등록된 검증자가 아닙니다")]
    NotAttestor,
    #[msg("활성 회원이 아닙니다")]
    MemberInactive,
    #[msg("이 역할로는 할 수 없는 작업입니다")]
    WrongRole,
    #[msg("설정값이 올바르지 않습니다")]
    BadParams,
    #[msg("제재 명단에 오른 선박입니다")]
    VesselSanctioned,
    #[msg("제재 심사가 없거나 유효 기간이 지났습니다")]
    ScreeningStale,
    #[msg("기항 사실이 아직 충분히 증명되지 않았습니다")]
    PortCallUnattested,
    #[msg("납품 시각이 그 배의 정박 시간 밖입니다")]
    OutsidePortCall,
    #[msg("등록 가능 기간이 지났거나 납품 시각이 미래입니다")]
    BadDeliveryTime,
    #[msg("만기가 허용 범위 밖입니다")]
    BadTenor,
    #[msg("금액이 0입니다")]
    ZeroAmount,
    #[msg("이 상태에서는 할 수 없는 작업입니다")]
    BadStatus,
    #[msg("선장 서명 키가 등록되지 않았거나 일치하지 않습니다")]
    BadMasterKey,
    #[msg("배가 이미 떠났습니다. 선장 서명은 정박 중에만 받을 수 있습니다")]
    VesselDeparted,
    #[msg("증빙이 없어 선지급할 수 없습니다")]
    NoEvidence,
    #[msg("이 선박은 결제 이력 때문에 선지급 대상이 아닙니다")]
    VesselNotEligible,
    #[msg("한 선박에 대한 한도를 넘습니다")]
    VesselCapExceeded,
    #[msg("풀에 자금이 부족합니다")]
    InsufficientLiquidity,
    #[msg("아직 만기가 지나지 않았습니다")]
    NotYetDue,
    #[msg("계정이 맞지 않습니다")]
    AccountMismatch,
    #[msg("계산이 범위를 넘었습니다")]
    MathOverflow,
    #[msg("출항 시각이 입항 시각보다 앞섭니다")]
    BadDeparture,
    #[msg("이 배는 부산 기항이 충분히 확정되지 않았습니다(다시 오는 배만 선지급합니다)")]
    VesselNotRecurring,
    #[msg("선적국 등급 값이 올바르지 않습니다")]
    BadFlagTier,
    #[msg("열린 채권이 남아 있어 유보금을 돌려받을 수 없습니다")]
    ReserveLocked,
    #[msg("돌려받을 유보금이 없습니다")]
    NothingToRelease,
    #[msg("운영이 멈춘 상태입니다")]
    Paused,
    #[msg("액면보다 많이 갚을 수 없습니다")]
    Overpayment,
    #[msg("한 공급업체에 대한 한도를 넘습니다")]
    SupplierCapExceeded,
    #[msg("이미 확정된 기항보다 앞서거나 너무 가까운 입항 시각입니다")]
    BadArrivalOrder,
    #[msg("인수증이 붙지 않은 채권은 대조할 수 없습니다")]
    DocNotAttached,
    #[msg("들어온 돈이 없는 채권은 감액 합의로 닫을 수 없습니다")]
    NothingPaid,
    #[msg("한 채무자 그룹에 대한 한도를 넘습니다")]
    GroupCapExceeded,
    #[msg("지분 계좌는 소유자를 바꿀 수 없는 계좌여야 합니다")]
    OwnerNotImmutable,
    #[msg("후순위가 빠지면 공동 준비금이 최소 비율 아래로 내려갑니다")]
    JuniorLocked,
    #[msg("이 채무자는 결제 이력 때문에 선지급 대상이 아닙니다")]
    DebtorNotEligible,
    #[msg("허가 건에 붙은 채권의 합이 허가서 금액합계를 넘습니다")]
    PermitOverAllocated,
    #[msg("같은 허가 건의 공급업체·선박·금액합계가 먼저 등록된 것과 다릅니다")]
    PermitMismatch,
    #[msg("채권 지문이 허가 지문과 줄 번호에서 나온 값이 아닙니다")]
    BadFingerprint,
    #[msg("이 공급업체와 이 채무자의 첫 거래입니다. 입금으로 닫힌 거래가 있어야 선지급합니다")]
    FirstDealNotClosed,
    #[msg("이 선지급 뒤 공동 준비금(후순위)이 미상환 원금의 최소 비율에 못 미칩니다")]
    JuniorBelowMinimum,
    #[msg("후순위가 손실로 바닥났습니다. 옛 지분을 먼저 소각해야 새 예치를 받습니다")]
    JuniorWipedOut,
    #[msg("돈 낼 회사(발주 회사)가 서류 대조로 확인되지 않은 송장은 이 설정에서 선지급하지 않습니다")]
    DebtorNotConfirmed,
    #[msg("은행 입금일이 선지급 전이거나 지금보다 뒤입니다")]
    BadPaidOn,
    #[msg("은행 수수료로 볼 부족분은 허용폭 안에서, 액면을 채우는 마지막 입금에만, 업체 몫으로 메울 수 있을 때만 인정합니다(넘으면 감액 종결)")]
    BankChargeExceeded,
    #[msg("입금 반영 기간이 아직 지나지 않았습니다. 그 전에는 매입 금융회사만 선지급한 채권을 연체로 표시합니다")]
    PostingLagNotOver,
    #[msg("선순위가 손실로 바닥났습니다. 옛 지분을 먼저 소각해야 새 예치를 받습니다")]
    SeniorWipedOut,
    #[msg("달러 토큰 민트에 받지 않는 Token-2022 확장(이체 수수료, 이체 훅, 영구 위임, 기본 계좌 상태, 멈춤)이 있습니다")]
    MintExtensionNotAllowed,
    #[msg("마지막 지분은 남은 장부 값(연체 원금 등 회수될 돈)이 있는 동안 다 태울 수 없습니다. 한 단위 이상 남기면 회수된 돈이 그 지분으로 갑니다")]
    LastSharesHoldRecovery,
    #[msg("후순위 지분이 없는데 연체 원금이 공동 준비금보다 많습니다. 새 후순위 돈이 옛 손실을 메우게 되므로 연체가 정리된 뒤 예치합니다")]
    JuniorDeficit,
    // ── 7회차 추가 설정(P1). 번호가 바뀌지 않게 끝에만 붙인다 ──
    #[msg("추가 설정은 풀을 만들기 전에 한 번만 정합니다")]
    ExtAlreadySet,
    #[msg("이 설정에서는 쓰지 않는 명령입니다(추가 설정이 꺼져 있습니다)")]
    FeatureOff,
    #[msg("이 자리는 서류 대조·입금 확인에 서명하지 않습니다")]
    SeatNotAllowed,
    #[msg("물러난 검증 키는 다른 자리로 다시 쓰지 못합니다")]
    AttestorRetired,
    #[msg("입금 확인 서명의 은행 입금일·송금 참조가 먼저 들어온 서명과 다릅니다")]
    PaidOnMismatch,
    #[msg("업체의 감액 동의가 없거나 들어온 돈이 업체가 동의한 최소 회수액보다 적습니다")]
    SupplierConsentMissing,
    #[msg("이 설정에서는 발주 회사 지문을 업체가 적지 않습니다(매입 금융회사가 넣습니다)")]
    DebtorKeyBySupplier,
    #[msg("초기화는 이 프로그램의 업그레이드 권한을 쥔 키만 합니다")]
    NotUpgradeAuthority,
    // ── 7회차 P2 심사 칸 ──
    #[msg("이 질문의 대조 서명 정족수가 모이지 않았습니다(④ 적재 완료·⑦ 양도 가능성을 켠 설정)")]
    QuestionUnconfirmed,
    #[msg("매입 승인 정족수가 없어 선지급하지 않습니다")]
    PurchaseNotApproved,
    #[msg("매입 승인의 유효 기간이 지나 선지급하지 않습니다(다시 승인받습니다)")]
    ApprovalExpired,
    #[msg("금융을 쓰지 않는다고 표시한 채권은 선지급하지 않습니다")]
    MarkedNoFinance,
    #[msg("보류 중인 채권이라 선지급하지 않습니다(보류 상한 전에는 매입 금융회사만 연체 상태로 바꿉니다)")]
    OnHold,
    #[msg("보류 중인 채권이 아닙니다")]
    NotOnHold,
    // ── 7회차 P3 돈의 길 ──
    #[msg("되사기 대금이 이 채권에서 선순위·후순위가 진 손실 중 남은 몫보다 많습니다")]
    BuybackExceedsLoss,
    #[msg("되돌릴 손실이나 받을 돈이 남지 않은 채권입니다")]
    NothingToRecover,
    #[msg("수수료를 받는 계좌의 주인이 설정의 수수료 수령인과 다릅니다")]
    FeeRecipientMismatch,
    // ── 7회차 P4 한도·멈춤·수익 ──
    #[msg("이 공급업체–채무자 쌍의 약정 한도를 넘습니다")]
    PairCapExceeded,
    #[msg("이 공급업체–채무자 쌍의 약정 한도가 정해지지 않아 선지급하지 않습니다")]
    PairLimitNotSet,
    #[msg("새 매입 멈춤 사유가 켜져 있거나 아직 넘는 값이 남아 있어 선지급하지 않습니다")]
    PurchasesStopped,
    #[msg("새 매입을 멈출 사유가 없습니다")]
    StopNotTriggered,
    #[msg("대형 채무자 한 곳의 한도를 넘습니다")]
    LargeCapExceeded,
    #[msg("대형 채무자 전체 합계 한도를 넘습니다")]
    LargeTotalExceeded,
    #[msg("상위 5개 채무자 그룹 합계 한도를 넘습니다")]
    Top5Exceeded,
}
