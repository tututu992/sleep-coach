// 完整截图脚本：填充示例数据 + 隐藏流星特效 + 截取全部场景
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

// 隐藏流星层 + 修复 fixed 背景在 fullPage 截图时的拼接问题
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
  await page.evaluate(() => { localStorage.clear(); });
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForTimeout(1500);

  // 2. 空状态截图
  await page.evaluate(HIDE_METEOR);
  await page.screenshot({ path: path.join(OUT, 'record-empty.png'), fullPage: true });
  console.log('✓ record-empty（空状态+引导）');

  // 3. 填充示例数据
  const fillBtn = page.locator('.seed-fill-btn');
  if (await fillBtn.count() > 0) {
    await fillBtn.click();
  } else {
    await page.evaluate(() => { if (window.SeedData) window.SeedData.fill(); });
  }
  await page.waitForTimeout(2000);
  console.log('✓ 已填充示例数据');

  // 4. 四个页面（有数据）
  for (const [name, hashPath] of Object.entries(PAGES)) {
    await page.goto(BASE + hashPath, { waitUntil: 'networkidle' });
    await page.waitForTimeout(1500);
    await page.evaluate(HIDE_METEOR);
    await page.waitForTimeout(300);
    await page.screenshot({ path: path.join(OUT, `${name}.png`), fullPage: true });
    console.log('✓', name);
  }

  await browser.close();
  console.log('完成');
})();
