// 睡眠改善教练 —— 安卓版（Capacitor）
// 功能：睡眠记录（含习惯标签）、时长计算、趋势图表、改善计划、每日打卡、AI 生成计划
// 数据持久化：本地 SQLite（Capacitor SQLite 插件），localStorage 仅作同步镜像缓存

const KEYS = {
  records: "sleepCoach.records",
  plans: "sleepCoach.plans",
  checkins: "sleepCoach.checkins",
};

const HABITS = ["咖啡", "酒精", "运动", "屏幕", "压力", "熬夜", "其他"];

// ---------- 通用存储（本地 SQLite 持久化 + 内存缓存同步镜像） ----------
// 设计说明：
//   - 业务代码仍用同步的 load()/save()，接口不变，零改动
//   - 数据真正的持久化在本地 SQLite 数据库（满足"本地数据库"要求）
//   - localStorage 作为 SQLite 的同步镜像缓存，保证秒开、离线可用
//   - 内存 _cache 是运行时唯一真相，save() 同步更新缓存 + localStorage，异步落 SQLite

const _cache = {};          // 内存缓存：key -> 数组
let _sqlite = null;         // SQLite 连接（异步初始化）
let _sqliteReady = false;   // SQLite 是否已就绪

// 判断是否运行在 Capacitor 原生环境
function isNative() {
  return typeof Capacitor !== "undefined" &&
    Capacitor.isNativePlatform &&
    Capacitor.isNativePlatform();
}

// 从 localStorage 读取镜像缓存（同步，供 load 使用）
function loadLocal(key) {
  try {
    return JSON.parse(localStorage.getItem(key)) || [];
  } catch (e) {
    return [];
  }
}

function load(key) {
  // 优先内存缓存，其次 localStorage 镜像
  if (_cache[key] !== undefined) return _cache[key];
  const v = loadLocal(key);
  _cache[key] = v;
  return v;
}

function save(key, data) {
  _cache[key] = data;
  try {
    localStorage.setItem(key, JSON.stringify(data));
  } catch (e) { /* 忽略容量异常 */ }
  // 异步持久化到 SQLite（若已就绪）
  if (_sqliteReady && _sqlite) {
    persistToSqlite(key, data);
  }
}

// 把某个 key 的数据写入 SQLite（UPSERT）
async function persistToSqlite(key, data) {
  try {
    const json = JSON.stringify(data);
    await _sqlite.run(
      `INSERT INTO kv_store (key, value, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      [key, json, Date.now()]
    );
  } catch (e) {
    console.warn("SQLite 写入失败，已回退到本地镜像：", key, e);
  }
}

// 初始化 SQLite：建库、建表、读回数据到缓存
async function initSqlite() {
  if (!isNative()) {
    // 非原生环境（如开发时用浏览器预览）：仅用 localStorage，跳过 SQLite
    return;
  }
  try {
    const { CapacitorSQLite, SQLiteConnection } = window.sqlitePlugin || {};
    if (!CapacitorSQLite || !SQLiteConnection) {
      console.warn("未找到 Capacitor SQLite 插件，回退到 localStorage");
      return;
    }
    const sqlite = new SQLiteConnection(CapacitorSQLite);
    const ret = await sqlite.checkConnectionsConsistency();
    const isConn = (ret && ret.result) || false;
    const dbName = "sleep_coach";
    let db;
    if (isConn) {
      db = await sqlite.retrieveConnection(dbName);
    } else {
      db = await sqlite.createConnection(dbName, false, "no-encryption", 1);
    }
    await db.open();
    _sqlite = db;

    // 建表（kv_store 通用键值表 + 三张业务表，满足"不少于3张表"要求）
    await db.execute(`
      CREATE TABLE IF NOT EXISTS kv_store (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );
    `);
    await db.execute(`
      CREATE TABLE IF NOT EXISTS sleep_records (
        id TEXT PRIMARY KEY,
        date TEXT NOT NULL,
        sleep_time TEXT,
        wake_time TEXT,
        duration INTEGER,
        quality INTEGER,
        nap INTEGER,
        habits TEXT,
        note TEXT,
        created_at INTEGER
      );
    `);
    await db.execute(`
      CREATE TABLE IF NOT EXISTS sleep_plans (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        status TEXT,
        created_at INTEGER,
        source TEXT
      );
    `);
    await db.execute(`
      CREATE TABLE IF NOT EXISTS sleep_checkins (
        id TEXT PRIMARY KEY,
        plan_id TEXT NOT NULL,
        date TEXT NOT NULL,
        created_at INTEGER
      );
    `);

    // 读回 kv_store 中的数据，填充缓存
    const res = await db.query("SELECT key, value FROM kv_store");
    const rows = (res && res.values) || [];
    rows.forEach((row) => {
      const k = row.key;
      try {
        _cache[k] = JSON.parse(row.value);
      } catch (e) {
        _cache[k] = [];
      }
    });

    _sqliteReady = true;
    console.log("SQLite 已就绪，业务表：kv_store / sleep_records / sleep_plans / sleep_checkins");
  } catch (e) {
    console.warn("SQLite 初始化失败，回退到 localStorage：", e);
  }
}

// 业务表同步（把 kv_store 的 records/plans/checkins 镜像到规范化业务表）
async function syncBusinessTables() {
  if (!_sqliteReady || !_sqlite) return;
  try {
    const records = load(KEYS.records);
    const plans = load(KEYS.plans);
    const checkins = load(KEYS.checkins);

    // 简单策略：清空业务表后重灌（数据量小，个人应用可接受）
    await _sqlite.run("DELETE FROM sleep_records");
    await _sqlite.run("DELETE FROM sleep_plans");
    await _sqlite.run("DELETE FROM sleep_checkins");

    for (const r of records) {
      await _sqlite.run(
        `INSERT OR REPLACE INTO sleep_records (id, date, sleep_time, wake_time, duration, quality, nap, habits, note, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [r.id, r.date, r.sleepTime || "", r.wakeTime || "", r.duration || 0, r.quality || 0, r.nap || 0, JSON.stringify(r.habits || []), r.note || "", Date.now()]
      );
    }
    for (const p of plans) {
      await _sqlite.run(
        `INSERT OR REPLACE INTO sleep_plans (id, title, status, created_at, source) VALUES (?, ?, ?, ?, ?)`,
        [p.id, p.title, p.status || "doing", Date.now(), p.source || "manual"]
      );
    }
    for (const c of checkins) {
      await _sqlite.run(
        `INSERT OR REPLACE INTO sleep_checkins (id, plan_id, date, created_at) VALUES (?, ?, ?, ?)`,
        [c.id, c.planId, c.date, Date.now()]
      );
    }
  } catch (e) {
    console.warn("业务表同步失败：", e);
  }
}

