use anchor_lang::prelude::*;

#[event]
pub struct ScreeningAttested { pub vessel_key: [u8; 32], pub listed: bool, pub as_of: i64, pub votes: u8 }
#[event]
pub struct PortCallAttested { pub vessel_key: [u8; 32], pub arrival: i64, pub votes: u8 }
#[event]
pub struct DepartureAttested { pub vessel_key: [u8; 32], pub arrival: i64, pub departure: i64, pub votes: u8 }
/// 연체가 남아 있는 배가 다시 입항했다.
#[event]
pub struct ArrivalAlert { pub vessel_key: [u8; 32], pub arrival: i64, pub overdue_open: u32, pub outstanding: u64 }
#[event]
pub struct NoteRegistered { pub fingerprint: [u8; 32], pub vessel_key: [u8; 32], pub supplier: Pubkey, pub face: u64, pub due_ts: i64 }
#[event]
pub struct NoteEvidence { pub fingerprint: [u8; 32], pub evidence: u8 }
#[event]
pub struct NoteAdvanced { pub fingerprint: [u8; 32], pub vessel_key: [u8; 32], pub advance: u64, pub advance_bps: u16, pub fee_bps: u16, pub score: u16 }
#[event]
pub struct NoteSettled { pub fingerprint: [u8; 32], pub vessel_key: [u8; 32], pub repaid: u64, pub days_late: u32, pub loss: u64, pub score_after: u16 }
#[event]
pub struct NoteOverdue { pub fingerprint: [u8; 32], pub vessel_key: [u8; 32], pub score_after: u16 }
#[event]
pub struct NoteDisputed { pub fingerprint: [u8; 32], pub vessel_key: [u8; 32] }
/// 선지급한 채권의 돌아오지 않은 원금이 연체 원금(인출용 순자산에서 빠지는 돈)에 들어갔다. 상태·점수는 바뀌지 않았다
/// (입금 반영 기간 안의 연체 표시, 또는 분쟁 중인 채권). 상태가 연체로 바뀌는 표시는 `NoteOverdue`다.
#[event]
pub struct NoteImpaired { pub fingerprint: [u8; 32], pub vessel_key: [u8; 32], pub unrecovered: u64 }
#[event]
pub struct DisputeResolved { pub fingerprint: [u8; 32], pub vessel_key: [u8; 32], pub upheld: bool }
#[event]
pub struct NoteWrittenOff { pub fingerprint: [u8; 32], pub vessel_key: [u8; 32], pub from_reserve: u64, pub senior_loss: u64, pub score_after: u16 }
#[event]
pub struct Deposited { pub investor: Pubkey, pub amount: u64, pub shares: u64 }
#[event]
pub struct Withdrawn { pub investor: Pubkey, pub amount: u64, pub shares: u64 }
#[event]
pub struct NotePayment { pub fingerprint: [u8; 32], pub vessel_key: [u8; 32], pub amount: u64, pub repaid_total: u64 }
#[event]
pub struct PaymentReported { pub fingerprint: [u8; 32], pub vessel_key: [u8; 32], pub amount: u64, pub late: bool }
/// 값이 0인 지분을 정리했다(`write_down_worthless`). 후순위는 공동 준비금이 0일 때, 선순위는 순자산이 0일 때만 된다.
#[event]
pub struct WrittenDown { pub holder: Pubkey, pub junior_shares: u64, pub senior_shares: u64 }
/// 질문별 대조 서명(G-003). `confirmed`는 그 질문의 정족수가 모였는지
#[event]
pub struct QuestionAttested { pub fingerprint: [u8; 32], pub q: u8, pub votes: u8, pub confirmed: bool }
/// 매입 승인 서명(G-004). `until`은 지금 유효 기한
#[event]
pub struct PurchaseApproved { pub fingerprint: [u8; 32], pub votes: u8, pub until: i64 }
/// 매입 승인 거두기(G-005). 줄은 그대로 남는다
#[event]
pub struct ApprovalRevoked { pub fingerprint: [u8; 32], pub by: Pubkey }
/// 금융 미사용 표시(G-009)
#[event]
pub struct NoFinanceMarked { pub fingerprint: [u8; 32], pub by: Pubkey }
/// 보류(G-007)
#[event]
pub struct NoteHeld { pub fingerprint: [u8; 32], pub kind: u8, pub since: i64 }
#[event]
pub struct NoteHoldCleared { pub fingerprint: [u8; 32], pub kind: u8, pub due_ts: i64 }
