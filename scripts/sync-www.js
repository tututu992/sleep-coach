// 同步脚本：把 sleep-coach 前端源文件复制到 www/（Capacitor 打包目录）
const fs = require("fs");
const path = require("path");

const SRC = path.join(__dirname, "..", "sleep-coach");
const DST = path.join(__dirname, "..", "www");

const files = [
  "index.html",
  "style.css",
  "app.js",
  "manifest.json",
  "icon.svg",
  "icon-192.png",
  "icon-512.png",
  "sw.js",
];

fs.mkdirSync(DST, { recursive: true });

for (const f of files) {
  const from = path.join(SRC, f);
  const to = path.join(DST, f);
  if (fs.existsSync(from)) {
    fs.copyFileSync(from, to);
    console.log("✓", f);
  } else {
    console.warn("✗ 缺失:", f);
  }
}
console.log("同步完成 →", DST);