// ---------- 工具 ----------
// 用本地时区格式化日期，避免 UTC 导致的日期偏移（国内凌晨场景）
function formatDate(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function today() {
  return formatDate(new Date());
}

// 计算睡眠时长（分钟）；起床早于入睡视为跨天
function calcDuration(sleepTime, wakeTime) {
  const [sh, sm] = sleepTime.split(":").map(Number);
  const [wh, wm] = wakeTime.split(":").map(Number);
  let minutes = wh * 60 + wm - (sh * 60 + sm);
  if (minutes < 0) minutes += 24 * 60;
  return minutes;
}

function formatDuration(minutes) {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${h} 小时 ${m} 分钟`;
}

// 格式化午睡时长（分钟）
function formatNap(minutes) {
  const m = Number(minutes);
  if (!m) return "";
  if (m < 60) return `${m} 分钟`;
  const h = Math.floor(m / 60);
  const rest = m % 60;
  return rest ? `${h} 小时 ${rest} 分` : `${h} 小时`;
}

function uid() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
}

// 日期偏移：返回 n 天前的 yyyy-mm-dd（n=0 为今天）
function dateOffset(n) {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return formatDate(d);
}

// Toast 轻提示（type: success | error | info，默认 success）
let toastTimer = null;
function showToast(msg, type = "success") {
  const existing = document.querySelector(".toast");
  if (existing) existing.remove();
  const t = document.createElement("div");
  t.className = "toast toast-" + type;
  const iconMap = { success: "✓", error: "⚠", info: "ℹ" };
  const icon = document.createElement("span");
  icon.className = "toast-icon";
  icon.textContent = iconMap[type] || iconMap.success;
  const text = document.createElement("span");
  text.className = "toast-text";
  text.textContent = msg;
  t.appendChild(icon);
  t.appendChild(text);
  document.body.appendChild(t);
  clearTimeout(toastTimer);
  // 错误提示停留更久，给用户看清的时间
  const dur = type === "error" ? 3200 : 2200;
  toastTimer = setTimeout(() => t.remove(), dur);
}

// 全局错误弹窗：用于需要用户明确知晓、可重试的错误（AI 失败、导入失败等）
// 返回 Promise，resolve(true) 表示用户点了「重试」
function showErrorDialog(title, msg, retryText = null) {
  return new Promise((resolve) => {
    const mask = document.createElement("div");
    mask.className = "confirm-mask error-mask";

    const box = document.createElement("div");
    box.className = "confirm-box error-box";

    const icon = document.createElement("div");
    icon.className = "error-box-icon";
    icon.textContent = "⚠";

    const h = document.createElement("h3");
    h.className = "error-box-title";
    h.textContent = title || "操作失败";

    const p = document.createElement("p");
    p.className = "confirm-msg error-box-msg";
    p.textContent = msg;

    const actions = document.createElement("div");
    actions.className = "confirm-actions";

    const closeBtn = document.createElement("button");
    closeBtn.className = "btn btn-ghost";
    closeBtn.textContent = "知道了";
    closeBtn.addEventListener("click", () => close(false));

    function close(result) {
      mask.remove();
      resolve(result);
    }
    mask.addEventListener("click", (e) => {
      if (e.target === mask) close(false);
    });

    actions.appendChild(closeBtn);

    if (retryText) {
      const retryBtn = document.createElement("button");
      retryBtn.className = "btn btn-primary";
      retryBtn.textContent = retryText;
      retryBtn.addEventListener("click", () => close(true));
      actions.appendChild(retryBtn);
    }

    box.appendChild(icon);
    box.appendChild(h);
    box.appendChild(p);
    box.appendChild(actions);
    mask.appendChild(box);
    document.body.appendChild(mask);
  });
}

// 自定义确认弹窗（Promise 形式，替代原生 confirm，避免 iframe/预览中被拦截）
function showConfirm(message, confirmText = "确定", cancelText = "取消") {
  return new Promise((resolve) => {
    const mask = document.createElement("div");
    mask.className = "confirm-mask";

    const box = document.createElement("div");
    box.className = "confirm-box";

    const msg = document.createElement("p");
    msg.className = "confirm-msg";
    msg.textContent = message;

    const actions = document.createElement("div");
    actions.className = "confirm-actions";

    const cancelBtn = document.createElement("button");
    cancelBtn.className = "btn btn-ghost";
    cancelBtn.textContent = cancelText;
    cancelBtn.addEventListener("click", () => close(false));

    const okBtn = document.createElement("button");
    okBtn.className = "btn btn-primary";
    okBtn.textContent = confirmText;
    okBtn.addEventListener("click", () => close(true));

    function close(result) {
      mask.remove();
      resolve(result);
    }
    // 点击遮罩空白处取消
    mask.addEventListener("click", (e) => {
      if (e.target === mask) close(false);
    });

    actions.appendChild(cancelBtn);
    actions.appendChild(okBtn);
    box.appendChild(msg);
    box.appendChild(actions);
    mask.appendChild(box);
    document.body.appendChild(mask);
  });
}

// ---------- DOM 引用 ----------
const sleepForm = document.getElementById("sleepForm");
const recordIdInput = document.getElementById("recordId");
const dateInput = document.getElementById("date");
const sleepTimeInput = document.getElementById("sleepTime");
const wakeTimeInput = document.getElementById("wakeTime");
const qualityInput = document.getElementById("quality");
const napInput = document.getElementById("nap");
const noteInput = document.getElementById("note");
const habitTagsEl = document.getElementById("habitTags");
const formTitle = document.getElementById("formTitle");
const cancelEditBtn = document.getElementById("cancelEdit");
const formError = document.getElementById("formError");
const recordList = document.getElementById("recordList");
const emptyState = document.getElementById("emptyState");
const lastSummary = document.getElementById("lastSummary");
const weekSummary = document.getElementById("weekSummary");

const planForm = document.getElementById("planForm");
const planTitleInput = document.getElementById("planTitle");
const planRecommendTags = document.getElementById("planRecommendTags");
const planList = document.getElementById("planList");
const planEmpty = document.getElementById("planEmpty");
const checkinList = document.getElementById("checkinList");
const checkinProgress = document.getElementById("checkinProgress");

const analysisList = document.getElementById("analysisList");
const analysisEmpty = document.getElementById("analysisEmpty");
const napAnalysis = document.getElementById("napAnalysis");
const suggestionList = document.getElementById("suggestionList");
const suggestionEmpty = document.getElementById("suggestionEmpty");
const aiReportBtn = document.getElementById("aiReportBtn");
const aiReportResult = document.getElementById("aiReportResult");
const aiPlanBtn = document.getElementById("aiPlanBtn");
const aiPlanResult = document.getElementById("aiPlanResult");
const streakBanner = document.getElementById("streakBanner");

const regularityScore = document.getElementById("regularityScore");
const regularityFill = document.getElementById("regularityFill");
const regularityMeta = document.getElementById("regularityMeta");
const regularityTip = document.getElementById("regularityTip");

const prevMonthBtn = document.getElementById("prevMonth");
const nextMonthBtn = document.getElementById("nextMonth");
const monthlyTitle = document.getElementById("monthlyTitle");
const monthlyBody = document.getElementById("monthlyBody");

const exportBtn = document.getElementById("exportBtn");
const importBtn = document.getElementById("importBtn");
const importFile = document.getElementById("importFile");
const backupHint = document.getElementById("backupHint");
const reminderTime = document.getElementById("reminderTime");
const reminderSetBtn = document.getElementById("reminderSetBtn");
const reminderStatus = document.getElementById("reminderStatus");

// ---------- 习惯标签 ----------
function buildHabitTags() {
  HABITS.forEach((h) => {
    const tag = document.createElement("span");
    tag.className = "habit-tag";
    tag.dataset.habit = h;
    tag.textContent = h;
    tag.addEventListener("click", () => tag.classList.toggle("active"));
    habitTagsEl.appendChild(tag);
  });
}

function getSelectedHabits() {
  return Array.from(habitTagsEl.querySelectorAll(".habit-tag.active")).map(
    (t) => t.dataset.habit
  );
}

function setSelectedHabits(list) {
  habitTagsEl.querySelectorAll(".habit-tag").forEach((t) => {
    t.classList.toggle("active", list.includes(t.dataset.habit));
  });
}

// 生成 14 晚示例睡眠数据（供「一键填充示例数据」使用）
// 刻意制造一些「规律性问题」：入睡越来越晚、时长波动、屏幕/熬夜高频出现，
// 让 AI 周报和关联分析能立刻产出有意义的结论，演示效果更好。
function buildSampleRecords() {
  // 14 晚的数据模板（从最久远到最近），含入睡/起床/质量/午睡/习惯
  const template = [
    { sleep: "23:30", wake: "07:00", quality: 4, nap: "", habits: ["运动"], note: "睡得不错" },
    { sleep: "23:50", wake: "07:10", quality: 4, nap: "", habits: [], note: "" },
    { sleep: "00:10", wake: "07:20", quality: 3, nap: "30", habits: ["屏幕"], note: "睡前刷了手机" },
    { sleep: "23:40", wake: "06:50", quality: 4, nap: "", habits: ["运动"], note: "" },
    { sleep: "00:30", wake: "07:40", quality: 3, nap: "", habits: ["咖啡"], note: "下午喝了咖啡" },
    { sleep: "00:00", wake: "07:15", quality: 3, nap: "", habits: ["屏幕"], note: "" },
    { sleep: "00:40", wake: "07:30", quality: 2, nap: "45", habits: ["熬夜", "屏幕"], note: "赶作业到凌晨" },
    { sleep: "23:20", wake: "06:40", quality: 4, nap: "", habits: ["运动"], note: "早睡的一天" },
    { sleep: "00:20", wake: "07:25", quality: 3, nap: "", habits: ["咖啡", "屏幕"], note: "" },
    { sleep: "01:00", wake: "07:50", quality: 2, nap: "60", habits: ["熬夜", "屏幕"], note: "又熬夜了" },
    { sleep: "00:15", wake: "07:10", quality: 3, nap: "", habits: ["压力"], note: "考试压力大" },
    { sleep: "00:50", wake: "07:35", quality: 2, nap: "", habits: ["熬夜", "咖啡"], note: "" },
    { sleep: "01:20", wake: "07:45", quality: 2, nap: "30", habits: ["熬夜", "屏幕"], note: "睡太晚了" },
    { sleep: "00:45", wake: "07:30", quality: 3, nap: "", habits: ["屏幕", "咖啡"], note: "" },
  ];

  return template.map((t, i) => {
    // i=0 是最早（14 天前），i=13 是最近（昨天）
    const daysAgo = template.length - 1 - i; // 最近的在最后，dateOffset 越小越近
    return {
      id: uid() + "_" + i,
      date: dateOffset(daysAgo),
      sleepTime: t.sleep,
      wakeTime: t.wake,
      quality: t.quality,
      nap: t.nap,
      note: t.note,
      habits: t.habits,
      duration: calcDuration(t.sleep, t.wake),
    };
  });
}

// ---------- 记录：渲染 ----------
function renderRecords() {
  const records = load(KEYS.records).sort((a, b) => (a.date < b.date ? 1 : -1));
  renderSummary(records);
  renderRecordList(records);
}

function renderSummary(records) {
  if (records.length === 0) {
    lastSummary.textContent = "还没有睡眠记录";
    weekSummary.textContent = "本周平均：—";
    return;
  }
  const last = records[0];
  lastSummary.textContent = `最近一晚睡了 ${formatDuration(last.duration)}`;

  const weekAgo = dateOffset(6);
  const inWeek = records.filter((r) => r.date >= weekAgo && r.date <= today());
  if (inWeek.length > 0) {
    const avg = Math.round(inWeek.reduce((s, r) => s + r.duration, 0) / inWeek.length);
    weekSummary.textContent = `本周平均：${formatDuration(avg)}（${inWeek.length} 晚）`;
  } else {
    weekSummary.textContent = "本周暂无记录";
  }
}

function renderRecordList(records) {
  recordList.innerHTML = "";
  emptyState.hidden = records.length !== 0;

  // 无记录时：渲染「示例数据 + 首次引导」区块（可复用模块）
  if (records.length === 0) {
    SeedData.render(emptyState);
  }

  records.forEach((r) => {
    const li = document.createElement("li");
    li.className = "record-item";

    const info = document.createElement("div");
    info.className = "info";
    const date = document.createElement("div");
    date.className = "date";
    date.textContent = r.date;
    const detail = document.createElement("div");
    detail.className = "detail";
    let text = `${r.sleepTime} → ${r.wakeTime} · ${formatDuration(r.duration)}`;
    if (r.nap) text += ` · 午睡 ${formatNap(r.nap)}`;
    if (r.habits && r.habits.length) text += ` · ${r.habits.join(" / ")}`;
    if (r.note) text += ` · ${r.note}`;
    detail.textContent = text;
    info.appendChild(date);
    info.appendChild(detail);

    const quality = document.createElement("div");
    quality.className = "quality";
    quality.textContent =
      "★".repeat(Number(r.quality)) + "☆".repeat(5 - Number(r.quality));

    const actions = document.createElement("div");
    actions.className = "actions";
    const editBtn = document.createElement("button");
    editBtn.className = "icon-btn";
    editBtn.textContent = "编辑";
    editBtn.addEventListener("click", () => startEdit(r));
    const delBtn = document.createElement("button");
    delBtn.className = "icon-btn danger";
    delBtn.textContent = "删除";
    delBtn.addEventListener("click", () => removeRecord(r.id));
    actions.appendChild(editBtn);
    actions.appendChild(delBtn);

    li.appendChild(info);
    li.appendChild(quality);
    li.appendChild(actions);
    recordList.appendChild(li);
  });
}

// ---------- 记录：增删改 ----------
function addRecord(data) {
  const records = load(KEYS.records);
  records.push({ id: uid(), ...data });
  save(KEYS.records, records);
}

async function removeRecord(id) {
  const ok = await showConfirm("确定删除这条记录吗？", "删除");
  if (!ok) return;
  save(KEYS.records, load(KEYS.records).filter((r) => r.id !== id));
  renderAll();
  showToast("记录已删除");
}

function updateRecord(id, data) {
  save(
    KEYS.records,
    load(KEYS.records).map((r) => (r.id === id ? { ...r, ...data } : r))
  );
}

function startEdit(r) {
  recordIdInput.value = r.id;
  dateInput.value = r.date;
  sleepTimeInput.value = r.sleepTime;
  wakeTimeInput.value = r.wakeTime;
  qualityInput.value = r.quality;
  napInput.value = r.nap || "";
  noteInput.value = r.note || "";
  setSelectedHabits(r.habits || []);
  formTitle.textContent = "编辑睡眠记录";
  cancelEditBtn.hidden = false;
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function resetRecordForm() {
  recordIdInput.value = "";
  sleepForm.reset();
  dateInput.value = today();
  qualityInput.value = "3";
  setSelectedHabits([]);
  formTitle.textContent = "添加睡眠记录";
  cancelEditBtn.hidden = true;
  formError.hidden = true;
}

sleepForm.addEventListener("submit", (e) => {
  e.preventDefault();
  formError.hidden = true;

  const date = dateInput.value;
  const sleepTime = sleepTimeInput.value;
  const wakeTime = wakeTimeInput.value;
  const quality = qualityInput.value;
  const nap = napInput.value;
  const note = noteInput.value.trim();
  const habits = getSelectedHabits();

  if (!date || !sleepTime || !wakeTime) {
    showError("请填写日期、入睡和起床时间。");
    return;
  }

  const duration = calcDuration(sleepTime, wakeTime);
  if (duration === 0) {
    showError("入睡和起床时间不能相同，请检查。");
    return;
  }
  if (duration > 16 * 60) {
    showError("睡眠时长超过 16 小时，可能填错了，请检查。");
    return;
  }

  const data = { date, sleepTime, wakeTime, quality, nap, note, habits, duration };
  const isEdit = !!recordIdInput.value;
  if (isEdit) {
    updateRecord(recordIdInput.value, data);
  } else {
    addRecord(data);
  }
  resetRecordForm();
  renderAll();
  showToast(isEdit ? "已更新记录 ✅" : "已保存记录 ✅");
  // 概览数字高亮反馈
  lastSummary.classList.remove("flash");
  void lastSummary.offsetWidth; // 强制重排以重触发动画
  lastSummary.classList.add("flash");
});

cancelEditBtn.addEventListener("click", resetRecordForm);

function showError(msg) {
  formError.textContent = msg;
  formError.hidden = false;
}

// ---------- 趋势图表 ----------
let currentRange = 7;

function buildSeries(range) {
  const labels = [];
  const durations = []; // 小时
  const qualities = [];
  const records = load(KEYS.records);

  for (let i = range - 1; i >= 0; i--) {
    const d = dateOffset(i);
    labels.push(d.slice(5)); // MM-DD
    const rec = records.find((r) => r.date === d);
    durations.push(rec ? Math.round((rec.duration / 60) * 10) / 10 : null);
    qualities.push(rec ? Number(rec.quality) : null);
  }
  return { labels, durations, qualities };
}

function drawLineChart(canvas, labels, values, color, min, max, fmt) {
  const dpr = window.devicePixelRatio || 1;
  const cssW = canvas.clientWidth || canvas.parentElement.clientWidth || 300;
  const cssH = canvas.clientHeight || 170;
  canvas.width = Math.round(cssW * dpr);
  canvas.height = Math.round(cssH * dpr);
  const ctx = canvas.getContext("2d");
  ctx.scale(dpr, dpr);

  const padL = 36, padR = 12, padT = 12, padB = 22;
  const plotW = cssW - padL - padR;
  const plotH = cssH - padT - padB;

  ctx.clearRect(0, 0, cssW, cssH);

  // 计算值域
  let lo = min, hi = max;
  const valid = values.filter((v) => v !== null);
  if (valid.length) {
    lo = Math.min(lo, Math.min(...valid));
    hi = Math.max(hi, Math.max(...valid));
  }
  if (lo === hi) { lo -= 1; hi += 1; }
  const span = hi - lo;

  function xAt(i) {
    return padL + (labels.length === 1 ? plotW / 2 : (plotW * i) / (labels.length - 1));
  }
  function yAt(v) {
    return padT + plotH * (1 - (v - lo) / span);
  }

  // 网格与 Y 轴刻度
  ctx.strokeStyle = "#2A3350";
  ctx.fillStyle = "#8C97B0";
  ctx.font = "11px sans-serif";
  ctx.lineWidth = 1;
  const ticks = 4;
  for (let t = 0; t <= ticks; t++) {
    const v = lo + (span * t) / ticks;
    const y = yAt(v);
    ctx.beginPath();
    ctx.moveTo(padL, y);
    ctx.lineTo(cssW - padR, y);
    ctx.stroke();
    ctx.textAlign = "right";
    ctx.fillText(fmt(v), padL - 6, y + 4);
  }

  // X 轴标签（最多显示 6 个，避免拥挤）
  ctx.textAlign = "center";
  const step = Math.max(1, Math.ceil(labels.length / 6));
  labels.forEach((lb, i) => {
    if (i % step === 0) {
      ctx.fillText(lb, xAt(i), cssH - 6);
    }
  });

  // 折线
  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  ctx.beginPath();
  let started = false;
  values.forEach((v, i) => {
    if (v === null) { started = false; return; }
    const x = xAt(i), y = yAt(v);
    if (!started) { ctx.moveTo(x, y); started = true; }
    else { ctx.lineTo(x, y); }
  });
  ctx.stroke();

  // 数据点
  ctx.fillStyle = color;
  values.forEach((v, i) => {
    if (v === null) return;
    ctx.beginPath();
    ctx.arc(xAt(i), yAt(v), 3, 0, Math.PI * 2);
    ctx.fill();
  });
}

// ---------- 睡眠规律性评分 ----------
// 取最近 REGULARITY_DAYS 天，算入睡/起床时间的标准差，映射为 0-100 分
const REGULARITY_DAYS = 7;

function timeToMinutes(t) {
  const [h, m] = t.split(":").map(Number);
  return h * 60 + m;
}

// 归一化到「夜间时钟面」：以中午 12:00 为基准，午前(0-12点)加 24 小时
// 这样 23:00 与 01:00 的差距是 2 小时而非 22 小时（跨午夜场景）
function nightMinutes(t) {
  const m = timeToMinutes(t);
  return m < 12 * 60 ? m + 24 * 60 : m;
}

function calcStd(values) {
  if (values.length < 2) return 0;
  const mean = values.reduce((s, v) => s + v, 0) / values.length;
  const variance = values.reduce((s, v) => s + (v - mean) ** 2, 0) / values.length;
  return Math.sqrt(variance);
}

// 把标准差（分钟）映射到 0-100 分
function stdToScore(std) {
  if (std <= 30) return 100 - (std / 30) * 20;         // 30 分钟内：80-100
  if (std <= 60) return 80 - ((std - 30) / 30) * 20;   // 30-60 分钟：60-80
  if (std <= 120) return 60 - ((std - 60) / 60) * 30;  // 60-120 分钟：30-60
  return Math.max(0, 30 - ((std - 120) / 60) * 30);    // 120 分钟以上：0-30
}

function calcRegularity() {
  const records = load(KEYS.records).sort((a, b) => (a.date < b.date ? 1 : -1));
  if (records.length < 3) {
    return { score: null, sleepStd: null, wakeStd: null, count: records.length };
  }

  const recent = records.slice(0, REGULARITY_DAYS);
  const sleepTimes = recent.map((r) => nightMinutes(r.sleepTime));
  const wakeTimes = recent.map((r) => nightMinutes(r.wakeTime));

  const sleepStd = calcStd(sleepTimes);
  const wakeStd = calcStd(wakeTimes);

  // 入睡占 60%，起床占 40%
  const score = Math.round(stdToScore(sleepStd) * 0.6 + stdToScore(wakeStd) * 0.4);

  return { score, sleepStd, wakeStd, count: recent.length };
}

function regularityLevel(score) {
  if (score >= 80) return { label: "很规律", cls: "good", tip: "作息非常稳定，继续保持！稳定的生物钟是优质睡眠的基石。" };
  if (score >= 60) return { label: "比较规律", cls: "good", tip: "整体还不错，再收窄一下入睡时间波动会更好。" };
  if (score >= 40) return { label: "一般", cls: "mid", tip: "入睡时间波动偏大，试着固定一个睡觉时间点。" };
  return { label: "不规律", cls: "bad", tip: "作息波动较大，这是影响睡眠质量的重要因素，建议先固定起床时间。" };
}

function renderRegularity() {
  const r = calcRegularity();

  if (r.score === null) {
    regularityScore.textContent = "—";
    regularityScore.className = "regularity-score";
    regularityFill.style.width = "0";
    regularityMeta.textContent = r.count === 0 ? "还没有记录" : "记录不足 3 晚，多记几晚即可评估";
    regularityTip.textContent = "规律作息是优质睡眠的基础。";
    return;
  }

  const level = regularityLevel(r.score);
  regularityScore.textContent = r.score;
  regularityScore.className = "regularity-score " + level.cls;
  regularityFill.style.width = r.score + "%";
  regularityFill.className = "regularity-fill " + level.cls;

  // 分数弹跳动画
  regularityScore.classList.remove("bump");
  void regularityScore.offsetWidth;
  regularityScore.classList.add("bump");

  const sleepStdText = r.sleepStd >= 60 ? `${Math.round(r.sleepStd / 60)}小时${Math.round(r.sleepStd % 60)}分` : `${Math.round(r.sleepStd)}分钟`;
  const wakeStdText = r.wakeStd >= 60 ? `${Math.round(r.wakeStd / 60)}小时${Math.round(r.wakeStd % 60)}分` : `${Math.round(r.wakeStd)}分钟`;
  regularityMeta.textContent = `近 ${r.count} 天 · 入睡波动 ${sleepStdText} · 起床波动 ${wakeStdText} · ${level.label}`;
  regularityTip.textContent = level.tip;
}

function renderTrend() {
  const { labels, durations, qualities } = buildSeries(currentRange);
  const durationCanvas = document.getElementById("durationChart");
  const qualityCanvas = document.getElementById("qualityChart");
  drawLineChart(durationCanvas, labels, durations, "#8B9BD0", 0, 10, (v) => `${Math.round(v)}h`);
  drawLineChart(qualityCanvas, labels, qualities, "#6FB08D", 1, 5, (v) => `${Math.round(v)}分`);
  renderRegularity();
}

// ---------- 计划 ----------
function renderPlans() {
  const plans = load(KEYS.plans);
  planList.innerHTML = "";
  planEmpty.hidden = plans.length !== 0;

  plans.forEach((p) => {
    const li = document.createElement("li");
    li.className = "plan-item";

    const title = document.createElement("div");
    title.className = "title";
    title.textContent = p.title;

    const status = document.createElement("span");
    status.className = "status " + (p.status === "done" ? "done" : "doing");
    status.textContent = p.status === "done" ? "已完成" : "进行中";

    const actions = document.createElement("div");
    actions.className = "actions";
    const toggleBtn = document.createElement("button");
    toggleBtn.className = "icon-btn";
    toggleBtn.textContent = p.status === "done" ? "重开" : "完成";
    toggleBtn.addEventListener("click", () => {
      p.status = p.status === "done" ? "doing" : "done";
      save(KEYS.plans, plans);
      renderPlans();
      renderCheckins();
    });
    const delBtn = document.createElement("button");
    delBtn.className = "icon-btn danger";
    delBtn.textContent = "删除";
    delBtn.addEventListener("click", async () => {
      const ok = await showConfirm("确定删除这个计划吗？", "删除");
      if (!ok) return;
      save(KEYS.plans, plans.filter((x) => x.id !== p.id));
      renderPlans();
      renderCheckins();
      renderPlanRecommend();
      showToast("计划已删除");
    });
    actions.appendChild(toggleBtn);
    actions.appendChild(delBtn);

    li.appendChild(title);
    li.appendChild(status);
    li.appendChild(actions);
    planList.appendChild(li);
  });
}

planForm.addEventListener("submit", (e) => {
  e.preventDefault();
  const title = planTitleInput.value.trim();
  if (!title) return;
  const plans = load(KEYS.plans);
  plans.push({ id: uid(), title, status: "doing" });
  save(KEYS.plans, plans);
  planTitleInput.value = "";
  renderPlans();
  renderCheckins();
  renderPlanRecommend();
  showToast("计划已添加 🎯");
});

// ---------- 推荐计划 ----------
// 通用推荐模板（无数据或数据不足时的兜底）
const RECOMMENDED_PLANS = [
  "23:30 前入睡",
  "睡前 1 小时不看屏幕",
  "下午 2 点后不喝咖啡",
  "睡前 3 小时不饮酒",
  "睡前做 10 分钟放松练习",
  "每天固定时间起床",
  "午睡控制在 45 分钟内",
  "睡前 1 小时调暗灯光",
];

// 渲染推荐标签：优先展示基于数据的诊断建议，不足则用通用推荐兜底
function renderPlanRecommend() {
  planRecommendTags.innerHTML = "";
  const existing = load(KEYS.plans).map((p) => p.title);

  // 1. 数据诊断建议（去掉严重度标签和表情符号，纯动作文案）
  let candidates = generateSuggestions()
    .filter((s) => s.type !== "positive") // 正面"保持"类建议不作为新计划
    .map((s) => s.text);

  // 2. 通用推荐兜底，合并去重
  RECOMMENDED_PLANS.forEach((p) => {
    if (!candidates.includes(p)) candidates.push(p);
  });

  // 过滤已存在的计划，最多展示 6 个
  const final = candidates.filter((c) => !existing.includes(c)).slice(0, 6);

  if (final.length === 0) {
    const tip = document.createElement("p");
    tip.className = "plan-recommend-empty";
    tip.textContent = "常见建议都已加入计划，继续加油打卡吧 💪";
    planRecommendTags.appendChild(tip);
    return;
  }

  final.forEach((title) => {
    const tag = document.createElement("button");
    tag.type = "button";
    tag.className = "plan-recommend-tag";
    tag.textContent = title;
    tag.addEventListener("click", () => {
      addPlanFromSuggestion(title);
    });
    planRecommendTags.appendChild(tag);
  });
}

// ---------- 今日打卡 ----------
function renderCheckins() {
  const plans = load(KEYS.plans).filter((p) => p.status === "doing");
  const checkins = load(KEYS.checkins);
  const t = today();

  checkinList.innerHTML = "";

  let doneCount = 0;
  plans.forEach((p) => {
    const chk = checkins.find((c) => c.date === t && c.planId === p.id);
    const isDone = !!chk && chk.done;
    if (isDone) doneCount++;

    const li = document.createElement("li");
    li.className = "checkin-item" + (isDone ? " done" : "");

    const title = document.createElement("div");
    title.className = "title";
    title.textContent = p.title;

    const btn = document.createElement("button");
    btn.className = "check-btn" + (isDone ? " done" : "");
    btn.textContent = isDone ? "已完成" : "打卡";
    btn.addEventListener("click", () => toggleCheckin(p.id));

    li.appendChild(title);
    li.appendChild(btn);
    checkinList.appendChild(li);
  });

  if (plans.length === 0) {
    checkinProgress.textContent = "暂无进行中的计划";
  } else {
    checkinProgress.textContent = `已完成 ${doneCount} / ${plans.length}`;
  }

  renderStreak();
}

function toggleCheckin(planId) {
  const checkins = load(KEYS.checkins);
  const t = today();
  const idx = checkins.findIndex((c) => c.date === t && c.planId === planId);
  let nowDone;
  if (idx === -1) {
    checkins.push({ id: uid(), date: t, planId, done: true });
    nowDone = true;
  } else {
    checkins[idx].done = !checkins[idx].done;
    nowDone = checkins[idx].done;
  }
  save(KEYS.checkins, checkins);
  renderCheckins();
  if (nowDone) {
    const plans = load(KEYS.plans);
    const plan = plans.find((p) => p.id === planId);
    const allDone = plans.filter((p) => p.status === "doing").every((p) => {
      const c = load(KEYS.checkins).find((x) => x.date === t && x.planId === p.id);
      return c && c.done;
    });
    showToast(allDone ? "今日全部完成 🎉" : `已打卡「${plan ? plan.title : ""}」✅`);
  }
}

// ---------- 月度回顾 ----------
// 按月汇总：概览统计、对比上月、亮点、改善进展、下一步建议
let monthlyOffset = 0; // 0 = 本月，-1 = 上月，以此类推

function monthRange(offset) {
  const now = new Date();
  const y = now.getFullYear();
  const m = now.getMonth() + offset; // JS 月份 0-11
  const year = y + Math.floor(m / 12);
  const month = ((m % 12) + 12) % 12; // 0-11
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const pad = (n) => String(n).padStart(2, "0");
  const start = `${year}-${pad(month + 1)}-01`;
  const end = `${year}-${pad(month + 1)}-${pad(daysInMonth)}`;
  return { year, month: month + 1, start, end, label: `${year}年${month + 1}月` };
}

function buildMonthlyReview(offset) {
  const range = monthRange(offset);
  const records = load(KEYS.records).filter((r) => r.date >= range.start && r.date <= range.end);

  if (records.length === 0) return { range, records, empty: true };

  const avg = (arr, key) => arr.reduce((s, r) => s + Number(r[key]), 0) / arr.length;
  const avgDur = avg(records, "duration") / 60; // 小时
  const avgQuality = avg(records, "quality");

  // 对比上月
  const prevRange = monthRange(offset - 1);
  const prevRecords = load(KEYS.records).filter((r) => r.date >= prevRange.start && r.date <= prevRange.end);
  let durChange = null;
  if (prevRecords.length > 0) {
    const prevDur = avg(prevRecords, "duration") / 60;
    durChange = avgDur - prevDur;
  }

  // 亮点：最好的一晚（按质量分，再按时长）、最晚入睡的一天
  const bestNight = records.reduce((a, b) => {
    const aScore = Number(a.quality) * 60 + a.duration;
    const bScore = Number(b.quality) * 60 + b.duration;
    return bScore > aScore ? b : a;
  });
  const latestNight = records.reduce((a, b) => (nightMinutes(b.sleepTime) > nightMinutes(a.sleepTime) ? b : a));

  // 改善进展：本月打卡坚持率最高的计划
  const plans = load(KEYS.plans);
  const checkins = load(KEYS.checkins).filter((c) => c.date >= range.start && c.date <= range.end);
  let bestPlan = null;
  let bestRate = 0;
  plans.forEach((p) => {
    const planCheckins = checkins.filter((c) => c.planId === p.id);
    if (planCheckins.length === 0) return;
    const doneCount = planCheckins.filter((c) => c.done).length;
    const rate = doneCount / planCheckins.length;
    if (rate > bestRate) {
      bestRate = rate;
      bestPlan = { title: p.title, done: doneCount, total: planCheckins.length, rate };
    }
  });

  // 下一步建议
  let nextTip = "";
  if (avgQuality < 3) nextTip = "本月平均质量偏低，建议从「固定入睡时间」开始改善。";
  else if (avgDur < 7) nextTip = "本月平均时长不足 7 小时，试着把入睡时间提前 30 分钟。";
  else if (durChange !== null && durChange < -0.5) nextTip = "本月睡眠时长较上月有所下降，留意最近的生活节奏变化。";
  else nextTip = "本月睡眠状态不错，继续保持现有节奏，重点观察规律性。";

  return { range, records, empty: false, avgDur, avgQuality, durChange, bestNight, latestNight, bestPlan, nextTip };
}

function renderMonthlyReview() {
  const review = buildMonthlyReview(monthlyOffset);
  monthlyTitle.textContent = review.range.label;
  monthlyBody.innerHTML = "";

  // 月份切换按钮：不能切换到未来
  nextMonthBtn.disabled = monthlyOffset >= 0;
  prevMonthBtn.disabled = false;

  if (review.empty) {
    const empty = document.createElement("p");
    empty.className = "monthly-empty";
    empty.textContent = "这个月还没有记录 📭";
    monthlyBody.appendChild(empty);
    return;
  }

  // 概览统计
  const stats = document.createElement("div");
  stats.className = "monthly-stats";
  const statItems = [
    { value: `${review.records.length} 晚`, label: "记录天数" },
    { value: `${review.avgDur.toFixed(1)}h`, label: "平均时长" },
    { value: `${review.avgQuality.toFixed(1)} 分`, label: "平均质量" },
  ];
  statItems.forEach((s) => {
    const box = document.createElement("div");
    box.className = "monthly-stat";
    const v = document.createElement("div");
    v.className = "stat-value";
    v.textContent = s.value;
    const l = document.createElement("div");
    l.className = "stat-label";
    l.textContent = s.label;
    box.appendChild(v);
    box.appendChild(l);
    stats.appendChild(box);
  });
  monthlyBody.appendChild(stats);

  // 明细行
  const rows = [];

  // 对比上月
  if (review.durChange !== null) {
    const diff = review.durChange;
    const arrow = diff >= 0 ? "↗" : "↘";
    const good = diff >= 0;
    rows.push({
      icon: "📈",
      text: `较上月：平均时长 ${arrow} ${Math.abs(diff).toFixed(1)} 小时（${good ? "改善" : "下降"}）`,
    });
  }

  // 亮点
  rows.push({ icon: "⭐", text: `睡得最好：${review.bestNight.date}，${formatDuration(review.bestNight.duration)}，质量 ${review.bestNight.quality} 分` });
  rows.push({ icon: "🦉", text: `最晚入睡：${review.latestNight.date}，${review.latestNight.sleepTime} 才睡` });

  // 改善进展
  if (review.bestPlan) {
    rows.push({
      icon: "🎯",
      text: `坚持最好：「${review.bestPlan.title}」打卡 ${review.bestPlan.done}/${review.bestPlan.total} 次（${Math.round(review.bestPlan.rate * 100)}%）`,
    });
  }

  // 下一步建议
  rows.push({ icon: "💡", text: `建议：${review.nextTip}` });

  rows.forEach((row) => {
    const line = document.createElement("div");
    line.className = "monthly-row";
    const icon = document.createElement("div");
    icon.className = "row-icon";
    icon.textContent = row.icon;
    const text = document.createElement("div");
    text.className = "row-text";
    text.textContent = row.text;
    line.appendChild(icon);
    line.appendChild(text);
    monthlyBody.appendChild(line);
  });
}

prevMonthBtn.addEventListener("click", () => {
  monthlyOffset--;
  renderMonthlyReview();
});

nextMonthBtn.addEventListener("click", () => {
  if (monthlyOffset < 0) {
    monthlyOffset++;
    renderMonthlyReview();
  }
});

// ---------- 关联分析 ----------
// 对每个习惯标签，对比「有该习惯」vs「无该习惯」的平均时长与平均质量
// 要求每组至少 MIN_SAMPLE 条记录才下结论，避免样本过少误导
const MIN_SAMPLE = 2;
const IMPACT_THRESHOLD = 0.5; // 质量分差达到 0.5 分才判定为有影响

function analyzeHabits() {
  const records = load(KEYS.records);
  const results = [];

  HABITS.forEach((habit) => {
    const withHabit = records.filter((r) => r.habits && r.habits.includes(habit));
    const withoutHabit = records.filter((r) => !r.habits || !r.habits.includes(habit));

    // 样本不足则跳过（两组都至少要 MIN_SAMPLE 条）
    if (withHabit.length < MIN_SAMPLE || withoutHabit.length < MIN_SAMPLE) return;

    const avg = (arr, key) => arr.reduce((s, r) => s + Number(r[key]), 0) / arr.length;

    const withDur = avg(withHabit, "duration") / 60;
    const withoutDur = avg(withoutHabit, "duration") / 60;
    const withQ = avg(withHabit, "quality");
    const withoutQ = avg(withoutHabit, "quality");

    const durDiff = withDur - withoutDur; // 小时
    const qDiff = withQ - withoutQ;       // 质量分

    // 判定影响方向：优先看质量分差，其次看时长差
    let impact = "neutral";
    if (qDiff <= -IMPACT_THRESHOLD) impact = "negative";
    else if (qDiff >= IMPACT_THRESHOLD) impact = "positive";
    else if (durDiff <= -0.5) impact = "negative";
    else if (durDiff >= 0.5) impact = "positive";

    results.push({ habit, withHabit: withHabit.length, withoutHabit: withoutHabit.length, withDur, withoutDur, durDiff, withQ, withoutQ, qDiff, impact });
  });

  // 排序：负面影响排最前（用户最关心），再正面，最后中性
  const order = { negative: 0, positive: 1, neutral: 2 };
  results.sort((a, b) => order[a.impact] - order[b.impact] || Math.abs(b.qDiff) - Math.abs(a.qDiff));
  return results;
}

function impactLabel(impact) {
  if (impact === "negative") return { text: "可能影响睡眠", cls: "impact-negative" };
  if (impact === "positive") return { text: "可能有助睡眠", cls: "impact-positive" };
  return { text: "影响不明确", cls: "impact-neutral" };
}

// ---------- 午睡分析 ----------
// 对比「午睡了」vs「没午睡」的夜间睡眠时长与质量，并细分「短午睡 / 长午睡」分档对比
const NAP_THRESHOLD = 45; // 分钟：≤45 为短午睡，>45 为长午睡

function renderNapAnalysis() {
  napAnalysis.innerHTML = "";
  const records = load(KEYS.records);

  const napDays = records.filter((r) => r.nap);
  const noNapDays = records.filter((r) => !r.nap);

  const avg = (arr, key) => arr.reduce((s, r) => s + Number(r[key]), 0) / arr.length;

  // 工具：生成一个「分档对比块」
  function buildComparison(label, group, baseline, baselineLabel) {
    const wrap = document.createElement("div");
    wrap.className = "nap-tier";

    const head = document.createElement("div");
    head.className = "nap-tier-head";
    head.textContent = label;
    wrap.appendChild(head);

    const stats = document.createElement("div");
    stats.className = "nap-stats";

    const mkStat = (l, value, sub) => {
      const box = document.createElement("div");
      box.className = "nap-stat";
      const v = document.createElement("div");
      v.className = "nap-stat-value";
      v.textContent = value;
      const lb = document.createElement("div");
      lb.className = "nap-stat-label";
      lb.textContent = l;
      const s = document.createElement("div");
      s.className = "nap-stat-sub";
      s.textContent = sub;
      box.appendChild(v);
      box.appendChild(lb);
      box.appendChild(s);
      return box;
    };

    const gDur = avg(group, "duration") / 60;
    const gQ = avg(group, "quality");
    const bDur = avg(baseline, "duration") / 60;
    const bQ = avg(baseline, "quality");
    const durDiff = gDur - bDur;
    const qDiff = gQ - bQ;

    stats.appendChild(mkStat(`${label}夜间`, gDur.toFixed(1) + "h", `质量 ${gQ.toFixed(1)} 分`));
    stats.appendChild(mkStat(`${baselineLabel}夜间`, bDur.toFixed(1) + "h", `质量 ${bQ.toFixed(1)} 分`));

    wrap.appendChild(stats);

    // 结论
    let concl, cls, icon;
    if (qDiff <= -IMPACT_THRESHOLD || durDiff <= -0.5) {
      concl = "可能拖累夜间睡眠";
      cls = "impact-negative";
      icon = "⚠️";
    } else if (qDiff >= IMPACT_THRESHOLD || durDiff >= 0.5) {
      concl = "对夜间睡眠影响正面";
      cls = "impact-positive";
      icon = "✅";
    } else {
      concl = "影响不明显";
      cls = "impact-neutral";
      icon = "😴";
    }
    const conclEl = document.createElement("div");
    conclEl.className = "nap-conclusion " + cls;
    const dTxt = durDiff >= 0 ? `+${durDiff.toFixed(1)}h` : `${durDiff.toFixed(1)}h`;
    const qTxt = qDiff >= 0 ? `+${qDiff.toFixed(1)}分` : `${qDiff.toFixed(1)}分`;
    conclEl.textContent = `${icon} ${concl}（时长 ${dTxt}、质量 ${qTxt}）`;
    wrap.appendChild(conclEl);

    return wrap;
  }

  // 1. 总览：有无午睡（各自至少 2 条才出结论）
  if (napDays.length >= MIN_SAMPLE && noNapDays.length >= MIN_SAMPLE) {
    const overview = buildComparison("有午睡", napDays, noNapDays, "无午睡");
    overview.querySelector(".nap-tier-head").textContent = "有午睡 vs 无午睡";
    napAnalysis.appendChild(overview);
  } else {
    const tip = document.createElement("p");
    tip.className = "analysis-desc";
    tip.textContent = "多记几天（午睡和没午睡的日子各至少 2 条），就能看出午睡对你的影响 💤";
    napAnalysis.appendChild(tip);
  }

  // 2. 分档：短午睡 vs 长午睡（各需至少 2 条）
  const shortNap = napDays.filter((r) => Number(r.nap) <= NAP_THRESHOLD);
  const longNap = napDays.filter((r) => Number(r.nap) > NAP_THRESHOLD);

  const hasTier = shortNap.length >= MIN_SAMPLE && longNap.length >= MIN_SAMPLE;

  if (hasTier) {
    const divider = document.createElement("div");
    divider.className = "nap-tier-title";
    divider.textContent = `短午睡（≤${NAP_THRESHOLD} 分钟）vs 长午睡（>${NAP_THRESHOLD} 分钟）`;
    napAnalysis.appendChild(divider);

    napAnalysis.appendChild(buildComparison("短午睡", shortNap, noNapDays, "无午睡"));
    napAnalysis.appendChild(buildComparison("长午睡", longNap, noNapDays, "无午睡"));

    // 分档结论对比
    const shortDur = avg(shortNap, "duration") / 60 - avg(noNapDays, "duration") / 60;
    const longDur = avg(longNap, "duration") / 60 - avg(noNapDays, "duration") / 60;
    const shortQ = avg(shortNap, "quality") - avg(noNapDays, "quality");
    const longQ = avg(longNap, "quality") - avg(noNapDays, "quality");

    let verdict;
    const shortBad = shortQ <= -IMPACT_THRESHOLD || shortDur <= -0.5;
    const longBad = longQ <= -IMPACT_THRESHOLD || longDur <= -0.5;
    if (shortBad && !longBad) {
      verdict = "💡 你的短午睡反而更影响夜间睡眠，长午睡影响不大——可能需要把午睡时间往后挪或缩短。";
    } else if (!shortBad && longBad) {
      verdict = "💡 短午睡没影响，但长午睡拖累了夜间睡眠——建议把午睡控制在 30 分钟内。";
    } else if (shortBad && longBad) {
      verdict = "💡 无论长短，午睡都影响了你的夜间睡眠——建议减少午睡，或改成 20 分钟内的「微午睡」。";
    } else {
      verdict = "💡 短午睡和长午睡对你的夜间睡眠影响都不大，继续保持即可。";
    }
    const verdictEl = document.createElement("p");
    verdictEl.className = "analysis-desc nap-verdict";
    verdictEl.textContent = verdict;
    napAnalysis.appendChild(verdictEl);
  }
}

function renderAnalysis() {
  const results = analyzeHabits();
  analysisList.innerHTML = "";
  analysisEmpty.hidden = results.length !== 0;

  results.forEach((r) => {
    const li = document.createElement("li");
    li.className = "analysis-item";

    const name = document.createElement("div");
    name.className = "habit-name";
    name.textContent = r.habit;

    const detail = document.createElement("div");
    detail.className = "habit-detail";
    const dur = r.durDiff >= 0 ? `+${r.durDiff.toFixed(1)}h` : `${r.durDiff.toFixed(1)}h`;
    const q = r.qDiff >= 0 ? `+${r.qDiff.toFixed(1)}分` : `${r.qDiff.toFixed(1)}分`;
    detail.textContent = `有该习惯 ${r.withHabit} 晚 · 无 ${r.withoutHabit} 晚｜时长${dur}、质量${q}`;

    const tag = document.createElement("span");
    const lb = impactLabel(r.impact);
    tag.className = "impact-tag " + lb.cls;
    tag.textContent = lb.text;

    li.appendChild(name);
    li.appendChild(detail);
    li.appendChild(tag);
    analysisList.appendChild(li);
  });
}

// ---------- 改善建议（规则引擎，纯自研） ----------
// 两部分建议：
//  A. 智能数据诊断：不依赖习惯标签，基于睡眠数据本身（时长/入睡/起床/质量/规律性）直接生成
//  B. 习惯关联建议：基于关联分析结果
// 每条建议带 severity（high/mid/low），合并后按严重度排序
const SUGGESTION_MIN_RECORDS = 3; // 数据诊断至少需要 3 条记录

// 时长推荐区间（小时）
const DURATION_MIN = 7;
const DURATION_MAX = 9;

// 生成基于睡眠数据的诊断建议（不依赖习惯标签）
function generateDataSuggestions() {
  const records = load(KEYS.records).sort((a, b) => (a.date < b.date ? 1 : -1));
  const list = [];
  if (records.length < SUGGESTION_MIN_RECORDS) return list;

  const recent = records.slice(0, 14); // 最多看最近 14 天
  const avg = (arr, key) => arr.reduce((s, r) => s + Number(r[key]), 0) / arr.length;

  // 1. 平均睡眠时长（小时）
  const avgDur = avg(recent, "duration") / 60;
  const avgQuality = avg(recent, "quality");

  if (avgDur < DURATION_MIN) {
    const gap = (DURATION_MIN - avgDur).toFixed(1);
    list.push({
      text: `把睡眠时长提到 ${DURATION_MIN} 小时以上`,
      reason: `近 ${recent.length} 天平均只睡 ${avgDur.toFixed(1)} 小时，比推荐下限少 ${gap} 小时`,
      type: "data", severity: "high", habit: null,
    });
  } else if (avgDur > DURATION_MAX) {
    list.push({
      text: "睡眠时长略偏长，可适当缩短",
      reason: `近 ${recent.length} 天平均睡 ${avgDur.toFixed(1)} 小时，超过推荐上限 ${DURATION_MAX} 小时，可能影响白天精力`,
      type: "data", severity: "low", habit: null,
    });
  }

  // 2. 平均质量偏低
  if (avgQuality < 3) {
    list.push({
      text: "关注睡眠质量，找出影响入睡的因素",
      reason: `近 ${recent.length} 天平均质量仅 ${avgQuality.toFixed(1)} 分（满分 5），可能有多项因素干扰`,
      type: "data", severity: "high", habit: null,
    });
  }

  // 3. 入睡时间过晚（平均入睡时间晚于 23:30）
  const sleepMins = recent.map((r) => nightMinutes(r.sleepTime));
  const avgSleepMin = sleepMins.reduce((s, v) => s + v, 0) / sleepMins.length;
  // 23:30 在 nightMinutes 里 = 23*60+30 = 1410
  const targetSleepMin = 23 * 60 + 30;
  if (avgSleepMin > targetSleepMin + 15) {
    const avgClock = nightMinToClock(avgSleepMin);
    list.push({
      text: "把平均入睡时间提前到 23:30 前",
      reason: `近 ${recent.length} 天平均 ${avgClock} 入睡，偏晚；早睡与规律性是优质睡眠的两大关键`,
      type: "data", severity: "high", habit: null,
    });
  }

  // 4. 规律性：入睡/起床波动大
  const reg = calcRegularity();
  if (reg.score !== null) {
    if (reg.sleepStd !== null && reg.sleepStd >= 90) {
      const stdText = fmtStd(reg.sleepStd);
      list.push({
        text: "固定每晚入睡时间",
        reason: `近 ${reg.count} 天入睡时间波动约 ${stdText}，规律作息比偶尔晚睡更影响睡眠质量`,
        type: "data", severity: "mid", habit: null,
      });
    }
    if (reg.wakeStd !== null && reg.wakeStd >= 90) {
      const stdText = fmtStd(reg.wakeStd);
      list.push({
        text: "固定每天早上起床时间",
        reason: `近 ${reg.count} 天起床时间波动约 ${stdText}，固定起床时间能更快校准生物钟`,
        type: "data", severity: "mid", habit: null,
      });
    }
  }

  return list;
}

// 把 nightMinutes 转回时钟文本（如 1410 -> 23:30，1500 -> 01:00 显示为 01:00）
function nightMinToClock(min) {
  let m = min % (24 * 60);
  const h = Math.floor(m / 60);
  const mm = Math.round(m % 60);
  return `${String(h).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
}

function fmtStd(std) {
  if (std >= 60) return `${Math.round(std / 60)}小时${Math.round(std % 60)}分`;
  return `${Math.round(std)}分钟`;
}

function generateSuggestions() {
  const suggestions = [];
  const results = analyzeHabits();
  const records = load(KEYS.records).sort((a, b) => (a.date < b.date ? 1 : -1));

  // A. 智能数据诊断（不依赖标签）
  generateDataSuggestions().forEach((s) => suggestions.push(s));

  // B1. 负面影响习惯 → 针对性建议（严重度：中）
  results
    .filter((r) => r.impact === "negative")
    .forEach((r) => {
      const habitTips = {
        "咖啡": { action: "下午 2 点后不喝咖啡", reason: `喝咖啡的夜晚平均少睡 ${Math.abs(r.durDiff).toFixed(1)} 小时、质量低 ${Math.abs(r.qDiff).toFixed(1)} 分` },
        "酒精": { action: "睡前 3 小时不饮酒", reason: `饮酒的夜晚平均少睡 ${Math.abs(r.durDiff).toFixed(1)} 小时、质量低 ${Math.abs(r.qDiff).toFixed(1)} 分` },
        "屏幕": { action: "睡前 1 小时不看屏幕", reason: `看屏幕的夜晚平均少睡 ${Math.abs(r.durDiff).toFixed(1)} 小时、质量低 ${Math.abs(r.qDiff).toFixed(1)} 分` },
        "熬夜": { action: "把入睡时间提前到 23:30 前", reason: `熬夜的夜晚平均少睡 ${Math.abs(r.durDiff).toFixed(1)} 小时、质量低 ${Math.abs(r.qDiff).toFixed(1)} 分` },
        "压力": { action: "睡前做 10 分钟放松练习", reason: `有压力的夜晚平均少睡 ${Math.abs(r.durDiff).toFixed(1)} 小时、质量低 ${Math.abs(r.qDiff).toFixed(1)} 分` },
        "其他": { action: "留意并减少该习惯", reason: `该习惯的夜晚平均少睡 ${Math.abs(r.durDiff).toFixed(1)} 小时、质量低 ${Math.abs(r.qDiff).toFixed(1)} 分` },
      };
      const t = habitTips[r.habit] || { action: `减少「${r.habit}」`, reason: `该习惯的夜晚平均少睡 ${Math.abs(r.durDiff).toFixed(1)} 小时` };
      suggestions.push({ text: t.action, reason: t.reason, type: "negative", severity: "mid", habit: r.habit });
    });

  // B2. 正面影响习惯 → 鼓励保持（严重度：低/可选）
  results
    .filter((r) => r.impact === "positive")
    .forEach((r) => {
      const tips = {
        "运动": { action: "继续保持规律运动", reason: `运动的夜晚平均多睡 ${r.durDiff.toFixed(1)} 小时、质量高 ${r.qDiff.toFixed(1)} 分` },
        "咖啡": { action: "保持当前咖啡习惯", reason: `有咖啡的夜晚睡眠反而更好（+${r.qDiff.toFixed(1)} 分）` },
      };
      const t = tips[r.habit] || { action: `保持「${r.habit}」这个好习惯`, reason: `该习惯的夜晚平均质量高 ${r.qDiff.toFixed(1)} 分` };
      suggestions.push({ text: t.action, reason: t.reason, type: "positive", severity: "low", habit: r.habit });
    });

  // 去重（同一文案不重复）
  const seen = new Set();
  const deduped = suggestions.filter((s) => {
    if (seen.has(s.text)) return false;
    seen.add(s.text);
    return true;
  });

  // 按严重度排序：high > mid > low
  const order = { high: 0, mid: 1, low: 2 };
  deduped.sort((a, b) => order[a.severity] - order[b.severity]);
  return deduped;
}

function planExistsByTitle(title) {
  return load(KEYS.plans).some((p) => p.title === title);
}

function renderSuggestions() {
  const suggestions = generateSuggestions();
  suggestionList.innerHTML = "";
  suggestionEmpty.hidden = suggestions.length !== 0;

  suggestions.forEach((s) => {
    const li = document.createElement("li");
    li.className = "suggestion-item";

    // 顶部：严重度标签 + 建议文本
    const head = document.createElement("div");
    head.className = "sug-head";

    const sev = document.createElement("span");
    sev.className = "sev-tag " + severityClass(s.severity);
    sev.textContent = severityLabel(s.severity);

    const text = document.createElement("div");
    text.className = "sug-text";
    text.textContent = (s.type === "positive" ? "✅ " : "💡 ") + s.text;

    head.appendChild(sev);
    head.appendChild(text);

    const reason = document.createElement("div");
    reason.className = "sug-reason";
    reason.textContent = "依据：" + s.reason;

    const action = document.createElement("div");
    action.className = "sug-action";
    const btn = document.createElement("button");
    btn.className = "sug-btn";
    if (s.type === "positive") {
      btn.textContent = "已了解";
      btn.classList.add("done");
    } else {
      const existed = planExistsByTitle(s.text);
      btn.textContent = existed ? "已在计划中" : "去做 →";
      if (existed) btn.classList.add("done");
      else btn.addEventListener("click", () => addPlanFromSuggestion(s.text));
    }

    action.appendChild(btn);
    li.appendChild(head);
    li.appendChild(reason);
    li.appendChild(action);
    suggestionList.appendChild(li);
  });
}

function severityLabel(sev) {
  if (sev === "high") return "优先";
  if (sev === "mid") return "建议";
  return "可选";
}

function severityClass(sev) {
  if (sev === "high") return "sev-high";
  if (sev === "mid") return "sev-mid";
  return "sev-low";
}

function addPlanFromSuggestion(title) {
  const plans = load(KEYS.plans);
  plans.push({ id: uid(), title, status: "doing" });
  save(KEYS.plans, plans);
  renderSuggestions(); // 刷新按钮为"已在计划中"
  renderPlans();
  renderCheckins();
  renderPlanRecommend();
  // 轻提示：切换到计划 Tab 让用户看到
  switchTab("plan");
  showToast("已加入计划，今天开始打卡吧 💪");
}

// ---------- AI 生成个性化改善计划（核心能力，DeepSeek 直连） ----------
// AI 是本应用的核心能力：根据用户睡眠数据，自动生成个性化改善计划并一键存入计划表。
// 去掉 AI，应用就退化成一个普通记录本，核心价值不成立。
const AI_CONFIG = {
  baseUrl: "https://api.deepseek.com",
  // API Key 通过全局配置注入（见 config.js / localStorage），不硬编码在源码里，避免泄露
  apiKey: window.__AI_API_KEY__ || "",
  model: "deepseek-flash",
  // 后端代理地址：部署为网页时由 server.js 提供 /api/chat，密钥在服务器端，前端不暴露 Key
  proxyUrl: "/api/chat",
};

// 汇总睡眠数据用于 AI 分析（不发送任何个人身份信息，仅睡眠统计）
function buildSleepSummary() {
  const records = load(KEYS.records).sort((a, b) => (a.date < b.date ? 1 : -1));
  if (records.length === 0) return null;

  const recent = records.slice(0, 30); // 最多最近 30 晚
  const avg = (key) => recent.reduce((s, r) => s + Number(r[key]), 0) / recent.length;

  const avgDurMin = avg("duration");
  const avgQuality = avg("quality");

  // 平均入睡/起床时间（用 nightMinutes 归一化后取均值）
  const sleepMins = recent.map((r) => nightMinutes(r.sleepTime));
  const wakeMins = recent.map((r) => nightMinutes(r.wakeTime));
  const avgSleep = sleepMins.reduce((s, v) => s + v, 0) / sleepMins.length;
  const avgWake = wakeMins.reduce((s, v) => s + v, 0) / wakeMins.length;

  // 习惯出现频次
  const habitCount = {};
  recent.forEach((r) => {
    (r.habits || []).forEach((h) => {
      habitCount[h] = (habitCount[h] || 0) + 1;
    });
  });

  // 规律性
  const reg = calcRegularity();

  // 近期逐晚明细（最多 14 晚，供 AI 看趋势）
  const detail = recent.slice(0, 14).map((r) => ({
    date: r.date,
    durationH: (Number(r.duration) / 60).toFixed(1),
    quality: r.quality,
    sleep: r.sleepTime,
    wake: r.wakeTime,
    habits: (r.habits || []).join("、") || "无",
  }));

  // 趋势方向：对比最近 7 天 vs 更早 7 天，量化「变好/变坏/持平」
  const recent7 = recent.slice(0, 7);
  const earlier7 = recent.slice(7, 14);
  function trendOf(recentList, earlierList, key) {
    if (recentList.length === 0 || earlierList.length === 0) return "数据不足";
    const a = recentList.reduce((s, r) => s + Number(r[key]), 0) / recentList.length;
    const b = earlierList.reduce((s, r) => s + Number(r[key]), 0) / earlierList.length;
    const diff = a - b;
    const threshold = key === "duration" ? 15 : 0.4; // 时长 15 分钟、质量 0.4 分才算有意义变化
    if (diff > threshold) return "上升";
    if (diff < -threshold) return "下降";
    return "持平";
  }
  function sleepTrend() {
    if (recent7.length === 0 || earlier7.length === 0) return "数据不足";
    const a = recent7.reduce((s, r) => s + nightMinutes(r.sleepTime), 0) / recent7.length;
    const b = earlier7.reduce((s, r) => s + nightMinutes(r.sleepTime), 0) / earlier7.length;
    // 入睡时间（分钟）越大越晚
    if (a - b > 15) return "入睡时间变晚";
    if (a - b < -15) return "入睡时间提前";
    return "入睡时间稳定";
  }
  const trends = {
    duration: trendOf(recent7, earlier7, "duration"),
    quality: trendOf(recent7, earlier7, "quality"),
    sleepTime: sleepTrend(),
  };

  return {
    nights: recent.length,
    avgDurH: (avgDurMin / 60).toFixed(1),
    avgQuality: avgQuality.toFixed(1),
    avgSleepClock: nightMinToClock(avgSleep),
    avgWakeClock: nightMinToClock(avgWake),
    habitCount,
    regularityScore: reg.score === null ? "数据不足" : reg.score,
    trends, // 新增：时长/质量/入睡时间的趋势方向
    detail,
  };
}

// 渲染计划卡片列表：解析 JSON 计划数组，渲染成带「一键添加」按钮的计划卡片
function renderPlanCards(raw, container) {
  container.hidden = false;
  container.textContent = "";

  // 尝试解析 JSON 数组（AI 被要求输出 [{title, reason}]）
  let plans = [];
  try {
    const cleaned = raw.replace(/```json|```/g, "").trim();
    const arr = JSON.parse(cleaned);
    if (Array.isArray(arr)) plans = arr;
  } catch (e) {
    plans = [];
  }

  if (plans.length === 0) {
    // 解析失败，退回纯文本渲染（兼容旧格式）
    renderPlainText(raw, container);
    return;
  }

  // 渲染计划卡片列表
  const intro = document.createElement("p");
  intro.className = "ai-para";
  intro.innerHTML = "<strong>AI 为你生成了以下个性化改善计划，点击即可加入「我的计划」：</strong>";
  container.appendChild(intro);

  plans.forEach((plan, i) => {
    const card = document.createElement("div");
    card.className = "ai-plan-card";

    const title = document.createElement("div");
    title.className = "ai-plan-title";
    title.textContent = `${i + 1}. ${plan.title || "改善计划"}`;

    const reason = document.createElement("div");
    reason.className = "ai-plan-reason";
    reason.textContent = plan.reason || "";

    const addBtn = document.createElement("button");
    addBtn.className = "btn btn-primary ai-add-btn";
    addBtn.textContent = "加入计划";
    addBtn.addEventListener("click", () => addAIPlan(plan, addBtn));

    card.appendChild(title);
    if (reason.textContent) card.appendChild(reason);
    card.appendChild(addBtn);
    container.appendChild(card);
  });
}

// 把 AI 生成的单条计划加入「我的计划」表
function addAIPlan(plan, btn) {
  const title = (plan.title || "").trim();
  if (!title) return;

  // 去重：已存在同标题计划则跳过
  const existing = load(KEYS.plans).map((p) => p.title);
  if (existing.includes(title)) {
    showToast("该计划已存在");
    return;
  }

  const plans = load(KEYS.plans);
  plans.push({ id: uid(), title, status: "doing", source: "ai" });
  save(KEYS.plans, plans);

  // 标记按钮已添加
  btn.disabled = true;
  btn.textContent = "已添加 ✓";
  renderPlans();
  renderCheckins();
  renderPlanRecommend();
  showToast("已加入「我的计划」");
}

// ---------- AI 通用调用层 ----------
// 双通道：部署为网页时优先走后端代理（密钥在服务器端，不暴露给浏览器）；
// 原生 APK 环境（无后端）时回退为直连 DeepSeek。返回模型输出的文本；失败时抛出带可读信息的 Error
async function callDeepSeek(systemPrompt, userPrompt) {
  const messages = [
    { role: "system", content: systemPrompt },
    { role: "user", content: userPrompt },
  ];

  // 通道一：后端代理（网页部署场景）。按顺序探测多个候选地址，命中可用者即用
  // 候选：Netlify 函数 / WorkBuddy 托管 / 自定义后端，均由服务端持有密钥
  const proxyCandidates = [
    "/.netlify/functions/chat", // Netlify Serverless 函数
    "/api/chat",                // 自托管 server.js / WorkBuddy 托管
  ];
  if (!isNative()) {
    for (const proxyUrl of proxyCandidates) {
      try {
        const proxyResp = await fetch(proxyUrl, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ messages }),
        });

        // 404 说明该候选代理不存在，尝试下一个
        if (proxyResp.status === 404) continue;

        // 代理存在但未配置密钥等错误，直接透传错误信息（不再尝试直连，避免泄露 Key）
        if (!proxyResp.ok) {
          const perr = await proxyResp.json().catch(() => ({}));
          const perrMsg = (perr.error && perr.error.message) || `HTTP ${proxyResp.status}`;
          throw new Error(perrMsg);
        }

        const pdata = await proxyResp.json();
        const ptext = (pdata.choices && pdata.choices[0] && pdata.choices[0].message && pdata.choices[0].message.content) || "";
        if (ptext) return ptext;
        // 代理返回空内容，尝试下一个候选
      } catch (e) {
        // 明确业务错误（401/余额不足等）直接抛出，不吞掉，也不回退直连
        if (/HTTP|401|402|403|429|500|invalid|insufficient|余额|key/i.test(e.message)) {
          throw e;
        }
        // 网络类错误 → 尝试下一个候选
      }
    }
  }

  // 通道二：直连 DeepSeek（原生 APK 环境 / 无任何代理时的兜底）
  const resp = await fetch(`${AI_CONFIG.baseUrl}/chat/completions`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": `Bearer ${AI_CONFIG.apiKey}`,
    },
    body: JSON.stringify({
      model: AI_CONFIG.model,
      messages: messages,
      temperature: 0.7,
      stream: false,
    }),
  });

  if (!resp.ok) {
    const errData = await resp.json().catch(() => ({}));
    const errMsg = (errData.error && errData.error.message) || `HTTP ${resp.status}`;
    throw new Error(errMsg);
  }

  const data = await resp.json();
  return (data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content) || "";
}

