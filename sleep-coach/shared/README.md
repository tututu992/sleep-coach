# shared/ —— 可复用前端功能模块

零依赖、配置驱动的通用模块，可直接拷贝到任何新项目使用。

## 模块清单

| 文件 | 用途 | 解决的问题 |
|---|---|---|
| `seed-data.js` | 示例数据一键填充 + 首次使用引导 | 冷启动：新用户/评审一键填充数据，立刻看到完整功能 |
| `notify.js` | 系统通知 / 定时提醒 | 本地能力：睡前提醒等，多端降级（原生/浏览器） |

---

## 1. seed-data.js（示例数据 + 引导）

### 接入步骤

1. 在 HTML 里引入（在业务脚本之前）：
   ```html
   <script src="../shared/seed-data.js"></script>
   ```

2. 在业务脚本里初始化：
   ```js
   SeedData.init({
     storageKey: "myApp.seeded",
     hasData: () => load("records").length > 0,   // 是否已有真实数据
     buildSample: () => [...],                    // 返回示例数据数组
     saveSample: (data) => save("records", data), // 写入你的存储
     refresh: () => renderAll(),                  // 填充后刷新界面
     toast: (msg) => showToast(msg),              // 提示
     guideText: "记满 3 晚后，AI 就能给你靠谱的建议",
     guideTitle: "第一次使用？先体验一下",
     sampleLabel: "✨ 一键填充示例数据",
     skipLabel: "先自己记录",
   });
   ```

3. 在空状态容器里渲染引导：
   ```js
   SeedData.render(emptyStateContainer);
   ```

### 行为

- 无数据 + 未跳过 → 显示「引导 + 一键填充」区块
- 点填充 → 写入示例数据 + 刷新 + 标记已引导
- 点跳过 → 标记已跳过，不再打扰
- `SeedData.reset()` → 重置引导状态（清空数据后重新展示）

---

## 2. notify.js（系统通知）

### 接入步骤

1. 引入：
   ```html
   <script src="../shared/notify.js"></script>
   ```

2. 初始化（可选，原生环境传入插件实例）：
   ```js
   Notify.init();
   ```

3. 请求权限（浏览器需在用户点击等手势里调用）：
   ```js
   await Notify.requestPermission();
   ```

4. 使用：
   ```js
   // 立即通知
   await Notify.send({ title: "睡眠教练", body: "该准备睡觉啦 🌙" });

   // 每天 23:30 定时提醒
   await Notify.scheduleDaily({ id: 1, title: "睡眠教练", body: "放下手机，准备入睡", hour: 23, minute: 30 });

   // 取消
   await Notify.cancel(1);
   await Notify.cancelAll();
   ```

### 降级链

| 环境 | 能力 |
|---|---|
| Capacitor 原生（已装 @capacitor/local-notifications） | 完整（后台定时、锁屏） |
| 浏览器（HTTPS/localhost） | Web Notification（仅立即通知，定时不可靠） |
| 都不支持 | 静默跳过，不崩溃 |

### 注意事项

- 原生定时通知需安装 `@capacitor/local-notifications` 插件
- 浏览器 Notification 需 HTTPS 或 localhost
- `Notify.capability()` 返回 `"native"` / `"web"` / `"none"`，可用于 UI 判断是否显示「开启提醒」入口

---

## 设计原则

1. **零依赖**：纯原生 JS，不依赖任何框架或库
2. **配置驱动**：所有业务差异通过 `init(options)` 注入，模块本身不含具体业务
3. **降级安全**：能力不支持时静默降级，绝不抛错、绝不阻塞主流程
4. **自包含**：单文件拷贝即用，无需额外配置
