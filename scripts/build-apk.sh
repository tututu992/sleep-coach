#!/bin/bash
# 睡眠改善教练 —— 安卓 APK 打包脚本
# 用法（在项目根目录执行）：
#   bash scripts/build-apk.sh
#
# 前置条件：
#   1. 已安装 Android Studio（含 JDK + Android SDK）
#   2. 已设置 ANDROID_HOME 或 Android Studio 默认 SDK 路径

set -e

cd "$(dirname "$0")/.."

echo "=== 1. 同步前端到 www/ ==="
npm run sync

echo "=== 2. 同步 Capacitor 配置与插件 ==="
npx cap sync android

echo "=== 3. 生成安卓工程（首次） ==="
if [ ! -d "android" ]; then
  npx cap add android
fi

echo "=== 4. 打包 debug APK ==="
cd android
if [ -f "./gradlew" ]; then
  ./gradlew assembleDebug
elif [ -f "./gradlew.bat" ]; then
  ./gradlew.bat assembleDebug
else
  echo "未找到 gradlew，请确认 android 工程已生成"
  exit 1
fi

echo ""
echo "=== 打包完成 ==="
echo "APK 路径：android/app/build/outputs/apk/debug/app-debug.apk"
