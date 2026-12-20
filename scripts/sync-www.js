// 同步脚本：把 sleep-coach 前端源文件 + shared 共享模块复制到 www/（Capacitor 打包目录）
const fs = require("fs");
const path = require("path");

const SRC = path.join(__dirname, "..", "sleep-coach");
const SHARED = path.join(__dirname, "..", "shared");
const DST = path.join(__dirname, "..", "www");

const files = [
  "index.html",
  "style.css",
  "app.js",
  "config.js",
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

// 同步 shared 共享模块到 sleep-coach/shared 和 www/shared（两处保持一致）
function syncShared(target) {
  const dir = path.join(target, "shared");
  fs.mkdirSync(dir, { recursive: true });
  for (const f of fs.readdirSync(SHARED)) {
    const from = path.join(SHARED, f);
    const to = path.join(dir, f);
    if (fs.statSync(from).isFile()) {
      fs.copyFileSync(from, to);
      console.log("✓ shared/" + f + " → " + path.relative(path.join(__dirname, ".."), dir));
    }
  }
}
syncShared(SRC);
syncShared(DST);
console.log("同步完成 →", DST);

