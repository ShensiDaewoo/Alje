const { chromium } = require('playwright'); const fs = require('fs'); const D = __dirname;
(async () => { const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1920, height: 1080 } });
  await p.goto('file://' + D + '/film.html'); await p.evaluate(() => window.ready);
  fs.writeFileSync(D + '/cues.json', JSON.stringify(await p.evaluate(() => ({ dur: DUR, cues: CUES, marks: MARKS })))); await b.close(); })();
