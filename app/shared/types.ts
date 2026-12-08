// 항적 앱의 서버–화면 계약. 서버(app/server)와 화면(app/web)이 같은 파일을 쓴다.
// 금액은 두 가지로 준다: micro(달러 × 10^6, 문자열, 체인 값 그대로)와 usd(표시용 숫자).
// 시각은 체인 시각(unix 초). 시연 배포는 하루를 짧은 초로 줄여 돌리므로 days 값도 함께 준다.

export type Money = { micro: string; usd: number };
export type Hex32 = string; // 64자 hex

// admin = 매입 금융회사(관리자 키), operator = 운영자(검증 자리 0, 입항 기록 대조). 두 키는 다르다
export type RoleKind = 'admin' | 'operator' | 'attestor' | 'supplier' | 'investor' | 'junior' | 'public';
export type Role = {
  id: string;            // 'admin' | 'att0' | 'att1' | 'att2' | 'supplierA' | 'supplierB' | 'investor' | 'investor2' | 'junior' | 'public'
  kind: RoleKind;
  label: string;         // 화면 이름. 예: "영도 선용품 A(합성)", "심사 담당 1"
  pubkey: string | null; // public은 null
  attestorIndex?: number;// 검증 키 자리 0, 1, 2
  balances?: { sol: number; usd: Money; seniorShares?: string; juniorShares?: string };
};

export type NoteStatus = 'registered' | 'advanced' | 'repaid' | 'overdue' | 'disputed' | 'defaulted' | 'cancelled';
export const STATUS_CODE: Record<number, NoteStatus> = {
  0: 'registered', 1: 'advanced', 2: 'repaid', 3: 'overdue', 4: 'disputed', 5: 'defaulted', 6: 'cancelled',
};
export const STATUS_LABEL: Record<NoteStatus, string> = {
  registered: '등록됨', advanced: '선지급됨', repaid: '닫힘', overdue: '연체 표시', disputed: '분쟁',
  defaulted: '상각', cancelled: '취소',
};

export type Grade = 'A' | 'B' | 'C' | 'D';

// 화면이 한 채권에서 부를 수 있는 행동. 서버가 역할·상태·시각으로 계산해 준다(부를 수 없는 이유 포함).
export type ActionId =
  | 'attachReceipt' | 'countersign' | 'verifyDocument' | 'advance' | 'recordPayment' | 'attestPaid'
  | 'repay' | 'markOverdue' | 'openDispute' | 'resolveDispute' | 'cancelUnadvanced' | 'dismissDispute'
  | 'settleShort' | 'writeOff';
export type ActionState = {
  id: ActionId; label: string; enabled: boolean; reason?: string;
  code?: string;   // (서버 추가) 막힌 까닭의 프로그램 오류 이름. 예: 'NoEvidence'
  hint?: string;   // (서버 추가) 다음에 할 일
};

export type NoteView = {
  fp: Hex32;
  permitKey: Hex32;
  line: number;
  status: NoteStatus;
  statusCode: number;
  supplier: { pubkey: string; label?: string };
  vessel: { key: Hex32; label?: string; grade?: Grade; score?: number };
  debtor: { key: Hex32 | null; label?: string; confirmed: boolean; grade?: Grade; score?: number };
  face: Money;
  advance: Money;
  repaid: Money;
  bankCharge: Money;
  feeBps: number;
  advanceRateBps?: number;      // 선지급했거나 지금 사면 적용될 비율
  ownerOrdered: boolean;        // 송장 수신인이 "선장 및 선주"인가
  evidence: number;             // 프로그램의 증빙 등급 값
  docVotes: number[];           // 서명한 검증 키 자리
  paidVotes: number[];
  disputeVotes: number[];
  deliveryTs: number; dueTs: number; advancedTs: number | null; settledTs: number | null; paidOn: number | null;
  dueInDays?: number;           // 시연 배속으로 환산한 남은 날(음수면 지남)
  impaired: boolean;
  offchain?: {                  // 체인 밖 저장소(app/.data)의 것. 원본 파일은 서버 밖으로 나가지 않는다
    permitNoMasked?: string;    // 예: 2026-030C0123-01-*****
    vesselName?: string;
    debtorName?: string;
    files?: { kind: 'permit' | 'po' | 'invoice' | 'receipt'; name: string; sha256: Hex32; masked?: boolean }[];
  };
  actions: ActionState[];       // 지금 고른 역할 기준
  review?: ReviewView;          // (체인 밖) 심사 담당 점검표·매입 보류·보완 요청. 프로그램 상태가 아니다
};

