import { dataUrlBytes, sha256Hex } from './sha256';

/** 올릴 파일: 사진이면 긴 변 1600px JPEG로 줄인다(메타데이터도 빠진다). 해시는 실제로 보내는 바이트로 계산한다 */
export async function readFileForUpload(f: File): Promise<{ dataUrl: string; sha256: string; bytes: number }> {
  if (f.type.startsWith('image/')) {
    try {
      const bmp = await createImageBitmap(f);
      const k = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
      const cv = document.createElement('canvas');
      cv.width = Math.round(bmp.width * k); cv.height = Math.round(bmp.height * k);
      cv.getContext('2d')!.drawImage(bmp, 0, 0, cv.width, cv.height);
      const dataUrl = cv.toDataURL('image/jpeg', 0.85);
      const bytes = dataUrlBytes(dataUrl);
      return { dataUrl, sha256: await sha256Hex(bytes), bytes: bytes.length };
    } catch { /* 아래로 */ }
  }
  const buf = new Uint8Array(await f.arrayBuffer());
  const sha256 = await sha256Hex(buf);
  if (buf.length > 3_000_000) return { dataUrl: '', sha256, bytes: buf.length };
  const dataUrl = await new Promise<string>((res) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.readAsDataURL(f); });
  return { dataUrl, sha256, bytes: buf.length };
}
