// Chrome Web Store small promo tile (440x280). Run: pnpm promo (writes store/promo-440x280.png)
import { chromium } from 'playwright';
import { readFileSync } from 'node:fs';

const icon = readFileSync(new URL('../extension/icons/icon128.png', import.meta.url)).toString('base64');
const out = new URL('../store/promo-440x280.png', import.meta.url).pathname;

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 440, height: 280 } });
await page.setContent(`
  <body style="margin:0;width:440px;height:280px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;
    background:linear-gradient(135deg,#0a84ff,#5e5ce6);color:#fff;
    font-family:-apple-system,BlinkMacSystemFont,'Segoe UI Variable','Segoe UI',Roboto,Arial,sans-serif">
    <img src="data:image/png;base64,${icon}" width="84" height="84" style="border-radius:20px;box-shadow:0 8px 24px rgba(0,0,0,.25)">
    <div style="font-size:34px;font-weight:700;letter-spacing:-.02em">WordKeep</div>
    <div style="font-size:16px;opacity:.92">Translate as you read. Keep the words.</div>
  </body>`);
await page.screenshot({ path: out });
await browser.close();
console.log('wrote', out);