export type TimelineItem = { ts: number; role: string; action: string; label: string; tx?: string; ok: boolean; error?: ApiError };

export type VesselView = {
  key: Hex32; label?: string; flagTier: number; sanctionListed: boolean; screenedAsOf: number;
  callsConfirmed: number; score: number; grade: Grade; onTime: number; late: number; shortPaid: number;
  overdueOpen: number; defaults: number; disputesOpen: number; outstanding: Money; lifetimeFace: Money;
  confirmedGroup: Hex32 | null; recentArrivals: number[];
};
export type DebtorView = {
  key: Hex32; label?: string; score: number; grade: Grade; onTime: number; late: number; shortPaid: number;
  overdueOpen: number; defaults: number; outstanding: Money; capUsed: Money; capLimit: Money;
};

export type PoolView = {
  paused: boolean;
  poolCash: Money; outstandingPrincipal: Money; impairedPrincipal: Money; seniorLossTotal: Money;
  juniorCash: Money; juniorSharesTotal: string; seniorSharesTotal: string;
  seniorSharePrice: number; juniorSharePrice: number | null;
  reserveVault: Money; feeVault: Money; supplierReserveTotal: Money;
  backdatedRepayments: number; noteCount: number;
};

export type Health = {
  rpc: string; cluster: 'local' | 'devnet' | 'other'; validatorUp: boolean; programDeployed: boolean;
  configReady: boolean; chainTime: number;
  demo: { secondsPerDay: number; signing: 'server-demo-keys' | 'wallet' };
  programId: string;
  // (서버 추가) 아래는 모두 선택 칸
  seeded?: boolean;            // 합성 자료를 다 넣었나
  seeding?: string | null;     // 넣는 중이면 단계 이름
  seedError?: string | null;
  managedValidator?: boolean;  // 서버가 띄운 검증기인가(아니면 HJ_RPC 로 붙은 것)
  programStale?: boolean;      // 원장의 프로그램이 지금 소스로 구운 .so 와 다르다(npm run reset)
  programSha256?: string;      // 적재한 .so 의 sha256
  adminMatches?: boolean;      // 체인 설정의 관리자가 서버의 관리자 키(매입 금융회사)인가
  adminNotAttestor?: boolean;  // 관리자 키가 검증 자리(0·1·2)에 없는가(운영자 자리 0 키와 다른 키)
};

export type ApiError = { code: string; number?: number; message: string; hint?: string; logs?: string[] };
export type TxResult = { ok: true; tx: string; note?: NoteView } | { ok: false; error: ApiError };

// 은행 내역 대조(tools/reconcile.py와 같은 규칙)
export type BankLine = { row: number; date: string; amount: Money; remitter: string; ref: string };
export type MatchProposal = {
  row: number; fp: Hex32 | null; label: string;      // '금액·송장번호 일치(확인 필요)' | '금액 다름' | '은행 수수료 허용폭 안' | '못 찾음' ...
  amount: Money; paidOn: number; remitRef: Hex32; bankCharge: Money; confidence: 'exact' | 'charge' | 'manual' | 'none';
  // (서버 추가) 선택 칸
  date?: string; remitter?: string; memo?: string; ref?: string;
  why?: string;            // 맞추지 못한 까닭이나 사람 확인이 필요한 까닭(reconcile.py 의 문장)
  invoiceNo?: string; noteLabel?: string;
  paidOnAdjusted?: boolean;// 날짜만 있는 입금일을 선지급 시각~체인 시각 범위로 맞췄다
  remaining?: Money;       // 이 입금 전 남은 액면
  alreadyApplied?: boolean;// 같은 송금 참조를 이미 반영했다
};

// ───────── 서버가 더 주는 것(app/web/src/api/types.ts 의 "추가 제안"과 같은 모양) ─────────
// 모두 위 타입에 붙는 선택 칸이거나 요청·응답 본문이다. 성공 응답은 값을 바로 준다(감싸지 않는다).
// 거래를 보내는 POST 는 TxResult 모양이다. 실패는 { ok:false, error: ApiError } 이고 HTTP 상태는
// 400(입력), 403(역할), 404(없음), 409(이미 반영), 422(프로그램이 거절), 503(준비 중)이다.

export type Recipient = 'buyer' | 'owner' | 'charterer';   // 송장 수신인. 'owner'(선장 및 선주)만 ownerOrdered=true

