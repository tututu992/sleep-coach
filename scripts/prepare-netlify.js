// Netlify 构建脚本：部署前把含 Key 的 config.js 替换为「空 Key 安全版」
// 原因：网页版走 /.netlify/functions/chat 代理（Key 在 Netlify 环境变量），
//       前端不需要、也不应携带 Key。本地 sleep-coach/config.js 里的 Key 仅供 APK 打包使用。
const fs = require("fs");
const path = require("path");

const target = path.join(__dirname, "..", "sleep-coach", "config.js");
const safeContent = [
  "// 网页版配置：API Key 由后端代理（/.netlify/functions/chat）持有，前端不携带密钥",
  "// 本地 APK 打包时才会在此文件放入 Key（见 scripts 目录说明）",
  'window.__AI_API_KEY__ = "";',
  "",
].join("\n");

fs.writeFileSync(target, safeContent, "utf8");
console.log("✓ 已生成安全版 config.js（不含 Key），供 Netlify 静态发布");
