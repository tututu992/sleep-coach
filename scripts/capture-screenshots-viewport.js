// 首屏视口截图：固定尺寸（390×844），不用 fullPage，避免长图导致排版崩坏
const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');

const BASE = 'http://127.0.0.1:8899/index.html';
const OUT = path.join(__dirname, '..', 'docs', 'screenshots');
fs.mkdirSync(OUT, { recursive: true });
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';

const PAGES = {
  record: '#/record',
  trend: '#/trend',
  analysis: '#/analysis',
  plan: '#/plan',
};

// 隐藏流星层（实时动画会造成拖尾残影）+ 修复 fixed 背景
const HIDE_METEOR = `
  document.querySelectorAll('.shooting-star').forEach(el => el.style.display = 'none');
  document.body.style.backgroundAttachment = 'scroll';
`;

(async () => {
  const browser = await chromium.launch({ executablePath: EDGE, headless: true });
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
  });
  const page = await ctx.newPage();

  // 1. 清空 + 载入
  await page.goto(BASE + PAGES.record, { waitUntil: 'networkidle' });
  await page.waitForTimeout(1000);
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForTimeout(1500);
  await page.evaluate(HIDE_METEOR);

  // 2. 空状态截图（首屏）
  await page.screenshot({ path: path.join(OUT, 'record-empty.png') });
  console.log('✓ record-empty（空状态）');

  // 3. 填充示例数据
  const fillBtn = page.locator('.seed-fill-btn');
  if (await fillBtn.count() > 0) {
    await fillBtn.click();
  } else {
    await page.evaluate(() => { if (window.SeedData) window.SeedData.fill(); });
  }
  await page.waitForTimeout(2000);
  console.log('✓ 已填充示例数据');

  // 4. 四个页面首屏截图
  for (const [name, hashPath] of Object.entries(PAGES)) {
    await page.goto(BASE + hashPath, { waitUntil: 'networkidle' });
    await page.waitForTimeout(1500);
    await page.evaluate(HIDE_METEOR);
    await page.screenshot({ path: path.join(OUT, `${name}.png`) });
    console.log(`✓ ${name}`);
  }

  // 5. AI 报错场景（趋势页，拦截网络模拟断网）
  await page.goto(BASE + PAGES.trend, { waitUntil: 'networkidle' });
  await page.waitForTimeout(1500);
  await page.evaluate(HIDE_METEOR);
  // 拦截 deepseek 请求模拟断网
  await page.route('**/api.deepseek.com/**', route => route.abort());
  const aiBtn = page.locator('#aiReportBtn');
  if (await aiBtn.count() > 0) {
    await aiBtn.click();
    await page.waitForTimeout(3000);
  }
  await page.screenshot({ path: path.join(OUT, 'trend-ai-error.png') });
  console.log('✓ trend-ai-error（AI 断网报错）');

  await browser.close();
  console.log('全部完成');
})();