/** 업체가 허가서에서 옮겨 적은 값(체인 밖 저장소) */
export type PermitFields = {
  permitNoMasked?: string; bizRegNo?: string; entryNo?: string; vesselName?: string; nationality?: string; totalFace?: Money;
  callSign?: string;   // (추가) ⑪ 등록기호(호출부호). 대조 화면에서 공개 입항 기록의 호출부호와 나란히 본다
  master?: { title?: string; name?: string; receivedAt?: number; stamp?: boolean };
};
export type FileRef = {
  kind: 'permit' | 'po' | 'invoice' | 'receipt'; name: string; sha256: Hex32; masked?: boolean;
  url?: string;   // 서버에 파일이 있으면 GET /api/files/:sha256
  ts?: number;
};
export type NoteExtras = {
  recipient?: Recipient; receiptAttached?: boolean; invoiceNo?: string; permitNo?: string;
  offchain?: NonNullable<NoteView['offchain']> & { permitFields?: PermitFields; files?: FileRef[]; invoiceNo?: string };
};
export type NoteX = Omit<NoteView, 'offchain'> & NoteExtras;
/** GET /api/notes/:fp */
export type NoteDetail = NoteX & { timeline: TimelineItem[] };

export type PublicCallRecord = {
  source: string; vesselName: string; callSign?: string; entryNo?: string; arrival: number; departure?: number | null; berth?: string;
};
export type PortCallView = {
  arrival: number; departure?: number | null; votes: number[]; confirmed: boolean;
  needsSlot0?: boolean;          // 정족수는 찼지만 자리 0(입항 기록 대조) 서명이 없다
  onChain?: boolean;             // 체인에 입항 계정이 있나(공개 기록만 있고 아직 아무도 서명하지 않았으면 false)
  publicRecord?: PublicCallRecord;
};
/** GET /api/vessels, /api/vessels/:key */
export type VesselX = VesselView & {
  name?: string; flag?: string; vesselType?: string; screeningVotes?: number[]; calls?: PortCallView[];
  groupLabel?: string;           // 확정 그룹(관리회사) 이름
  pendingScreening?: { listed: boolean; asOf: number; flagTier: number; votes: number[] } | null;
};
/** GET /api/debtors 의 한 줄(DebtorView 에 더해) */
export type DebtorX = DebtorView & { synthetic?: boolean; aliases?: string[]; exists?: boolean };

export type RoleX = Role & {
  short?: string; note?: string;
  member?: { active: boolean; investorApproved?: boolean; reserve?: Money; openNotes?: number; outstanding?: Money };
};

/** GET /api/params 의 한 줄 */
export type ParamItem = {
  key: string; label: string; value: string | number | boolean; unit?: string; display?: string; group?: string; note?: string;
};

/** GET /api/quote?supplier=&debtor=&debtorName=&faceUsd=&recipient=&vessel= — 지금 사면 얼마인지(읽기 전용 계산) */
export type QuoteQuery = { supplier?: string; debtor?: string; debtorName?: string; faceUsd: number; recipient: Recipient; vessel?: string };
export type Quote = {
  buyable: boolean;
  grade?: Grade; score?: number; priceSource?: 'debtor' | 'new-debtor' | 'vessel' | 'none';
  advanceRateBps?: number; feeBps?: number; advance?: Money; fee?: Money;
  steps?: { label: string; bps: number }[];
  blockers?: { code: string; message: string; hint?: string }[];
  source: 'api' | 'mock' | 'screen';
};

/** POST /api/permits. maskedImage.dataUrl 은 "data:image/...;base64,..." */
export type PermitInput = {
  permitNo: string; bizRegNo: string; entryNo: string; vesselName: string; vesselId?: string; nationality: string;
  totalUsd: number;
  master: { title: string; name: string; receivedAt: number; stamp: boolean };
  maskedImage?: { dataUrl: string; sha256: string; width: number; height: number; bytes: number };
  maskConfirmed: boolean;
  permitDate?: string;   // (추가) 세관 기재란의 허가일자 YYYY-MM-DD. 있으면 양식 7 의 적재 허가 일자로 쓴다(없으면 올린 날)
  loadingDone?: 'yes' | 'no';   // (추가) 세관 기재란의 적재완료여부. 업체가 옮겨 적은 값(체인 밖, ④ 는 계속 미확인)
  callSign?: string;   // (추가) ⑪ 등록기호(호출부호)
};
export type PermitResult =
  | { ok: true; permitKey: Hex32; permitNoMasked: string; vesselKey: Hex32; existingLines?: number; allocated?: Money; totalFace?: Money; nextLine?: number }
  | { ok: false; error: ApiError };