// 把底层错误转成用户能看懂的中文提示
function aiErrorMessage(error) {
  const m = (error && error.message) || "";
  if (/401|invalid.*key|authentication/i.test(m)) return "API Key 无效或未授权，请检查配置。";
  if (/402|insufficient.*balance|余额/i.test(m)) return "DeepSeek 账户余额不足，请前往充值。";
  if (/429|rate.?limit/i.test(m)) return "请求过于频繁，请稍后再试。";
  if (/network|fetch|failed to fetch|CORS|timeout/i.test(m)) return "网络请求失败，请检查网络连接后重试。";
  return "AI 分析失败，请稍后重试。";
}

// ---------- 能力一：AI 生成个性化改善计划（计划模块的主线来源） ----------
// 计划主要由 AI 根据睡眠数据生成，去掉 AI 就没有「计划」这个核心模块 → 不可替代
async function runAIPlan() {
  const summary = buildSleepSummary();
  if (!summary) {
    showToast("还没有睡眠记录，先记几晚吧 🌙");
    return;
  }

  aiPlanBtn.disabled = true;
  aiPlanBtn.textContent = "生成中…";
  aiPlanResult.hidden = false;
  aiPlanResult.innerHTML = '<p class="ai-loading">AI 正在结合你的睡眠数据生成个性化改善计划…</p>';

  const systemPrompt =
    "你是一位专业的睡眠健康教练。请基于用户提供的睡眠统计数据，生成 3-5 条个性化改善计划。" +
    "每条计划必须：1) 具体、可执行、可打卡；2) 与用户数据中暴露的问题直接相关；3) 以短句形式给出（15字以内）。" +
    "严格按以下 JSON 数组格式输出，不要输出任何其他文字，不要用 markdown 代码块包裹：\n" +
    '[{"title":"计划内容","reason":"为什么这条计划针对你的数据问题"}]';

  const userPrompt =
    "以下是我最近的睡眠数据（已脱敏，仅统计信息）：\n" +
    JSON.stringify(summary, null, 2) +
    "\n\n请根据这些数据，为我生成个性化的改善计划（JSON 数组格式）。";

  try {
    const answer = await callDeepSeek(systemPrompt, userPrompt);
    if (answer.trim()) {
      renderPlanCards(answer, aiPlanResult);
    } else {
      aiPlanResult.innerHTML = '<p class="ai-error">AI 返回为空，请稍后重试。</p>';
    }
  } catch (error) {
    aiPlanResult.innerHTML = '<p class="ai-error">' + aiErrorMessage(error) + "</p>";
    console.error("AI 生成计划失败：", error);
  } finally {
    aiPlanBtn.disabled = false;
    aiPlanBtn.textContent = "✨ AI 生成个性化计划";
  }
}

