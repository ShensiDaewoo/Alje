"""채권 지문 만들기.

지문 = HMAC-SHA256(등록부 비밀키, 정규화한 "적재허가번호|IMO").
이 32바이트가 온체인 채권 계정의 주소 시드가 되므로, 같은 적재허가 건은 누가 올리든 두 번 등록되지 않는다.
허가번호(신청번호)는 세관 코드가 들어간 전국 고유 번호다. 사업자번호는 지문에 넣지 않고 형식만 검사한다.
허가서의 신청업체와 올린 회원이 같은지는 검증자가 원본을 대조할 때 확인한다(verify_document).
(예전에는 사업자번호를 지문에 넣었는데, 그러면 다른 회원이 같은 허가 건을 다른 지문으로 올릴 수 있었다.)

일반 해시가 아니라 비밀키 방식인 이유: 허가번호·IMO·사업자번호는 추측하기 쉬운 값이라
공개 해시로는 대입해서 원문을 알아낼 수 있다. 비밀키는 등록부 운영 측(검증자)만 가진다.

사용:  python3 tools/fingerprint.py <비밀키 hex> <적재허가번호> <IMO> <사업자번호>
       python3 tools/fingerprint.py --vessel <회원 공유 키 hex> <IMO>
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


def fingerprint(key: bytes, permit_no: str, imo: str, biz_no: str) -> bytes:
    return hmac.new(key, normalize(permit_no, imo, biz_no), hashlib.sha256).digest()


def vessel_key(key: bytes, imo: str) -> bytes:
    """선박 계정의 주소 시드. IMO는 100만 가지 남짓이라 일반 해시는 전부 대입해 풀 수 있다.
    회원 공유 키로 만든 HMAC이면 키 없이는 어느 배인지 알 수 없다.
    키는 채권 지문의 키와 다른 것을 써야 한다(한쪽이 새도 다른 쪽은 안전하게)."""
    d = re.sub(r"[^0-9]", "", imo)
    if len(d) != 7 or not imo_valid(int(d)):
        raise ValueError("IMO 번호가 올바르지 않습니다")
    return hmac.new(key, f"VESSEL|{d}".encode(), hashlib.sha256).digest()


if __name__ == "__main__":
    if len(sys.argv) == 4 and sys.argv[1] == "--vessel":
        print(vessel_key(bytes.fromhex(sys.argv[2]), sys.argv[3]).hex())
    elif len(sys.argv) == 5:
        print(fingerprint(bytes.fromhex(sys.argv[1]), *sys.argv[2:5]).hex())
    else:
        sys.exit(__doc__)