/** POST /api/notes. dueDays 는 시연 날짜(하루 = secondsPerDay 초). line 을 비우면 다음 줄 번호 */
export type NoteInput = {
  permitKey: Hex32; line?: number; debtorName: string; debtorKey?: Hex32 | null;
  faceUsd: number; dueDays: number; recipient: Recipient; invoiceNo?: string; deliveryTs?: number;
};
/** POST /api/notes/:fp/files. dataUrl 이 있으면 서버가 파일을 app/.data/files 에 두고 sha256 을 다시 계산해 맞춰 본다 */
export type FileInput = { kind: 'po' | 'invoice' | 'receipt'; name: string; sha256?: Hex32; dataUrl?: string; masked?: boolean };

export type NoteQuery = { supplier?: string; status?: string; debtor?: string; vessel?: string };
export type NoteActionPath =
  | 'countersign' | 'verify' | 'advance' | 'payment' | 'attest-paid' | 'overdue' | 'dispute' | 'resolve'
  | 'cancel' | 'dismiss' | 'settle-short' | 'write-off' | 'repay'
  // 7회차 추가 설정에서만 쓰는 행동: 발주 회사 지문(매입 금융회사, G-013), 업체의 감액 종결 동의(G-018)
  | 'debtor-key' | 'consent-short'
  // 7회차 P2 심사 칸(추가 설정이 꺼져 있으면 FeatureOff): 질문별 서류·서명(G-003), 매입 승인·거두기(G-004·005), 금융 미사용(G-009), 보류(G-007)
  | 'question-doc' | 'attest-question' | 'approve' | 'revoke-approval' | 'no-finance' | 'hold' | 'clear-hold'
  // 7회차 P3: 되사기 대금(G-043·G-010), 업체 부채로 옮기기(G-017), 상각 뒤 회수(G-042)
  | 'buyback' | 'book-debt' | 'recover';
// 본문: payment {amountUsd?}(기본 액면), resolve {upheld: boolean}, repay {amountUsd, paidOn?, ref?, bankChargeUsd?}(운영자 수동 상환)
//       attest-paid {paidOn?, ref?}(paidOn 이 있으면 은행 입금일을 적는 attest_paid_on), debtor-key {debtorName?, companyNo?}, consent-short {minRepaidUsd}
//       question-doc {q: 0|4|5|7, sha256}, attest-question {q: 2|3|4|5|7}, approve {validDays?}, hold {kind: 1|2}, clear-hold {newDueTs?}
export type PoolMoveKind = 'deposit' | 'withdraw' | 'junior-deposit' | 'junior-withdraw';
export type PoolMoveInput = { amountUsd?: number; shares?: string };   // 예치는 amountUsd, 환매는 shares(micro 문자열) 또는 amountUsd

/** POST /api/bank/statements { csv } — 칸: paid_on, remitter, amount, memo[, ref] (한글 머리글 입금일·송금인·금액·적요·참조도 받는다) */
export type BankStatementResult = { statementId?: number; lines: BankLine[]; proposals: MatchProposal[]; allowance?: { maxUsd: number; bps: number } };
/** POST /api/bank/apply { items: MatchProposal[] } */
export type BankApplyResult = { row: number; fp: Hex32 | null; result: TxResult }[];

/** POST /api/members */
export type MemberOp =
  | { op: 'setActive'; roleId: string; active: boolean }
  | { op: 'setInvestorApproved'; roleId: string; approved: boolean }
  | { op: 'register'; roleId: string };

// ───────── 심사(체인 밖, app/server/src/review.ts) ─────────
// 점검표·매입 보류·보완 요청은 앱 서버 저장소의 운영 기록이다. 프로그램에는 이 칸과 상태가 없다(⑦·외부 양도 칸은 설계).

