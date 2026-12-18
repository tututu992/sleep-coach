/**
 * notify.js —— 可复用的「系统通知 / 定时提醒」模块
 *
 * 零依赖、配置驱动、多端降级：
 *   1) 原生环境（Capacitor）：优先用 @capacitor/local-notifications 插件
 *   2) 浏览器：降级用 Web Notification API
 *   3) 都不支持：静默跳过（不报错、不崩溃）
 *
 * 解决的问题：
 *   课程要求「真正使用本地能力」——系统通知是最直观的本地能力之一。
 *   例如睡前提醒：「该准备睡觉啦」，用原生通知在后台也能弹出。
 *
 * 用法（在 app.js 里接入）：
 *
 *   Notify.init({
 *     // 可选：传入 Capacitor LocalNotifications 插件实例（原生环境）
 *     // 不传则自动尝试 window.Capacitor.Plugins.LocalNotifications
 *   });
 *
 *   // 请求权限（浏览器需在用户手势里调用）
 *   await Notify.requestPermission();
 *
 *   // 立即发送一条通知
 *   await Notify.send({
 *     title: "睡眠教练",
 *     body: "该准备睡觉啦 🌙",
 *   });
 *
 *   // 定时提醒：每天 23:30 提醒
 *   await Notify.scheduleDaily({
 *     id: 1,
 *     title: "睡眠教练",
 *     body: "睡前提醒：放下手机，准备入睡",
 *     hour: 23,
 *     minute: 30,
 *   });
 *
 *   // 取消
 *   await Notify.cancel(1);
 *   await Notify.cancelAll();
 *
 * 注意：
 *   - 原生本地通知需要安装 @capacitor/local-notifications 插件
 *   - 浏览器 Notification 需要 HTTPS 或 localhost
 */

(function (global) {
  "use strict";

  var _plugin = null;

  // 尝试拿到原生通知插件
  function getPlugin() {
    if (_plugin) return _plugin;
    try {
      var cap = global.Capacitor;
      if (cap && cap.Plugins && cap.Plugins.LocalNotifications) {
        _plugin = cap.Plugins.LocalNotifications;
      }
    } catch (e) {
      _plugin = null;
    }
    return _plugin;
  }

  // 浏览器 Notification 是否可用
  function webNotificationSupported() {
    return typeof global.Notification !== "undefined";
  }

  // 请求权限
  async function requestPermission() {
    // 原生插件
    var p = getPlugin();
    if (p && typeof p.requestPermissions === "function") {
      try {
        const r = await p.requestPermissions();
        return r && r.display === "granted";
      } catch (e) {
        // 继续尝试浏览器
      }
    }
    // 浏览器
    if (webNotificationSupported()) {
      try {
        if (Notification.permission === "granted") return true;
        if (Notification.permission === "denied") return false;
        const perm = await Notification.requestPermission();
        return perm === "granted";
      } catch (e) {
        return false;
      }
    }
    return false;
  }

  // 立即发送一条通知
  async function send(opts) {
    opts = opts || {};
    const title = opts.title || "提醒";
    const body = opts.body || "";

    var p = getPlugin();
    if (p && typeof p.schedule === "function") {
      try {
        // 原生本地通知：trigger at 当前时间（立即）
        await p.schedule({
          notifications: [
            {
              id: opts.id || Date.now(),
              title: title,
              body: body,
              schedule: { at: new Date(Date.now() + 1000) },
            },
          ],
        });
        return true;
      } catch (e) {
        // 继续尝试浏览器
      }
    }

    // 浏览器
    if (webNotificationSupported() && Notification.permission === "granted") {
      try {
        new Notification(title, { body: body });
        return true;
      } catch (e) {
        return false;
      }
    }

    return false;
  }

  // 每天定时提醒（hour/minute 为 24 小时制）
  async function scheduleDaily(opts) {
    opts = opts || {};
    const id = opts.id || 1;
    const title = opts.title || "提醒";
    const body = opts.body || "";
    const hour = opts.hour != null ? opts.hour : 23;
    const minute = opts.minute != null ? opts.minute : 0;

    var p = getPlugin();
    if (p && typeof p.schedule === "function") {
      try {
        await p.schedule({
          notifications: [
            {
              id: id,
              title: title,
              body: body,
              schedule: {
                on: { hour: hour, minute: minute },
                allowWhileIdle: true,
              },
            },
          ],
        });
        return true;
      } catch (e) {
        return false;
      }
    }

    // 浏览器不支持可靠的定时通知，返回 false 表示「未生效」（不崩溃）
    return false;
  }

  async function cancel(id) {
    var p = getPlugin();
    if (p && typeof p.cancel === "function") {
      try {
        await p.cancel({ notifications: [{ id: id }] });
        return true;
      } catch (e) {
        return false;
      }
    }
    return false;
  }

  async function cancelAll() {
    var p = getPlugin();
    if (p && typeof p.cancelAll === "function") {
      try {
        await p.cancelAll();
        return true;
      } catch (e) {
        return false;
      }
    }
    return false;
  }

  function init(options) {
    if (options && options.plugin) {
      _plugin = options.plugin;
    }
  }

  // 当前可用的通知能力（供调用方判断 UI 提示）
  function capability() {
    if (getPlugin()) return "native";
    if (webNotificationSupported()) return "web";
    return "none";
  }

  global.Notify = {
    init: init,
    requestPermission: requestPermission,
    send: send,
    scheduleDaily: scheduleDaily,
    cancel: cancel,
    cancelAll: cancelAll,
    capability: capability,
  };
})(typeof window !== "undefined" ? window : this);