// ---------- 能力二：AI 睡眠周报（趋势页的收口，把「看数据」变成「得到结论」） ----------
// 去掉 AI，趋势页只剩折线图而没有「结论」，核心价值明显下降
async function runAIReport() {
  const summary = buildSleepSummary();
  if (!summary) {
    showToast("还没有睡眠记录，先记几晚吧 🌙");
    return;
  }

  aiReportBtn.disabled = true;
  aiReportBtn.textContent = "生成中…";
  aiReportResult.hidden = false;
  aiReportResult.innerHTML = '<p class="ai-loading">AI 正在分析你的睡眠趋势，生成结构化周报…</p>';

  const systemPrompt =
    "你是一位专业的睡眠健康教练。请基于用户提供的睡眠统计数据，生成一份结构化的睡眠周报。" +
    "要求：1) 用中文；2) 严格按以下 JSON 格式输出，不要输出任何其他文字，不要用 markdown 代码块包裹：\n" +
    '{"summary":"一段趋势总结","problems":["问题1","问题2"],"nextWeek":["下周可执行的建议1","建议2"]}' +
    "3) summary 概括整体睡眠趋势（时长、质量、规律性、入睡时间的变化）；" +
    "4) problems 列出 2-4 个从数据中暴露的问题；" +
    "5) nextWeek 给出 2-4 条下周可执行的改善建议，每条必须是 15 字以内的短句（可直接作为打卡计划）；" +
    "6) 不要编造数据，仅基于给定数据推断。";

  const userPrompt =
    "以下是我最近的睡眠数据（已脱敏，仅统计信息）：\n" +
    JSON.stringify(summary, null, 2) +
    "\n\n请为我生成一份结构化睡眠周报（JSON 格式）。";

  try {
    const answer = await callDeepSeek(systemPrompt, userPrompt);
    if (answer.trim()) {
      renderReport(answer, aiReportResult);
    } else {
      aiReportResult.innerHTML = '<p class="ai-error">AI 返回为空，请稍后重试。</p>';
    }
  } catch (error) {
    aiReportResult.innerHTML = '<p class="ai-error">' + aiErrorMessage(error) + "</p>";
    console.error("AI 生成周报失败：", error);
  } finally {
    aiReportBtn.disabled = false;
    aiReportBtn.textContent = "✨ AI 生成本周睡眠复盘";
  }
}

