// 오류 표와 거래 로그 해독. 프로그램 오류(번호 6000~)의 이름·번호·메시지는 errors.generated.ts(errors.rs 에서 생성)에서 오고,
// 여기서는 "다음에 할 일"(hint)만 손으로 적는다. 힌트가 없는 새 오류는 일반 힌트를 쓴다.
import { PROGRAM_ERRORS, type ProgramErrorDef } from './errors.generated.ts';

export type ApiErrorShape = { code: string; number?: number; message: string; hint?: string; logs?: string[] };

export const HINTS: Record<string, string> = {
  BadImo: 'IMO 번호 7자리와 끝자리 검사 숫자를 다시 확인하세요.',
  Unauthorized: '이 일을 할 수 있는 역할(매입 금융회사(관리자)나 채권의 업체 본인)로 바꿔서 하세요.',
  NotAttestor: '심사 담당(검증 키 자리 1, 2)이나 입항 기록 대조(자리 0) 역할로 서명해야 합니다.',
  MemberInactive: '매입 금융회사(관리자)가 회원을 다시 켜야 합니다.',
  WrongRole: '이 일은 다른 회원 역할의 일입니다. 역할을 확인하세요.',
  BadParams: '설정값을 확인하세요.',
  VesselSanctioned: '제재 명단에 오른 배의 송장은 받지 않습니다.',
  ScreeningStale: '심사 담당 두 사람이 이 배의 제재 심사를 다시 서명해야 합니다.',
  PortCallUnattested: '입항 기록 대조(자리 0)와 심사 담당 한 사람이 이 입항에 서명해야 합니다.',
  OutsidePortCall: '납품 시각이 그 배가 부산에 머문 시간 안이어야 합니다. 입항 기록을 확인하세요.',
  BadDeliveryTime: '납품 시각은 지금보다 앞이고, 납품 뒤 등록 기한 안이어야 합니다.',
  BadTenor: '만기를 허용 범위(설정의 최소, 최대 만기) 안으로 고치세요.',
  ZeroAmount: '0보다 큰 금액을 넣으세요.',
  BadStatus: '채권 상태를 확인하세요. 지금 상태에서는 이 일을 할 수 없습니다.',
  BadMasterKey: '관문 2에서는 선장 서명 경로를 쓰지 않습니다. 서류 대조로 진행하세요.',
  VesselDeparted: '배가 떠난 뒤에는 선장 서명을 받을 수 없습니다. 서류 대조로 진행하세요.',
  NoEvidence: '먼저 업체가 인수증을 붙이고, 심사 담당 두 사람이 서류를 대조해야 합니다.',
  VesselNotEligible: '이 배의 결제 이력이 D등급입니다. 이력이 회복될 때까지 사지 않습니다.',
  VesselCapExceeded: '한 배에 나가 있는 선지급이 한도에 닿았습니다. 상환을 기다리거나 액면을 줄이세요.',
  InsufficientLiquidity: '풀에 현금이 모자랍니다. 상환이나 새 예치를 기다리세요.',
  NotYetDue: '만기와 유예가 지난 뒤에 다시 하세요.',
  AccountMismatch: '채권에 맞는 계정을 넘기지 않았습니다. 서버 기록을 확인하세요.',
  MathOverflow: '금액이 너무 큽니다.',
  BadDeparture: '출항 시각은 입항 뒤, 지금 이전이어야 합니다.',
  VesselNotRecurring: '부산 입항이 두 번 이상 확정된 배만 삽니다. 입항 확인을 더 받아야 합니다.',
  BadFlagTier: '선적국 등급은 0(미확인), 1(우선특권 인정), 2(그 밖) 중 하나입니다.',
  ReserveLocked: '이 업체의 열린 채권이 모두 닫힌 뒤에 돌려받을 수 있습니다.',
  NothingToRelease: '쌓인 유보금이 없습니다.',
  Paused: '매입 금융회사(관리자)가 멈춤을 풀어야 새 등록, 선지급, 예치를 받습니다.',
  Overpayment: '이미 액면만큼 들어왔습니다.',
  SupplierCapExceeded: '이 업체에 나가 있는 선지급이 한도에 닿았습니다. 상환을 기다리세요.',
  BadArrivalOrder: '입항 시각은 마지막 확정 입항보다 최소 간격 이상 뒤여야 합니다.',
  DocNotAttached: '업체가 먼저 인수증 파일을 붙여야 합니다.',
  NothingPaid: '한 번이라도 입금이 들어온 뒤에 감액 종결할 수 있습니다. 들어온 돈이 없으면 연체, 상각으로 갑니다.',
  GroupCapExceeded: '이 채무자 그룹에 나가 있는 선지급이 한도에 닿았습니다. 상환을 기다리세요.',
  OwnerNotImmutable: '지갑 주소별 기본 지분 계좌(소유자 고정)로 승인해야 합니다.',
  JuniorLocked: '나가 있는 위험이 줄어든 뒤에 후순위를 뺄 수 있습니다.',
  DebtorNotEligible: '이 채무자의 결제 이력이 D등급입니다. 이력이 회복될 때까지 사지 않습니다.',
  PermitOverAllocated: '허가서 금액합계를 넘었습니다. 줄 금액이나 금액합계를 확인하세요.',
  PermitMismatch: '같은 허가 건은 같은 업체, 같은 배, 같은 금액합계로만 줄을 더할 수 있습니다.',
  BadFingerprint: '채권 지문은 허가 지문과 줄 번호로 서버가 계산합니다. 다시 시도하세요.',
  FirstDealNotClosed: '이 업체와 이 채무자의 첫 거래는 금융 없이 기록만 합니다. 입금으로 닫힌 거래가 한 건 생긴 뒤에 선지급합니다.',
  JuniorBelowMinimum: '후순위 제공자가 공동 준비금을 더 넣어야 선지급할 수 있습니다.',
  JuniorWipedOut: '바닥난 옛 후순위 지분을 먼저 0원에 소각해야 새 예치를 받습니다.',
  DebtorNotConfirmed: '심사 담당 두 사람이 발주서를 포함한 서류를 대조해 돈 낼 회사를 확인해야 합니다.',
  BadPaidOn: '은행 입금일은 선지급 뒤, 지금 이전이어야 합니다. 은행 내역의 날짜를 확인하세요.',
  BankChargeExceeded: '허용폭을 넘는 부족분은 감액 종결로 처리합니다.',
  PostingLagNotOver: '입금 반영 기간 동안에는 매입 금융회사(관리자)만 연체로 표시합니다. 기간이 지난 뒤 다시 하세요.',
  SeniorWipedOut: '바닥난 옛 선순위 지분을 먼저 0원에 소각해야 새 예치를 받습니다.',
  MintExtensionNotAllowed: '이체 수수료, 이체 훅, 영구 위임, 기본 동결 확장이 없는 달러 민트를 쓰세요.',
  LastSharesHoldRecovery: '마지막 지분은 한 단위 이상 남기세요. 연체 원금이 회수되면 그 몫이 돌아옵니다.',
  JuniorDeficit: '먼저 연체 원금을 상각하거나 회수해 공동 준비금보다 작게 만든 뒤 후순위 예치를 받으세요.',
  ExtAlreadySet: '추가 설정은 풀을 만들기 전에 한 번만 정합니다. 바꾸려면 새로 배포해 처음부터 정하세요.',
  FeatureOff: '이 배포의 추가 설정에서 꺼져 있는 명령입니다. 설정 화면의 추가 설정을 확인하세요.',
  SeatNotAllowed: '서류 대조, 입금 확인은 정해진 심사 담당 자리(보통 자리 1, 2)의 키로 서명하세요.',
  AttestorRetired: '물러난 검증 키는 다시 올리지 못합니다. 새 키를 만들어 그 자리에 올리세요.',
  PaidOnMismatch: '먼저 들어온 입금 확인 서명과 같은 은행 입금일, 송금 참조로 서명하세요(입금일 없는 서명과 섞지 않습니다).',
  SupplierConsentMissing: '업체가 감액 종결에 동의해야 합니다(업체 채권 화면). 들어온 돈이 동의한 최소 회수액 이상인지 확인하세요.',
  DebtorKeyBySupplier: '발주 회사 지문은 비워서 등록하세요. 매입 금융회사의 심사 담당이 지문을 넣습니다.',
  NotUpgradeAuthority: '초기화는 프로그램을 배포한(업그레이드 권한을 쥔) 키로 합니다. 검증기를 지우고 다시 띄우세요(npm run reset).',
  QuestionUnconfirmed: '④ 적재 완료나 ⑦ 양도 가능성의 대조 서명이 두 사람에 못 미칩니다. 심사 화면에서 그 질문의 서류를 대조하세요.',
  PurchaseNotApproved: '매입 승인 서명이 두 사람에 못 미칩니다. 심사 담당 두 사람이 매입 승인에 서명해야 선지급합니다.',
  ApprovalExpired: '매입 승인의 유효 기간이 지났습니다. 다시 승인받으세요.',
  MarkedNoFinance: '금융을 쓰지 않는다고 표시한 줄입니다. 금융을 쓰려면 취소하고 다시 올리세요.',
  OnHold: '보류 중인 채권입니다(입금 미배분 또는 보완 대기). 매입 금융회사가 보류를 풀어야 합니다.',
  NotOnHold: '보류 중인 채권이 아닙니다.',
  BuybackExceedsLoss: '되사기 대금은 그 채권에서 선순위, 후순위가 진 손실 중 남은 몫까지만 받습니다. 금액을 줄이세요.',
  NothingToRecover: '되돌릴 손실이나 받을 돈이 남지 않았습니다.',
  FeeRecipientMismatch: '수수료는 설정에 정한 수령인의 계좌로만 보냅니다.',
  PairCapExceeded: '이 공급업체와 돈 낼 회사 쌍에 나가 있는 원금이 약정 한도에 닿았습니다. 상환을 기다리거나 매입 금융회사가 한도를 다시 정해야 합니다.',
  PairLimitNotSet: '이 공급업체와 돈 낼 회사 쌍의 약정 한도가 아직 없습니다. 매입 금융회사가 한도를 정해야 선지급합니다.',
  PurchasesStopped: '새 매입이 멈춰 있습니다(연체율·감액률·회수 일수·새 등록·선순위 순자산 중 기준을 넘은 것이 있습니다). 넘는 값이 없어진 뒤 매입 금융회사가 풀어야 합니다.',
  StopNotTriggered: '지금은 새 매입을 멈출 사유가 없습니다.',
  LargeCapExceeded: '이 대형 채무자 한 곳에 나가 있는 원금이 대형 한도에 닿았습니다.',
  LargeTotalExceeded: '대형 채무자 전체에 나가 있는 원금이 합계 한도에 닿았습니다.',
  Top5Exceeded: '상위 5개 채무자 그룹 합계가 한도에 닿았습니다. 캐시가 너무 보수적이면 누구나 상위 캐시를 다시 셀 수 있습니다.',
};
export const GENERIC_HINT = '프로그램이 이 거래를 받지 않았습니다. 오류 이름과 로그를 확인하세요.';

