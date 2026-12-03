// 서버만 띄운다(검증기 포함). app/ 에서는 npm run dev · npm start 를 쓴다(run.ts).
import { createApp } from './app.ts';
import { loadConfig } from './config.ts';

const app = createApp(loadConfig(), { serveWeb: true });
const stop = async () => { await app.stop().catch(() => {}); process.exit(0); };
process.on('SIGINT', () => void stop());
process.on('SIGTERM', () => void stop());
app.start().catch((e) => { console.error(e); process.exit(1); });