// 渲染结构化周报：摘要 + 问题清单 + 下周建议
function renderReport(raw, container) {
  container.hidden = false;
  container.textContent = "";

  let report = null;
  try {
    const cleaned = raw.replace(/```json|```/g, "").trim();
    const obj = JSON.parse(cleaned);
    if (obj && typeof obj === "object") report = obj;
  } catch (e) {
    report = null;
  }

  if (!report) {
    // 解析失败，退回纯文本渲染
    renderPlainText(raw, container);
    return;
  }

  if (report.summary) {
    const sec = document.createElement("div");
    sec.className = "ai-report-sec";
    const h = document.createElement("div");
    h.className = "ai-report-title";
    h.textContent = "📊 趋势总结";
    const p = document.createElement("p");
    p.className = "ai-para";
    p.textContent = report.summary;
    sec.appendChild(h);
    sec.appendChild(p);
    container.appendChild(sec);
  }

  if (Array.isArray(report.problems) && report.problems.length) {
    const sec = document.createElement("div");
    sec.className = "ai-report-sec";
    const h = document.createElement("div");
    h.className = "ai-report-title";
    h.textContent = "⚠️ 暴露的问题";
    const ul = document.createElement("ul");
    ul.className = "ai-report-list";
    report.problems.forEach((x) => {
      const li = document.createElement("li");
      li.textContent = x;
      ul.appendChild(li);
    });
    sec.appendChild(h);
    sec.appendChild(ul);
    container.appendChild(sec);
  }

  if (Array.isArray(report.nextWeek) && report.nextWeek.length) {
    const sec = document.createElement("div");
    sec.className = "ai-report-sec";
    const h = document.createElement("div");
    h.className = "ai-report-title";
    h.textContent = "🎯 下周建议（可一键转成打卡计划）";
    const ul = document.createElement("ul");
    ul.className = "ai-report-list";
    report.nextWeek.forEach((x) => {
      const li = document.createElement("li");
      li.className = "ai-report-item";

      const text = document.createElement("span");
      text.className = "ai-report-item-text";
      text.textContent = x;

      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "ai-report-add-btn";
      btn.textContent = "＋ 转成计划";
      btn.addEventListener("click", () => addReportPlan(x, btn));

      li.appendChild(text);
      li.appendChild(btn);
      ul.appendChild(li);
    });
    sec.appendChild(h);
    sec.appendChild(ul);
    container.appendChild(sec);
  }
}

