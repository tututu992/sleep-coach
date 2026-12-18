/**
 * seed-data.js —— 可复用的「示例数据一键填充 + 首次使用引导」模块
 *
 * 零依赖、配置驱动，可接入任意前端项目。
 *
 * 解决的问题：
 *   1) 冷启动：新用户第一次打开一片空白，不知道能做什么（课程要求「第一版就要自带示例数据」）
 *   2) 演示：让评审/用户无需手动造数据，一键填充后立刻能看到完整功能全貌
 *
 * 用法（在 app.js 里接入）：
 *
 *   SeedData.init({
 *     storageKey: "myApp.seeded",          // 标记「是否已引导/已填充」的键
 *     hasData: () => myLoad("records").length > 0,  // 判断是否已有真实数据
 *     buildSample: () => [ ... ],          // 返回要填充的示例数据（数组）
 *     saveSample: (data) => { mySave("records", data); }, // 把示例数据写入你的存储
 *     refresh: () => renderAll(),          // 填充后刷新界面
 *     toast: (msg) => showToast(msg),      // 提示函数（可选）
 *     guideText: "记满 3 晚后，AI 就能给你靠谱的建议", // 引导文案（可选）
 *     sampleLabel: "体验示例数据",          // 按钮文案（可选）
 *     skipLabel: "先自己记录",             // 跳过按钮文案（可选）
 *   });
 *
 * 然后在你需要渲染「空状态」的地方调用：
 *   SeedData.render(containerElement);
 *
 * 该模块会在 hasData() 为 false 且尚未引导时，渲染一个「引导 + 一键填充」的区块；
 * 用户点填充后写入示例数据并刷新；点「先自己记录」则记录「已跳过」，之后不再打扰。
 */

(function (global) {
  "use strict";

  var cfg = null;
  var STATE_KEY_DEFAULT = "seedData.dismissed";

  function storage() {
    try {
      return global.localStorage;
    } catch (e) {
      return null;
    }
  }

  function isDismissed() {
    var s = storage();
    if (!s) return false;
    var key = (cfg && cfg.storageKey) || STATE_KEY_DEFAULT;
    try {
      return s.getItem(key) === "1";
    } catch (e) {
      return false;
    }
  }

  function setDismissed() {
    var s = storage();
    if (!s) return;
    var key = (cfg && cfg.storageKey) || STATE_KEY_DEFAULT;
    try {
      s.setItem(key, "1");
    } catch (e) {}
  }

  function clearDismissed() {
    var s = storage();
    if (!s) return;
    var key = (cfg && cfg.storageKey) || STATE_KEY_DEFAULT;
    try {
      s.removeItem(key);
    } catch (e) {}
  }

  // 是否应该展示引导（无数据 + 未跳过）
  function shouldShow() {
    if (!cfg) return false;
    if (isDismissed()) return false;
    try {
      return !cfg.hasData();
    } catch (e) {
      return false;
    }
  }

  // 一键填充示例数据
  function fill() {
    if (!cfg) return;
    var sample = cfg.buildSample();
    cfg.saveSample(sample);
    setDismissed(); // 填充后不再弹引导
    if (cfg.refresh) cfg.refresh();
    if (cfg.toast) cfg.toast("已填充示例数据，尽情体验吧 ✨");
  }

  function skip() {
    setDismissed();
    if (cfg.refresh) cfg.refresh();
  }

  // 渲染引导区块到指定容器；返回是否真的渲染了（用于调用方判断）
  function render(container) {
    if (!cfg || !container) return false;
    if (!shouldShow()) return false;

    container.textContent = "";

    var box = document.createElement("div");
    box.className = "seed-guide";

    var icon = document.createElement("div");
    icon.className = "seed-guide-icon";
    icon.textContent = "🌙";

    var title = document.createElement("div");
    title.className = "seed-guide-title";
    title.textContent = (cfg.guideTitle) || "第一次使用？先体验一下";

    var desc = document.createElement("p");
    desc.className = "seed-guide-desc";
    desc.textContent = cfg.guideText || "还没有数据，可以先填充示例数据，看看完整功能长什么样。";

    var actions = document.createElement("div");
    actions.className = "seed-guide-actions";

    var fillBtn = document.createElement("button");
    fillBtn.type = "button";
    fillBtn.className = "btn btn-primary seed-fill-btn";
    fillBtn.textContent = cfg.sampleLabel || "✨ 一键填充示例数据";
    fillBtn.addEventListener("click", fill);

    var skipBtn = document.createElement("button");
    skipBtn.type = "button";
    skipBtn.className = "btn btn-ghost seed-skip-btn";
    skipBtn.textContent = cfg.skipLabel || "先自己记录";
    skipBtn.addEventListener("click", skip);

    actions.appendChild(fillBtn);
    actions.appendChild(skipBtn);

    box.appendChild(icon);
    box.appendChild(title);
    box.appendChild(desc);
    box.appendChild(actions);
    container.appendChild(box);
    return true;
  }

  function init(options) {
    cfg = options || {};
  }

  // 重置引导状态（重新展示引导，常用于「清空数据」后）
  function reset() {
    clearDismissed();
  }

  global.SeedData = {
    init: init,
    render: render,
    shouldShow: shouldShow,
    fill: fill,
    skip: skip,
    reset: reset,
  };
})(typeof window !== "undefined" ? window : this);
