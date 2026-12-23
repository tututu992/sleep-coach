// Netlify Serverless 函数：代理 DeepSeek 请求
// 密钥从 Netlify 后台的环境变量 DEEPSEEK_API_KEY 读取，绝不写死在代码里、不进 Git 仓库
// 前端通过 POST /.netlify/functions/chat 调用（见 app.js 的 callDeepSeek）

const DEEPSEEK_URL = "https://api.deepseek.com/chat/completions";
const MODEL = "deepseek-flash";

// 允许跨域（前端与函数同域，但保留宽松配置以防本地调试）
const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
  "Content-Type": "application/json; charset=utf-8",
};

exports.handler = async (event) => {
  // 预检请求
  if (event.httpMethod === "OPTIONS") {
    return { statusCode: 204, headers: CORS_HEADERS, body: "" };
  }

  if (event.httpMethod !== "POST") {
    return {
      statusCode: 405,
      headers: CORS_HEADERS,
      body: JSON.stringify({ error: { message: "仅支持 POST 请求" } }),
    };
  }

  const apiKey = process.env.DEEPSEEK_API_KEY || "";
  if (!apiKey) {
    return {
      statusCode: 500,
      headers: CORS_HEADERS,
      body: JSON.stringify({ error: { message: "服务器未配置 DEEPSEEK_API_KEY 环境变量" } }),
    };
  }

  let messages;
  try {
    messages = JSON.parse(event.body || "{}").messages || [];
  } catch (e) {
    return {
      statusCode: 400,
      headers: CORS_HEADERS,
      body: JSON.stringify({ error: { message: "请求体格式错误" } }),
    };
  }

  if (!Array.isArray(messages) || messages.length === 0) {
    return {
      statusCode: 400,
      headers: CORS_HEADERS,
      body: JSON.stringify({ error: { message: "缺少 messages" } }),
    };
  }

  try {
    const upstream = await fetch(DEEPSEEK_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": "Bearer " + apiKey,
      },
      body: JSON.stringify({
        model: MODEL,
        messages: messages,
        temperature: 0.7,
        stream: false,
      }),
    });

    const data = await upstream.json();
    return {
      statusCode: upstream.status,
      headers: CORS_HEADERS,
      body: JSON.stringify(data),
    };
  } catch (e) {
    return {
      statusCode: 502,
      headers: CORS_HEADERS,
      body: JSON.stringify({ error: { message: "上游请求失败：" + (e && e.message) } }),
    };
  }
};