// 把周报里的「下周建议」一键转成打卡计划（打通「周报 → 计划」链路）
function addReportPlan(text, btn) {
  const title = (text || "").trim();
  if (!title) return;

  const existing = load(KEYS.plans).map((p) => p.title);
  if (existing.includes(title)) {
    showToast("该计划已存在");
    return;
  }

  const plans = load(KEYS.plans);
  plans.push({ id: uid(), title, status: "doing", source: "ai" });
  save(KEYS.plans, plans);

  btn.disabled = true;
  btn.textContent = "已加入 ✓";
  renderPlans();
  renderCheckins();
  renderPlanRecommend();
  showToast("已加入「我的计划」");
}

// 纯文本兜底渲染
function renderPlainText(raw, container) {
  const blocks = raw.split(/\n+/).filter((b) => b.trim());
  blocks.forEach((block) => {
    const p = document.createElement("p");
    p.className = "ai-para";
    const isList = /^[-•*]\s+/.test(block);
    let html = block.replace(/^[-•*]\s+/, "");
    html = html.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");
    if (isList) html = "• " + html;
    p.innerHTML = html;
    container.appendChild(p);
  });
}

aiPlanBtn.addEventListener("click", runAIPlan);
aiReportBtn.addEventListener("click", runAIReport);

// ---------- 连续打卡里程碑 ----------
// 计算"连续完成全部计划"的天数（从今天往前，每天都把进行中的计划全部打卡完才算一天）
function calcStreak() {
  const checkins = load(KEYS.checkins);
  const plans = load(KEYS.plans).filter((p) => p.status === "doing");
  if (plans.length === 0) return { streak: 0, todayFull: false, yesterdayFull: false };

  const fullOn = (date) => {
    const planIds = plans.map((p) => p.id);
    const dayCheckins = checkins.filter((c) => c.date === date && c.done);
    return planIds.every((id) => dayCheckins.some((c) => c.planId === id));
  };

  const t = today();
  const todayFull = fullOn(t);
  const yesterdayFull = fullOn(dateOffset(1));

  // 从昨天（或今天，若今天已完成）开始往前数连续天数
  let streak = 0;
  let day = todayFull ? 0 : 1; // 今天完成从今天开始数；否则从昨天开始
  while (fullOn(dateOffset(day))) {
    streak++;
    day++;
  }

  return { streak, todayFull, yesterdayFull };
}

