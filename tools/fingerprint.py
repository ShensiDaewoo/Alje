"""허가 지문과 채권 지문 만들기.

허가 지문 = HMAC-SHA256(등록부 비밀키, 정규화한 "적재허가번호|IMO").
채권 지문 = SHA-256(허가 지문 ‖ 줄 번호(리틀엔디언 2바이트)).
허가 지문은 온체인 허가 건 계정의, 채권 지문은 채권 계정의 주소 시드다. 허가서 한 장에 발주 회사가 다른 품목이
함께 적힐 수 있으므로 채권은 (허가 건, 줄)마다 하나다. 같은 허가 건의 같은 줄은 누가 올리든 두 번 등록되지 않고,
한 허가 건에 붙은 채권의 액면 합은 허가서 금액합계를 넘지 못한다(프로그램이 검사한다).
채권 지문에는 비밀키가 들어가지 않는다. 프로그램이 허가 지문과 줄 번호에서 같은 값을 다시 계산해 대조한다.
허가번호(신청번호)는 세관 코드가 들어간 전국 고유 번호다. 사업자번호는 지문에 넣지 않고 형식만 검사한다.
허가서의 신청업체와 올린 회원이 같은지는 매입 금융회사의 심사 담당이 원본을 대조할 때 확인한다(verify_document).
(예전에는 사업자번호를 지문에 넣었는데, 그러면 다른 회원이 같은 허가 건을 다른 지문으로 올릴 수 있었다.)

일반 해시가 아니라 비밀키 방식인 이유: 허가번호·IMO·사업자번호는 추측하기 쉬운 값이라
공개 해시로는 대입해서 원문을 알아낼 수 있다. 비밀키는 매입 금융회사가 가진다(공급업체는 갖지 않는다).
허가 지문은 매입 금융회사가 원본 허가서의 허가번호와 IMO로 계산해 공급업체에 건네거나,
공급업체가 낸 값을 같은 방식으로 다시 계산해 대조한다.

사용:  python3 tools/fingerprint.py <비밀키 hex> <적재허가번호> <IMO> <사업자번호> [줄 번호 ...]
         (허가 지문을 찍고, 줄 번호를 주면 줄마다 채권 지문을 찍는다)
       python3 tools/fingerprint.py --vessel <회원 공유 키 hex> <IMO>
       python3 tools/fingerprint.py --debtor --role financier <매입 금융회사 키 hex> <발주 회사 사업자번호>
         (발주 회사 지문. 7회차 추가 설정 debtor_key_by_financier 에서는 매입 금융회사만 만들어 set_debtor_key 로 넣는다.
          업체는 이 키를 갖지 않는다. --role financier 없이 부르면 거절한다. 앱 서버는 같은 계산을
          .data/keys/financier-hmac.key 로 매입 금융회사 역할 경로에서만 한다)
"""
import hashlib
import hmac
import re
import sys


def normalize(permit_no: str, imo: str, biz_no: str) -> bytes:
    """표기 차이(공백, 하이픈, 대소문자, 'IMO' 접두어)로 다른 지문이 나오지 않게 한다."""
    permit = re.sub(r"[^0-9A-Z]", "", permit_no.upper())
    imo_d = re.sub(r"[^0-9]", "", imo)
    biz = re.sub(r"[^0-9]", "", biz_no)
    if not permit:
        raise ValueError("적재허가번호가 비어 있습니다")
    if len(imo_d) != 7 or not imo_valid(int(imo_d)):
        raise ValueError("IMO 번호가 올바르지 않습니다")
    if len(biz) != 10:
        raise ValueError("사업자번호는 숫자 10자리여야 합니다")
    return f"{permit}|{imo_d}".encode()


def imo_valid(imo: int) -> bool:
    """온체인 logic::imo_valid와 같은 규칙."""
    s = f"{imo:07d}"
    if len(s) != 7:
        return False
    return sum(int(c) * w for c, w in zip(s[:6], range(7, 1, -1))) % 10 == int(s[6])


def permit_key(key: bytes, permit_no: str, imo: str, biz_no: str) -> bytes:
    """허가 지문. 온체인 허가 건 계정(Permit)의 주소 시드."""
    return hmac.new(key, normalize(permit_no, imo, biz_no), hashlib.sha256).digest()


def note_fingerprint(permit: bytes, line: int) -> bytes:
    """채권 지문. 온체인 logic::note_fingerprint와 같은 계산이다."""
    if len(permit) != 32:
        raise ValueError("허가 지문은 32바이트여야 합니다")
    if not 0 <= line <= 0xFFFF:
        raise ValueError("줄 번호는 0~65535여야 합니다")
    return hashlib.sha256(permit + line.to_bytes(2, "little")).digest()


def vessel_key(key: bytes, imo: str) -> bytes:
    """선박 계정의 주소 시드. IMO는 100만 가지 남짓이라 일반 해시는 전부 대입해 풀 수 있다.
    회원 공유 키로 만든 HMAC이면 키 없이는 어느 배인지 알 수 없다.
    키는 채권 지문의 키와 다른 것을 써야 한다(한쪽이 새도 다른 쪽은 안전하게)."""
    d = re.sub(r"[^0-9]", "", imo)
    if len(d) != 7 or not imo_valid(int(d)):
        raise ValueError("IMO 번호가 올바르지 않습니다")
    return hmac.new(key, f"VESSEL|{d}".encode(), hashlib.sha256).digest()


def debtor_key(key: bytes, company_no: str) -> bytes:
    """발주 회사 지문(채무자 그룹 시드). app/lib 의 groupKey 와 같은 계산: HMAC(키, "GROUP|사업자번호").
    사업자번호는 10자리라 일반 해시는 대입해 풀린다. 키는 매입 금융회사가 쥔다(G-013)."""
    c = company_no.strip()
    if not c:
        raise ValueError("발주 회사 사업자번호가 비어 있습니다")
    return hmac.new(key, f"GROUP|{c}".encode(), hashlib.sha256).digest()


if __name__ == "__main__":
    if len(sys.argv) >= 2 and sys.argv[1] == "--debtor":
        if sys.argv[2:4] != ["--role", "financier"] or len(sys.argv) != 6:
            sys.exit("발주 회사 지문은 매입 금융회사만 만듭니다: --debtor --role financier <키 hex> <사업자번호>")
        print(debtor_key(bytes.fromhex(sys.argv[4]), sys.argv[5]).hex())
    elif len(sys.argv) == 4 and sys.argv[1] == "--vessel":
        print(vessel_key(bytes.fromhex(sys.argv[2]), sys.argv[3]).hex())
    elif len(sys.argv) >= 5 and not sys.argv[1].startswith("--"):
        pk = permit_key(bytes.fromhex(sys.argv[1]), *sys.argv[2:5])
        print(pk.hex())
        for line in sys.argv[5:]:
            print(f"{int(line)} {note_fingerprint(pk, int(line)).hex()}")
    else:
        sys.exit(__doc__)
