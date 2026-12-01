"""채권 지문 만들기.

지문 = HMAC-SHA256(등록부 비밀키, 정규화한 "적재허가번호|IMO|공급자 사업자번호").
이 32바이트가 온체인 채권 계정의 주소 시드가 되므로, 같은 적재허가 건은 두 번 등록되지 않는다.

일반 해시가 아니라 비밀키 방식인 이유: 허가번호·IMO·사업자번호는 추측하기 쉬운 값이라
공개 해시로는 대입해서 원문을 알아낼 수 있다. 비밀키는 등록부 운영 측(검증자)만 가진다.

사용:  python3 tools/fingerprint.py <비밀키 hex> <적재허가번호> <IMO> <사업자번호>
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
    return f"{permit}|{imo_d}|{biz}".encode()


def imo_valid(imo: int) -> bool:
    """온체인 logic::imo_valid와 같은 규칙."""
    s = f"{imo:07d}"
    if len(s) != 7:
        return False
    return sum(int(c) * w for c, w in zip(s[:6], range(7, 1, -1))) % 10 == int(s[6])


def fingerprint(key: bytes, permit_no: str, imo: str, biz_no: str) -> bytes:
    return hmac.new(key, normalize(permit_no, imo, biz_no), hashlib.sha256).digest()


if __name__ == "__main__":
    if len(sys.argv) != 5:
        sys.exit(__doc__)
    print(fingerprint(bytes.fromhex(sys.argv[1]), *sys.argv[2:5]).hex())
