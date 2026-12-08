@echo off
chcp 65001 >nul
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo 未找到 Node.js。此程序使用电脑已有的 Node 环境，请在已安装 Node.js 的电脑运行。
  pause
  exit /b 1
)
node "%~dp0server.cjs" --open
pause