const BY_CODE = new Map(PROGRAM_ERRORS.map((e) => [e.code, e]));
const BY_NUMBER = new Map(PROGRAM_ERRORS.map((e) => [e.number, e]));
export const programErrorByCode = (code: string): ProgramErrorDef | undefined => BY_CODE.get(code);
export const programErrorByNumber = (n: number): ProgramErrorDef | undefined => BY_NUMBER.get(n);

/** 오류 표 전체(화면·문서용): 프로그램 오류마다 { code, number, message, hint } */
export const ERROR_TABLE = PROGRAM_ERRORS.map((e) => ({ ...e, hint: HINTS[e.code] ?? GENERIC_HINT }));

/** Anchor 프레임워크 오류(계정 검사 등). 번호는 로그에서 읽는다 */
const ANCHOR: Record<string, [string, string]> = {
  InstructionFallbackNotFound: ['프로그램에 없는 명령입니다', '서버와 프로그램 버전을 확인하세요.'],
  InstructionDidNotDeserialize: ['명령 데이터를 읽지 못했습니다', '서버와 프로그램 버전을 확인하세요.'],
  ConstraintSeeds: ['계정 주소가 채권, 채무자와 맞지 않습니다', '채권의 채무자 그룹에 맞는 계정을 넘겨야 합니다.'],
  ConstraintHasOne: ['계정의 주인이 맞지 않습니다', '채권의 업체 본인이나 매입 금융회사(관리자) 역할로 하세요.'],
  ConstraintMut: ['쓰기 계정 표시가 빠졌습니다', '서버의 명령 인코더를 확인하세요.'],
  ConstraintSigner: ['서명이 빠졌습니다', '역할을 확인하세요.'],
  ConstraintTokenMint: ['토큰 계좌의 민트가 다릅니다', '달러 민트의 계좌를 쓰세요.'],
  ConstraintTokenOwner: ['토큰 계좌의 소유자가 다릅니다', '서명한 역할의 계좌를 쓰세요.'],
  ConstraintTokenTokenProgram: ['토큰 계좌의 토큰 프로그램이 다릅니다', 'Token-2022 계좌를 쓰세요.'],
  ConstraintRaw: ['계정 조건이 맞지 않습니다', '서버 기록을 확인하세요.'],
  AccountNotInitialized: ['아직 만들어지지 않은 계정입니다', '앞 단계(예: 등록, 선지급, 계좌 만들기)를 먼저 하세요.'],
  AccountDidNotDeserialize: ['계정을 읽지 못했습니다', '프로그램과 서버의 계정 배치를 확인하세요.'],
  AccountDiscriminatorMismatch: ['다른 종류의 계정을 넘겼습니다', '서버 기록을 확인하세요.'],
  AccountOwnedByWrongProgram: ['다른 프로그램의 계정입니다', '서버 기록을 확인하세요.'],
  AccountNotSigner: ['서명이 필요한 계정입니다', '역할을 확인하세요.'],
  RequireKeysEqViolated: ['계정이 맞지 않습니다', '서버 기록을 확인하세요.'],
};