function renderStreak() {
  const { streak, todayFull, yesterdayFull } = calcStreak();
  const plans = load(KEYS.plans).filter((p) => p.status === "doing");

  if (plans.length === 0) {
    streakBanner.hidden = true;
    return;
  }

  // 今日全部完成 → 庆祝 + 里程碑
  if (todayFull) {
    streakBanner.hidden = false;
    streakBanner.className = "streak-banner full";
    let msg = `🎉 今日全部完成！已连续坚持 ${streak} 天`;
    if (streak >= 3) msg = `🔥 连续 ${streak} 天！坚持得很棒，继续保持`;
    if (streak >= 7) msg = `🏆 连续 ${streak} 天达成一周里程碑！你正在养成好习惯`;
    if (streak >= 30) msg = `👑 连续 ${streak} 天！这已经是你生活的一部分了`;
    streakBanner.textContent = msg;
    return;
  }

  // 今日未完成 → 若昨天有连续记录，给鼓励；否则只提示进度
  if (streak > 0 && yesterdayFull) {
    streakBanner.hidden = false;
    streakBanner.className = "streak-banner encourage";
    streakBanner.textContent = `💪 已完成 ${streak} 天连续记录，今天再坚持一下就续上了`;
  } else {
    streakBanner.hidden = true;
  }
}

