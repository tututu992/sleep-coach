# -*- coding: utf-8 -*-
"""用 Playwright + 系统 Edge 截取睡眠改善教练四个页面（移动端视口）"""
import asyncio, os
from playwright.async_api import async_playwright

BASE = "http://127.0.0.1:8899/index.html"
OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "docs", "screenshots")
os.makedirs(OUT, exist_ok=True)

EDGE = r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"

PAGES = {
    "record": "#/record",
    "trend": "#/trend",
    "analysis": "#/analysis",
    "plan": "#/plan",
}

async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=EDGE, headless=True)
        # 安卓手机竖屏视口（WebView 常见尺寸）
        ctx = await browser.new_context(
            viewport={"width": 390, "height": 844},
            device_scale_factor=2,
            is_mobile=True,
            has_touch=True,
        )
        page = await ctx.new_page()

        # 先访问记录页，等待首次数据加载（含示例数据引导）
        await page.goto(BASE + PAGES["record"], wait_until="networkidle")
        await page.wait_for_timeout(1500)

        for name, hash_path in PAGES.items():
            await page.goto(BASE + hash_path, wait_until="networkidle")
            await page.wait_for_timeout(1200)
            path = os.path.join(OUT, f"{name}.png")
            await page.screenshot(path=path, full_page=True)
            print(f"已截取 {name} -> {path}")

        # 空状态截图：清空数据后截取记录页空态
        await page.goto(BASE + PAGES["record"], wait_until="networkidle")
        await page.wait_for_timeout(800)
        await page.evaluate("localStorage.clear(); location.reload();")
        await page.wait_for_timeout(1800)
        path = os.path.join(OUT, "record-empty.png")
        await page.screenshot(path=path, full_page=True)
        print(f"已截取 record-empty -> {path}")

        await browser.close()

asyncio.run(main())