/** Token-2022 오류(번호 = TokenError 순서) */
const TOKEN_ERRORS: Record<number, [string, string, string]> = {
  0x1: ['InsufficientFunds', '토큰 잔액이 모자랍니다', '계좌의 달러 잔액을 확인하세요.'],
  0x3: ['MintMismatch', '토큰 민트가 맞지 않습니다', '달러 민트의 계좌를 쓰세요.'],
  0x4: ['OwnerMismatch', '토큰 계좌의 주인이 맞지 않습니다', '서명한 역할의 계좌를 쓰세요.'],
  0x11: ['AccountFrozen', '지분 계좌가 동결돼 있습니다', '매입 금융회사(관리자)가 이 투자자를 승인(지분 계좌 동결 해제)해야 예치할 수 있습니다.'],
  0x12: ['MintDecimalsMismatch', '토큰 소수 자릿수가 맞지 않습니다', '서버 설정을 확인하세요.'],
};

const TOKEN_2022 = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';
const TOKEN_LEGACY = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';

function fromLogs(logs: string[], context?: string): ApiErrorShape | null {
  const text = logs.join('\n');
  const anchor = text.match(/Error Code: (\w+)\. Error Number: (\d+)\. Error Message: ([^\n]*)/);
  if (anchor) {
    const [, code, num, msg] = anchor;
    const n = Number(num);
    const def = programErrorByCode(code) ?? programErrorByNumber(n);
    if (def) return { code: def.code, number: def.number, message: def.message, hint: HINTS[def.code] ?? GENERIC_HINT };
    const a = ANCHOR[code];
    return { code, number: n, message: a?.[0] ?? `계정 검사에서 거절됐습니다(${msg.trim()})`, hint: a?.[1] ?? GENERIC_HINT };
  }
  if (/already in use/.test(text)) {
    return context === 'register_note'
      ? { code: 'AlreadyInUse', message: '같은 허가 건의 같은 줄이 이미 등록돼 있습니다', hint: '같은 줄은 두 번 올릴 수 없습니다. 다음 줄 번호로 올리거나 등록된 채권을 보세요.' }
      : { code: 'AlreadyInUse', message: '이미 만들어진 계정입니다', hint: '같은 일을 두 번 하려 했는지 확인하세요.' };
  }
  // 안쪽(CPI) 프로그램이 먼저 실패하고 바깥 프로그램이 같은 번호로 따라 실패한다. 처음 실패한 쪽이 원인이다
  const failed = text.match(/Program (\w+) failed: custom program error: (0x[0-9a-fA-F]+)/);
  if (failed) {
    const [, prog, hexn] = failed;
    const n = parseInt(hexn, 16);
    if (prog === TOKEN_2022 || prog === TOKEN_LEGACY) {
      const t = TOKEN_ERRORS[n];
      if (t) return { code: t[0], number: n, message: t[1], hint: t[2] };
      return { code: `TokenError${n}`, number: n, message: `토큰 프로그램이 거절했습니다(${hexn})`, hint: GENERIC_HINT };
    }
    const def = programErrorByNumber(n);
    if (def) return { code: def.code, number: def.number, message: def.message, hint: HINTS[def.code] ?? GENERIC_HINT };
    return { code: `CustomError${n}`, number: n, message: `프로그램 ${prog.slice(0, 8)}…가 거절했습니다(${hexn})`, hint: GENERIC_HINT };
  }
  if (/insufficient lamports|insufficient funds for (fee|rent)/i.test(text)) {
    return { code: 'InsufficientLamports', message: '수수료나 계정 보증금으로 쓸 SOL이 모자랍니다', hint: '시연 검증기에서는 서버를 다시 시작하면 SOL을 다시 받습니다.' };
  }
  return null;
}