/** 심사 담당 한 사람의 점검표. q2 허가(금액합계·줄 번호 포함), q3 인수, q5 발주 회사, q7 양도 제한 없음, ext 외부 양도·담보 없음 */
export type ReviewChecks = {
  q2: boolean; q3: boolean; q5: boolean; q7: boolean; ext: boolean;
  notice?: boolean;   // 양도 통지·승낙 방법 확인(선택)
  account?: boolean;  // 수금 계좌 확인(선택. 기본은 지급 계좌를 바꾸지 않는다)
};
/** POST /api/review/:fp/checks (점검표만 저장) · POST /api/notes/:fp/verify 의 본문 { review } */
export type ReviewInput = ReviewChecks & {
  permitNo?: string; vesselId?: string;   // 원본 허가번호·선박 번호(실무 IMO, 합성선은 합성 식별자). 서버가 허가 지문을 다시 만들어 맞춘다. 원문은 저장하지 않는다
  memo?: string;
  demoReject?: boolean;                   // 발주 회사 칸이 빈 줄에 거절을 보이려고 서명한다(실무에서는 서명하지 않는다)
};
export type ReviewRecord = ReviewChecks & {
  role: string; seat: number; label?: string; ts: number;
  permitMatch: boolean | null;            // 다시 만든 허가 지문이 채권의 허가 지문과 같은가(null = 맞춰 보지 않음)
  signed: boolean;                        // 이 자리의 대조 서명이 체인에 있는가
  memo?: string;
};
export type SupplementDoc = 'permit' | 'receipt' | 'po' | 'invoice' | 'debtor' | 'other';
export type SupplementView = {
  id: number; fp: string; doc: SupplementDoc; reason: string; by: string; byLabel?: string; ts: number;
  status: 'open' | 'answered';
  answer?: string; answeredTs?: number; answeredBy?: string;
};
export type ReviewView = {
  records: ReviewRecord[];
  q7Confirmed: number;                    // ⑦·외부 양도를 둘 다 확인한 심사 담당 수
  need: number;                           // 필요한 사람 수(정족수와 같다)
  hold: { held: boolean; code?: 'PurchaseHold' | 'SupplementOpen'; reason?: string };   // 매입 보류(체인 밖 규칙)
  stage: 'received' | 'supplement' | 'reviewing' | 'reviewed' | 'done';                  // 접수 · 보완 대기 · 대조 중 · 대조 끝 · 끝(선지급·닫힘 등)
  stageLabel: string;
  supplements: SupplementView[];
  openSupplements: number;
};
/** POST /api/notes/:fp/permit-check { permitNo, vesselId } */
export type PermitCheckResult = { match: boolean; computed: string; expected: string; vesselIdUsed: string; note: string };
/** POST /api/notes/:fp/supplements { doc, reason } · POST /api/notes/:fp/supplements/:id/answer { answer } */
export type SupplementInput = { doc: SupplementDoc; reason: string };
/** GET /api/review/metrics — 운영 지표(체인 밖 기록에서 센다) */
export type ReviewMetrics = {
  supplements: { total: number; open: number; answered: number; byDoc: Record<string, number> };
  notes: { registered: number; reviewedBeforeDue: number; reviewedRatio: number | null };
  holds: { purchaseHold: number; supplementOpen: number };
  prepSeconds: { median: number | null; count: number; note: string };
};

// ───────── 공개·투자자 화면 추가분, 공용 등록부 시연(모두 선택 칸이거나 새 경로의 본문) ─────────

/** 기항 한 줄에 더 붙는 것(GET /api/vessels/:key 의 calls 원소). 입항 확정 때 프로그램이 PortCall 에 남긴 값 */
export type PortCallX = PortCallView & {
  overdueAtArrival?: number;       // 입항이 확정되는 순간 그 배의 열린 연체 건수(0이면 경보 없음)
  outstandingAtArrival?: Money;    // 그 순간 그 배에 나가 있던 원금
  departureVotes?: number[];       // 출항 서명 자리
  departureConfirmed?: boolean;    // 출항이 정족수(자리 0 포함)로 확정됐다
};
/** GET /api/vessels/:key 에 더 붙는 것 */
export type VesselS3 = VesselX & {
  groupSince?: number | null;      // 확정 관리회사 그룹이 정해지거나 바뀐 시각(심사 기준 시각). 없으면 null
  calls?: PortCallX[];
};
/** GET /api/debtors/:key 에 더 붙는 것 */
export type DebtorS3 = DebtorX & {
  vessels?: { key: Hex32; name?: string; groupSince: number | null }[];  // 이 그룹이 확정 관리회사인 배와 그 시각
  noHistory?: boolean;             // 닫힌 거래·연체·상각이 하나도 없다(신규·자료 부족)
};

