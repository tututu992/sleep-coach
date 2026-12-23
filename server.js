// 睡眠改善教练 —— 后端代理
// 作用：
//   1. 托管 sleep-coach 前端静态文件
//   2. 提供 /api/chat 接口，代理转发到 DeepSeek，密钥只在服务器端（环境变量），不暴露给浏览器
const http = require("http");
const fs = require("fs");
const path = require("path");

// 轻量 .env 加载：若项目根目录存在 .env，读取 KEY=VALUE 注入 process.env（不覆盖已存在的环境变量）
// 这样部署时无需额外配置环境变量注入，密钥随 .env 一起上传到沙箱，且 .env 已在 .gitignore 中不会进仓库
(function loadEnv() {
  const envPath = path.join(__dirname, ".env");
  if (!fs.existsSync(envPath)) return;
  const lines = fs.readFileSync(envPath, "utf8").split(/\r?\n/);
  for (const line of lines) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (!m) continue;
    const key = m[1];
    const val = m[2].replace(/^["']|["']$/g, ""); // 去掉首尾引号
    if (process.env[key] === undefined) process.env[key] = val;
  }
})();

// DeepSeek 密钥从环境变量读取，绝不写死在代码里
const DEEPSEEK_API_KEY = process.env.DEEPSEEK_API_KEY || "";
const DEEPSEEK_URL = "https://api.deepseek.com/chat/completions";
const MODEL = "deepseek-flash";

const PORT = process.env.PORT || 8120;
const STATIC_DIR = path.join(__dirname, "sleep-coach");

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".webmanifest": "application/manifest+json",
  ".ico": "image/x-icon",
};

const server = http.createServer((req, res) => {
  // ---------- AI 代理接口 ----------
  if (req.method === "POST" && req.url.split("?")[0] === "/api/chat") {
    if (!DEEPSEEK_API_KEY) {
      res.writeHead(500, { "Content-Type": "application/json; charset=utf-8" });
      return res.end(JSON.stringify({ error: { message: "服务器未配置 DEEPSEEK_API_KEY 环境变量" } }));
    }

    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
      if (body.length > 1e6) req.destroy(); // 防御：请求体过大直接断开
    });
    req.on("end", async () => {
      let messages;
      try {
        messages = JSON.parse(body || "{}").messages || [];
      } catch (e) {
        res.writeHead(400, { "Content-Type": "application/json; charset=utf-8" });
        return res.end(JSON.stringify({ error: { message: "请求体格式错误" } }));
      }

      if (!Array.isArray(messages) || messages.length === 0) {
        res.writeHead(400, { "Content-Type": "application/json; charset=utf-8" });
        return res.end(JSON.stringify({ error: { message: "缺少 messages" } }));
      }

      try {
        const upstream = await fetch(DEEPSEEK_URL, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Authorization": "Bearer " + DEEPSEEK_API_KEY,
          },
          body: JSON.stringify({
            model: MODEL,
            messages: messages, // 只透传消息内容，其余参数由后端固定
            temperature: 0.7,
            stream: false,
          }),
        });

        const data = await upstream.json();
        res.writeHead(upstream.status, { "Content-Type": "application/json; charset=utf-8" });
        res.end(JSON.stringify(data));
      } catch (e) {
        res.writeHead(502, { "Content-Type": "application/json; charset=utf-8" });
        res.end(JSON.stringify({ error: { message: "上游请求失败：" + (e && e.message) } }));
      }
    });
    return;
  }

  // ---------- 静态文件托管 ----------
  let urlPath = decodeURIComponent(req.url.split("?")[0]);
  if (urlPath === "/") urlPath = "/index.html";

  const filePath = path.normalize(path.join(STATIC_DIR, urlPath));
  if (!filePath.startsWith(STATIC_DIR)) {
    res.writeHead(403);
    return res.end("Forbidden");
  }

  fs.readFile(filePath, (err, content) => {
    if (err) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      return res.end("Not Found");
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, { "Content-Type": MIME[ext] || "application/octet-stream" });
    res.end(content);
  });
});

server.listen(PORT, "0.0.0.0", () => {
  console.log("睡眠改善教练已启动：http://0.0.0.0:" + PORT);
  if (!DEEPSEEK_API_KEY) {
    console.warn("⚠️  未检测到 DEEPSEEK_API_KEY 环境变量，AI 分析暂不可用。");
  }
});