/** 거래 오류(예외 또는 로그)를 ApiError 모양으로 바꾼다 */
export function decodeTxError(err: unknown, logs: string[] = [], context?: string): ApiErrorShape {
  const e = err as { message?: string; logs?: string[]; transactionLogs?: string[]; transactionMessage?: string } | undefined;
  const allLogs = [...logs, ...(e?.logs ?? e?.transactionLogs ?? [])];
  const msg = String(e?.message ?? e ?? '');
  const decoded = fromLogs(allLogs.length ? allLogs : [msg], context) ?? fromLogs([msg], context);
  if (decoded) return { ...decoded, logs: allLogs.length ? allLogs : undefined };
  if (/Blockhash not found|block height exceeded/i.test(msg)) {
    return { code: 'Expired', message: '거래가 제때 처리되지 않았습니다', hint: '다시 시도하세요.', logs: allLogs };
  }
  if (/ECONNREFUSED|fetch failed|failed to get/i.test(msg)) {
    return { code: 'RpcUnavailable', message: '검증기에 닿지 않습니다', hint: '검증기가 켜져 있는지 보세요(npm run dev).', logs: [msg] };
  }
  const custom = msg.match(/custom program error: (0x[0-9a-fA-F]+)/);
  if (custom) {
    const def = programErrorByNumber(parseInt(custom[1], 16));
    if (def) return { code: def.code, number: def.number, message: def.message, hint: HINTS[def.code] ?? GENERIC_HINT, logs: allLogs };
  }
  return { code: 'TxFailed', message: `거래가 실패했습니다: ${msg.split('\n')[0].slice(0, 200)}`, hint: GENERIC_HINT, logs: allLogs.length ? allLogs : [msg] };
}

/** 이름으로 ApiError 를 만든다(서버의 예측·검사용) */
export function apiErrorFor(code: string, extra?: Partial<ApiErrorShape>): ApiErrorShape {
  const def = programErrorByCode(code);
  if (def) return { code, number: def.number, message: def.message, hint: HINTS[code] ?? GENERIC_HINT, ...extra };
  const a = ANCHOR[code];
  return { code, message: a?.[0] ?? code, hint: a?.[1], ...extra };
}