/** GET /api/alerts/arrival[?vessel=] — 체인 이벤트 ArrivalAlert(연체가 남은 배의 입항 확정) */
export type ArrivalAlertView = {
  vesselKey: Hex32; vesselName?: string; arrival: number; overdueOpen: number; outstanding: Money;
  tx?: string;                     // 이벤트가 들어 있는 거래
  source: 'event' | 'account';     // event = 거래 로그에서 읽음, account = 기항 계정 값(로그를 못 찾음)
};

/** POST /api/vessels/:key/departure 본문. departure 를 비우면 공개 입항 기록의 출항 시각을 쓴다 */
export type DepartureInput = { arrival: number; departure?: number };
/** POST /api/vessels/:key/public-calls 본문(운영자, 시연): 합성 공개 입항 기록 한 줄 넣기 또는 출항 시각 넣기 */
export type PublicCallInput = { kind: 'arrival' } | { kind: 'departure'; arrival: number };

/** GET /api/pool/extra — 풀 화면이 더 보이는 값 */
export type PoolExtra = {
  junior: {
    juniorCash: Money;             // 공동 준비금 장부(체인 Config.junior_cash)
    deposited: Money;              // 후순위 예치 합(체인 거래 기록의 junior_deposit 금액)
    withdrawn: Money;              // 후순위 인출 합(junior_withdraw 거래의 준비금 금고 감소분)
    accrualNet: Money;             // 나머지 = 장부 − 예치 + 인출(절댓값). 상환 때 쌓인 준비금 적립에서 메운 손실을 뺀 값
    accrualNetNegative?: boolean;  // 나머지가 음수(손실이 적립보다 컸다)
    txs: number;                   // 읽은 거래 수
    method: string;                // 어떻게 셌는지 한 문장
  };
  writeDown: {
    juniorCashZero: boolean; navFull: Money; seniorNavZero: boolean;
    rows: { kind: 'junior' | 'senior'; owner: string; label?: string; shares: string; enabled: boolean; reason?: string; code?: string }[];
  };
  caps: { groupCapBps: number; vesselCapBps: number; supplierCapBps: number; juniorMinBps: number; navFull: Money };
  concentration?: { top5: Money; top5Bps: number; designBps: number; groups: number };
};
export type WriteDownInput = { kind: 'junior' | 'senior'; owner: string };

/** GET /api/public/real-record — 실제 기록 한 줄(시연선 V-01, 체류 시간만) */
export type RealRecord = { label: string; dwellHours: number; source: string; hidden: string };

/** GET /api/registry — 공용 등록부(설계 시연, 선지급과 연결 안 됨) */
export type RegistryActorId = 'fin1' | 'fin2' | 'outsider';
export type RegistryView = {
  loaded: boolean;                 // 검증기에 등록부 프로그램이 올라가 있나
  programId: string;
  note?: string;                   // 없을 때의 까닭과 할 일
  admin?: string | null;
  actors: { id: RegistryActorId; label: string; pubkey: string; listed: boolean }[];
  claims: { fingerprint: Hex32; financier: string; financierLabel?: string; claimedTs: number; noteLabel?: string }[];
  candidates: { fingerprint: Hex32; label: string }[];   // 고를 수 있는 송장 지문(항적 체인의 채권 지문, 합성)
};
export type RegistryInput = { actor: RegistryActorId; fingerprint: Hex32 };

/** GET·POST /api/demo/scene (시연 장면: 합성선 S-08, 허가서 한 장에 발주 회사 A·B 두 줄). POST 본문 { fresh?: boolean } */
export type DemoSceneStep = { id: string; label: string; done: boolean; current?: boolean };
export type DemoScene = {
  phase: 'none' | 'building' | 'partial' | 'ready' | 'failed';
  steps: DemoSceneStep[];
  error?: string | null;
  startedAt?: number | null; elapsedMs?: number | null;   // 준비를 누른 뒤 걸린 시간(밀리초)
  fresh?: boolean; canReset?: boolean;                     // 원장을 새로 시작했나, 새로 시작할 수 있나
  supplier: string;                                        // 장면의 공급업체 역할 id
  vessel: { key: Hex32; label: string };
  permit: { key: Hex32; totalUsd: number };
  notes: { who: 'A' | 'B'; line: number; fp: Hex32; debtorKey: Hex32; debtorName: string; invoiceNo: string; faceUsd: number }[];
  firstDeals: { who: 'A' | 'B'; fp: Hex32; invoiceNo: string }[];
  /** 실제 기록 한 줄. 체류 시간만 준다(날짜·시각·선석·선명·대리점은 주지 않는다) */
  realCall: { label: string; kind: string; dwellHours: number; source: string };
};
