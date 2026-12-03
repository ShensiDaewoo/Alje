// programs/hangjeok/src/errors.rs 에서 오류 표(이름, 번호, 메시지)를 뽑아 src/errors.generated.ts 로 쓴다.
// 번호는 enum 순서 + Anchor의 6000이다. 새 오류는 enum 끝에만 붙으므로 기존 번호는 바뀌지 않는다.
//   npm -w lib run gen        (app/ 에서)
// 이 파일을 고치지 말고 errors.rs 가 바뀌면 다시 돌린다. 시험(test/errors.test.ts)이 표가 낡았는지 본다.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseErrorsRs } from '../src/errors-parse.ts';

const here = dirname(fileURLToPath(import.meta.url));
export const ERRORS_RS = join(here, '..', '..', '..', 'programs', 'hangjeok', 'src', 'errors.rs');
export const OUT = join(here, '..', 'src', 'errors.generated.ts');

export function render(src: string): string {
  const list = parseErrorsRs(src);
  const body = list.map((e) => `  { code: ${JSON.stringify(e.code)}, number: ${e.number}, message: ${JSON.stringify(e.message)} },`).join('\n');
  return `// 자동 생성 파일. 고치지 말 것: app/lib/scripts/gen-errors.ts 가 programs/hangjeok/src/errors.rs 에서 만든다.
export type ProgramErrorDef = { code: string; number: number; message: string };
export const PROGRAM_ERRORS: ProgramErrorDef[] = [
${body}
];
`;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const text = render(readFileSync(ERRORS_RS, 'utf8'));
  let old = '';
  try { old = readFileSync(OUT, 'utf8'); } catch { /* 처음 */ }
  if (old !== text) {
    writeFileSync(OUT, text);
    console.log(`오류 표를 새로 썼다: ${OUT}`);
  } else {
    console.log('오류 표가 최신이다');
  }
}
