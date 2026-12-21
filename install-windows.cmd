@echo off
setlocal EnableExtensions DisableDelayedExpansion
chcp 65001 >nul
pushd "%~dp0"
if errorlevel 1 goto path_error
if defined ZHIYE_NODE goto run
if exist "%~dp0runtime\node\node.exe" (
  set "ZHIYE_NODE=%~dp0runtime\node\node.exe"
) else (
  set "ZHIYE_NODE=node"
)
:run
"%ZHIYE_NODE%" scripts\install.mjs %*
set "ZHIYE_RESULT=%ERRORLEVEL%"
if "%ZHIYE_RESULT%"=="0" goto installed
echo.
echo 脚本未完成。请查看上方信息。
echo 如果提示找不到 node，请安装 Node.js 24（24.11 或更高的 24.x），然后重新打开此窗口。
echo 下载页面：https://nodejs.org/en/download
echo.
pause
popd
exit /b %ZHIYE_RESULT%
:installed
echo.
echo 安装完成，按任意键关闭；以后双击 start-windows.cmd 启动。
pause
:success
popd
exit /b 0
:path_error
echo 无法进入程序文件夹。请先完整解压到可写目录再运行。
pause
exit /b 1