// ---------- 数据备份（导出 / 导入） ----------
function collectAllData() {
  return {
    app: "sleep-coach",
    version: 1,
    exportedAt: new Date().toISOString(),
    records: load(KEYS.records),
    plans: load(KEYS.plans),
    checkins: load(KEYS.checkins),
  };
}

function showBackupHint(msg, isError) {
  backupHint.textContent = msg;
  backupHint.className = "backup-hint" + (isError ? " error" : "");
  backupHint.hidden = false;
}

exportBtn.addEventListener("click", () => {
  const data = collectAllData();
  const total = data.records.length + data.plans.length + data.checkins.length;
  if (total === 0) {
    showBackupHint("暂无数据可导出，先记录几晚吧。", true);
    return;
  }

  const json = JSON.stringify(data, null, 2);
  const blob = new Blob([json], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `睡眠改善教练备份_${today()}.json`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);

  showBackupHint(`已导出：${data.records.length} 条记录、${data.plans.length} 个计划、${data.checkins.length} 条打卡。`, false);
});

importBtn.addEventListener("click", () => {
  importFile.click();
});

importFile.addEventListener("change", () => {
  const file = importFile.files[0];
  if (!file) return;

  const reader = new FileReader();
  reader.onload = async () => {
    try {
      const data = JSON.parse(reader.result);
      // 格式校验：必须包含 records 数组，且记录字段完整
      if (!data || data.app !== "sleep-coach" || !Array.isArray(data.records)) {
        showBackupHint("导入失败：文件不是有效的睡眠教练备份。", true);
        return;
      }

      const records = data.records || [];
      const plans = data.plans || [];
      const checkins = data.checkins || [];
      const total = records.length + plans.length + checkins.length;
      const tip = `将导入 ${records.length} 条记录、${plans.length} 个计划、${checkins.length} 条打卡，并覆盖当前数据。确定继续吗？`;
      const ok = await showConfirm(tip, "导入", "取消");
      if (!ok) {
        importFile.value = "";
        return;
      }

      save(KEYS.records, records);
      save(KEYS.plans, plans);
      save(KEYS.checkins, checkins);
      renderAll();
      showBackupHint(`导入成功：共 ${total} 条数据。`, false);
    } catch (e) {
      showBackupHint("导入失败：文件内容无法解析。", true);
    }
    importFile.value = "";
  };
  reader.onerror = () => {
    showBackupHint("导入失败：无法读取文件。", true);
    importFile.value = "";
  };
  reader.readAsText(file);
});

// ---------- 睡前提醒（系统通知，可复用 Notify 模块） ----------
const REMINDER_ID = 1001;

function showReminderStatus(msg, isError) {
  reminderStatus.textContent = msg;
  reminderStatus.className = "reminder-status" + (isError ? " error" : "");
  reminderStatus.hidden = false;
}

reminderSetBtn.addEventListener("click", async () => {
  const t = reminderTime.value;
  if (!t) {
    showReminderStatus("请先选择一个提醒时间。", true);
    return;
  }
  const [h, m] = t.split(":").map(Number);

  reminderSetBtn.disabled = true;
  reminderSetBtn.textContent = "设置中…";

  try {
    // 1) 请求通知权限
    const granted = await Notify.requestPermission();
    if (!granted) {
      showReminderStatus("未获得通知权限，请在系统设置里允许通知后重试。", true);
      return;
    }

    // 2) 设置每天定时提醒
    const ok = await Notify.scheduleDaily({
      id: REMINDER_ID,
      title: "睡眠教练",
      body: "该准备睡觉啦，放下手机，早点休息 🌙",
      hour: h,
      minute: m,
    });

    // 3) 无论定时是否真正生效，都补发一条立即通知让用户立刻感知
    await Notify.send({ id: Date.now(), title: "睡眠教练", body: `已开启每天 ${t} 的睡前提醒 🌙` });

    if (ok) {
      showReminderStatus(`已开启每天 ${t} 的睡前提醒 ✅`, false);
    } else {
      showReminderStatus(
        `当前环境支持立即通知，但定时提醒需在安装版 App 中使用（浏览器不支持后台定时）。`,
        false
      );
    }
  } catch (e) {
    showReminderStatus("设置提醒失败，请稍后重试。", true);
    console.error("设置提醒失败：", e);
  } finally {
    reminderSetBtn.disabled = false;
    reminderSetBtn.textContent = "开启提醒";
  }
});

// ---------- 路由（导航栏每个内容 = 独立页面，用 URL hash 区分） ----------
const navButtons = document.querySelectorAll(".nav-btn");
const rangeButtons = document.querySelectorAll(".range-btn");

// 支持的页面名 → 面板 id
const ROUTES = ["record", "trend", "analysis", "plan"];

// 从 hash 解析当前页面名，非法则回退到 record
function currentRoute() {
  const h = location.hash.replace(/^#\/?/, "");
  return ROUTES.includes(h) ? h : "record";
}

// 切换到指定页面：高亮导航、显示面板、触发对应渲染
function switchTab(name) {
  navButtons.forEach((b) => {
    b.classList.toggle("active", b.getAttribute("href") === "#/" + name);
  });
  document.querySelectorAll(".tab-panel").forEach((p) => {
    p.hidden = p.id !== "panel-" + name;
  });
  if (name === "trend") renderTrend();
  if (name === "analysis") { renderMonthlyReview(); renderNapAnalysis(); renderAnalysis(); renderSuggestions(); }
  if (name === "plan") renderPlanRecommend();
  // 切换页面后滚动到顶部，模拟新页面
  window.scrollTo({ top: 0, behavior: "auto" });
}

// 根据当前 hash 渲染
function route() {
  switchTab(currentRoute());
}

rangeButtons.forEach((btn) => {
  btn.addEventListener("click", () => {
    currentRange = Number(btn.dataset.range);
    rangeButtons.forEach((b) => b.classList.toggle("active", b === btn));
    renderTrend();
  });
});

// 监听 hash 变化（前进/后退/手动改地址），实现页面级导航
window.addEventListener("hashchange", route);

// ---------- 统一渲染 ----------
function renderAll() {
  renderRecords();
  renderPlans();
  renderCheckins();
  renderPlanRecommend();
  // 只渲染当前页面需要的内容，避免操作隐藏面板
  const name = currentRoute();
  if (name === "trend") renderTrend();
  if (name === "analysis") { renderMonthlyReview(); renderNapAnalysis(); renderAnalysis(); renderSuggestions(); }
}

// ---------- 全屏均匀分布的流星 ----------
// 用 CSS 变量驱动统一 keyframes，每颗流星从屏幕上半区出发、统一从右往左下落，
// 角度/速度/相位各异，保证全屏各位置都有流星、拖尾方向与下落方向严格相反
function spawnShootingStars() {
  const COUNT = 10; // 流星总数
  const layer = document.createElement("div");
  layer.style.cssText = "position:fixed;inset:0;pointer-events:none;z-index:0;overflow:hidden;";
  document.body.appendChild(layer);

  for (let i = 0; i < COUNT; i++) {
    const star = document.createElement("span");
    star.className = "shooting-star";

    const vw = window.innerWidth;
    const vh = window.innerHeight;

    // 起点：屏幕上半区、偏右侧出发（因为统一向左下落，从右侧起点划向左下方更有空间）
    const sx = vw * (0.4 + Math.random() * 0.6);  // 40%~100% 屏宽（偏右）
    const sy = Math.random() * vh * 0.55;          // 纵向 0~55%

    // 下落角度：所有流星方向一致，统一从右往左下方划落（固定 -40° 偏角）
    const angleDeg = -40; // 固定角度，保证方向完全一致、平行划落

    // 划过长度：纵向距离固定为屏高的一半以上，水平位移由角度决定
    const len = (0.5 + Math.random() * 0.5) * vh;  // 竖直分量 50%~100% 屏高
    const angleRad = (angleDeg * Math.PI) / 180;
    const moveY = len;                                  // 向下（正）
    const moveX = len * Math.tan(angleRad);             // 向左（负）

    // 周期与相位：周期加长、负延迟错峰，让流星更稀疏、出现更有间歇感
    const dur = 9 + Math.random() * 7;       // 9s ~ 16s
    const delay = -Math.random() * dur;      // 负延迟，立即处于不同相位

    // 大小：远近层次
    const scale = 0.5 + Math.random() * 0.9; // 0.5 ~ 1.4

    // 尾巴角度：尾巴默认从头部指向正左（180°），要指向运动反方向，
    // 需旋转「运动方向角 θ」度（反方向 = θ+180°，默认已占 180°，故旋转 θ）
    const theta = Math.atan2(moveY, moveX);
    const tailDeg = (theta * 180) / Math.PI;

    star.style.setProperty("--sx", sx.toFixed(1) + "px");
    star.style.setProperty("--sy", sy.toFixed(1) + "px");
    star.style.setProperty("--dx", moveX.toFixed(1) + "px");
    star.style.setProperty("--dy", moveY.toFixed(1) + "px");
    star.style.setProperty("--dur", dur.toFixed(2) + "s");
    star.style.setProperty("--delay", delay.toFixed(2) + "s");
    star.style.setProperty("--scale", scale.toFixed(2));
    star.style.setProperty("--tail-rot", tailDeg.toFixed(2) + "deg");

    layer.appendChild(star);
  }
}
spawnShootingStars();

// ---------- 初始化 ----------
// 接入可复用模块：示例数据一键填充 + 首次使用引导
SeedData.init({
  storageKey: "sleepCoach.seeded",
  hasData: () => load(KEYS.records).length > 0,
  buildSample: buildSampleRecords,
  saveSample: (data) => { save(KEYS.records, data); renderRecords(); renderAll(); },
  refresh: () => { renderRecords(); renderAll(); },
  toast: showToast,
  guideTitle: "第一次使用？先体验一下",
  guideText: "还没有睡眠记录。可以先填充 14 晚示例数据，立刻看到趋势、周报和 AI 计划的全貌；记满 3 晚后 AI 就能给你更靠谱的建议。",
  sampleLabel: "✨ 一键填充示例数据",
  skipLabel: "先自己记录",
});

// 接入可复用模块：系统通知（睡前提醒）
Notify.init();

buildHabitTags();
dateInput.value = today();
// 先根据 URL hash 显示对应页面，再渲染数据（保证刷新后停留在当前页）
route();
renderAll();

// 异步初始化本地 SQLite，就绪后同步业务表并重新渲染
initSqlite().then(() => {
  if (_sqliteReady) {
    syncBusinessTables().then(() => renderAll());
  }
});

// 注册 Service Worker（需 http/https/localhost 访问）
// updateViaCache: 'none' 确保 SW 脚本本身总是重新拉取，避免更新后仍用旧缓存
if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("./sw.js", { updateViaCache: "none" }).catch(() => {});
}
