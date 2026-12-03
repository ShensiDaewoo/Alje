// 항적 앱의 서버–화면 계약. 서버(app/server)와 화면(app/web)이 같은 파일을 쓴다.
// 금액은 두 가지로 준다: micro(달러 × 10^6, 문자열, 체인 값 그대로)와 usd(표시용 숫자).
// 시각은 체인 시각(unix 초). 시연 배포는 하루를 짧은 초로 줄여 돌리므로 days 값도 함께 준다.

export type Money = { micro: string; usd: number };
export type Hex32 = string; // 64자 hex

export type RoleKind = 'admin' | 'attestor' | 'supplier' | 'investor' | 'junior' | 'public';
export type Role = {
  id: string;            // 'admin' | 'att1' | 'att2' | 'supplierA' | 'supplierB' | 'investor' | 'junior' | 'public'
  kind: RoleKind;
  label: string;         // 화면 이름. 예: "영도 선용품 A(합성)", "심사 담당 1"
  pubkey: string | null; // public은 null
  attestorIndex?: number;// 검증 키 자리 0·1·2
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
export type ActionState = { id: ActionId; label: string; enabled: boolean; reason?: string };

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
};

export type ApiError = { code: string; number?: number; message: string; hint?: string; logs?: string[] };
export type TxResult = { ok: true; tx: string; note?: NoteView } | { ok: false; error: ApiError };

// 은행 내역 대조(tools/reconcile.py와 같은 규칙)
export type BankLine = { row: number; date: string; amount: Money; remitter: string; ref: string };
export type MatchProposal = {
  row: number; fp: Hex32 | null; label: string;      // '자동 일치' | '금액 다름' | '은행 수수료 허용폭 안' | '못 찾음' ...
  amount: Money; paidOn: number; remitRef: Hex32; bankCharge: Money; confidence: 'exact' | 'charge' | 'manual' | 'none';
};
