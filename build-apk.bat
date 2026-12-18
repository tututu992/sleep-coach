@echo off
chcp 65001 >nul
REM 睡眠改善教练 —— 安卓 APK 打包脚本（Windows）
REM 双击运行，或在项目根目录执行 build-apk.bat
REM 前置：已安装 Android Studio（含 JDK + Android SDK）

cd /d "%~dp0.."

echo === 1. 同步前端到 www/ ===
call npm run sync

echo === 2. 同步 Capacitor 配置与插件 ===
call npx cap sync android

echo === 3. 生成安卓工程（首次） ===
if not exist "android" (
  call npx cap add android
)

echo === 4. 打包 debug APK ===
cd android
if exist "gradlew.bat" (
  call gradlew.bat assembleDebug
) else (
  echo 未找到 gradlew.bat，请确认 android 工程已生成
  exit /b 1
)

echo.
echo === 打包完成 ===
echo APK 路径：android\app\build\outputs\apk\debug\app-debug.apk
pause
