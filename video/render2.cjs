// node render.cjs sheet            대표 장면 몇 장만 찍는다(check/)
// node render.cjs full [fps]       모든 프레임을 찍고 mp4 로 묶는다
const { chromium } = require('playwright');
const fs = require('fs'); const path = require('path'); const { execFileSync } = require('child_process');
const D = __dirname; const mode = process.argv[2] || 'sheet'; const FPS = Number(process.argv[3] || 30);
const meta = JSON.parse(fs.readFileSync(D + '/caps/meta.json', 'utf8'));
const imgs = {}; if (fs.existsSync(D + '/img')) for (const f of fs.readdirSync(D + '/img')) { const m = f.match(/^(\d\d)\.(jpg|jpeg|png|webp)$/i); if (m) imgs[m[1]] = 'img/' + f; }
const cred = fs.existsSync(D + '/img/credits.json') ? JSON.parse(fs.readFileSync(D + '/img/credits.json', 'utf8')) : {};
fs.writeFileSync(D + '/data.js', `window.META=${JSON.stringify(meta)};window.IMGS=${JSON.stringify(imgs)};window.CRED=${JSON.stringify(cred)};`);
const open = async (b) => { const p = await b.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 }); p.on('pageerror', (e) => console.log('PAGEERROR', e.message));
  await p.goto('file://' + D + '/' + (process.env.FILM || 'film') + '.html'); await p.evaluate(() => window.ready); return p; };
(async () => {
  const b = await chromium.launch();
  if (mode === 'sheet') {
    const out = D + '/check/'; fs.rmSync(out, { recursive: true, force: true }); fs.mkdirSync(out);
    const p = await open(b); const ts = (process.argv[3] ? process.argv[3].split(',').map(Number)
      : [1, 3, 5, 7, 10, 12.5, 16, 21, 26, 31, 36, 38.5, 42, 47, 52, 56.5, 58.3, 62, 64.6, 67, 69.5, 73.8, 76.8, 80, 84, 88.5, 92.6, 95, 97.8, 101, 108.6, 115, 120, 125, 132.4, 135.6, 139, 143.6, 146.6, 150.4, 155, 160, 167]);
    for (const t of ts) { await p.evaluate((x) => seek(x), t); await p.screenshot({ path: out + String(Math.round(t * 10)).padStart(5, '0') + '.jpg', type: 'jpeg', quality: 80 }); }
    console.log('찍음', ts.length);
  } else {
    // node render.cjs part 30 98.4,106.6 163,171   이미 찍은 프레임 가운데 그 구간만 다시 찍는다
    const out = D + '/frames/'; const part = mode === 'part'; if (!part) { fs.rmSync(out, { recursive: true, force: true }); fs.mkdirSync(out); }
    const N = 4; const p0 = await open(b); const dur = await p0.evaluate(() => DUR);
    fs.writeFileSync(D + '/cues.json', JSON.stringify(await p0.evaluate(() => ({ dur: DUR, cues: CUES, marks: MARKS })))); const total = Math.round(dur * FPS); await p0.close();
    const spans = process.argv.slice(4).map((s) => s.split(',').map(Number)); const want = (i) => !part || spans.some(([a, z]) => i / FPS >= a - 0.05 && i / FPS <= z + 0.05);
    const t0 = Date.now();
    await Promise.all(Array.from({ length: N }, async (_, w) => { const p = await open(b);
      for (let i = w; i < total; i += N) { if (!want(i)) continue; await p.evaluate((x) => seek(x), i / FPS); await p.screenshot({ path: out + String(i).padStart(5, '0') + '.jpg', type: 'jpeg', quality: 92 });
        if (w === 0 && i % 600 === 0) console.log(i, '/', total, ((Date.now() - t0) / 1000).toFixed(0) + 's'); } }));
    console.log('프레임', total);
    execFileSync('python3', [D + '/' + (process.env.SOUND || 'sound.py')], { stdio: 'inherit' });
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-framerate', String(FPS), '-i', out + '%05d.jpg', '-i', D + '/sound.wav', '-c:v', 'libx264', '-preset', 'medium', '-crf', '18', '-pix_fmt', 'yuv420p', '-af', 'loudnorm=I=-18:TP=-2:LRA=11', '-ar', '48000', '-c:a', 'aac', '-b:a', '192k', '-shortest', '-movflags', '+faststart', D + '/' + (process.env.OUT || 'alje-demo') + '.mp4'], { stdio: 'inherit' });
    console.log('묶음', D + '/' + (process.env.OUT || 'alje-demo') + '.mp4');
  }
  await b.close();
})().catch((e) => { console.error('FAIL', e.message.split('\n').slice(0, 6).join('\n')); process.exit(1); });
