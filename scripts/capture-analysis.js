const { chromium } = require('playwright');
const path = require('path');
const BASE = 'http://127.0.0.1:8899/index.html';
const OUT = path.join(__dirname, '..', 'docs', 'screenshots');
const EDGE = 'C://Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
(async () => {
  const browser = await chromium.launch({ executablePath: EDGE, headless: true });
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  await page.goto(BASE + '#/analysis', { waitUntil: 'networkidle' });
  await page.waitForTimeout(2500);
  // 移除可能的 toast / 遮罩元素
  await page.evaluate(() => {
    document.querySelectorAll('.toast, .confirm-mask, .loading-mask, .modal-mask').forEach(el => el.remove());
  });
  await page.waitForTimeout(500);
  await page.screenshot({ path: path.join(OUT, 'analysis.png'), fullPage: true });
  console.log('重新截取 analysis');
  await browser.close();
})();
