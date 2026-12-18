// 补充：截取 AI 报错场景（模拟断网）
const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');

const BASE = 'http://127.0.0.1:8899/index.html';
const OUT = path.join(__dirname, '..', 'docs', 'screenshots');
fs.mkdirSync(OUT, { recursive: true });
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';

(async () => {
  const browser = await chromium.launch({ executablePath: EDGE, headless: true });
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
  });
  const page = await ctx.newPage();

  // 访问趋势页，确保有示例数据（先填充）
  await page.goto(BASE + '#/trend', { waitUntil: 'networkidle' });
  await page.waitForTimeout(1000);
  // 确保有数据：若无则填充
  const hasData = await page.evaluate(() => {
    try { return JSON.parse(localStorage.getItem('sleepCoach.records') || '[]').length > 0; } catch (e) { return false; }
  });
  if (!hasData) {
    await page.evaluate(() => { if (window.SeedData) window.SeedData.fill(); });
    await page.waitForTimeout(1500);
  }

  // 拦截 DeepSeek 请求模拟断网
  await page.route('**/*', (route) => {
    const url = route.request().url();
    if (url.includes('deepseek')) return route.abort('failed');
    return route.continue();
  });

  // 点击 AI 周报按钮
  await page.click('#aiReportBtn');
  await page.waitForTimeout(5000);

  await page.screenshot({ path: path.join(OUT, 'trend-ai-error.png'), fullPage: true });
  console.log('截取 trend-ai-error（AI 报错场景）');

  await browser.close();
})();
