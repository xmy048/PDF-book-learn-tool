# 恢复开发手册

## 1. 建立可回退的基线

先按 [README](README.md) 检出归档并新建工作分支。下文命令均以本归档的 `source/` 为工作目录。若手里只有本地归档文件夹，直接进入其 source 即可。不要从自己正在用的学习项目中复制任何文件。

构建环境：Ubuntu 24.04 x64，Node 24.24.0（含 npm，见 .nvmrc），Python 3.12、curl、unzip、dpkg-deb。确认 `node -v` 和 `python3 --version`；若系统 Python 太旧，选择对应版本的解释器。

```bash
npm ci --no-audit --no-fund
npm run typecheck
npm run build
node node_modules/vitest/vitest.mjs run
```

按顺序执行，资源测试会读 dist/web。缺少构建输出时不要直接启动测试。锁文件是基线，第一次恢复不要执行 npm update。

## 2. 生成安装包

```bash
python3 scripts/build-desktop.py --platform linux
python3 scripts/build-desktop.py --platform win32
(cd release && sha256sum -c *.sha256)
```

省略 --platform 可以一次构建两个平台。首次运行会下载依赖，缓存默认位于 ~/.cache/zhiye-build；--cache 和 --out 可自定义。--prefetch 只预取 npm 依赖，不包含 Electron 与 Node 发行文件。如果下载中断，可将与脚本中 SHA-256 一致的原始压缩文件按以下名称放入缓存再运行。校验不一致先检查来源，勿关闭校验。

| 平台 | Electron | Node |
| --- | --- | --- |
| linux | electron-v45.8.2-linux-x64.zip | node-v24.24.0-linux-x64.tar.xz |
| win32 | electron-v45.8.2-win32-x64.zip | node-v24.24.0-win-x64.zip |

归档前生成过的两个产物（仅作历史对照，未随 Git 提交）：

| 文件 | 当时 SHA-256 |
| --- | --- |
| zhiye-desktop-preview_0.1.0_amd64.deb | f63de4b5a88a593d74e846945a324862b24646c8d576680638f454116becc714 |
| ZhiYe-Preview-0.1.0-Windows-x64.zip | 1b332c2617b9a52a05711d3dabd2d6ac31cc7a0d8cf7f5deddecfb2475a073eb |

重打包时文件时间等元数据可能变化，不要求新包摘要等于历史值。使用同次生成的校验文件，另做功能验收。

## 3. 测试和已知状态

Linux 桌面环境中先关闭其他桌面预览版，确认 33211 未占用。在测试机安装生成的 deb 后执行：

```bash
node scripts/smoke-desktop.cjs /opt/zhiye-preview/zhiye-preview
```

脚本使用临时 XDG 目录和合成 PDF。仅按 Linux 流程使用；在 Windows 运行前先补齐 LOCALAPPDATA 的临时隔离。另可运行 `node node_modules/@playwright/test/cli.js test` 进行网页回归，需要相应 Chromium；跨版测试需将 ZHIYE_TEST_LEGACY 指向单独构建的 f9d60a6 干净副本，未提供时会跳过。禁止指向日用安装目录。

| 项目 | 实际状态 |
| --- | --- |
| 归档时的干净源副本 | npm ci、类型检查、前端构建、后端打包通过；19 个测试文件共 104 项通过。前端资源、后端入口、桌面入口和字体与此前 Windows 包逐字节一致 |
| 此前 Ubuntu 桌面预览 | 解包到临时目录，在虚拟桌面验证窗口、未授权请求被拒、二次启动、创建项目、导入并显示 PDF、关闭释放项目锁；仅模拟安装，未正式安装到日用环境 |
| 此前 Windows 便携包 | 压缩包校验及 Node、sharp、PDF worker 文件检查通过，未在 Windows 实机启动 |
| 归档期间 | 未重装桌面版，未迁移个人数据，未重新跑桌面端到端测试 |

## 4. 以后优先做什么

1. 在隔离账号完成 Ubuntu 实际安装、菜单启动、卸载和重装保留项目测试。在 Windows 10/11 x64 上验证中文路径、文件选择、桌面窗口、导出下载、PDF 批注和关闭后重开。
2. 复测重复启动、端口占用、启动超时、子进程意外退出、未保存时关闭和备份期间退出。存储检查未通过先停下，保留合成样例，勿覆盖任何已有库。
3. 如网页版已有新功能，先比较归档的 source/apps、packages 与新主线。适配桌面会话头、就绪/关闭消息、数据库 worker 路径和打包依赖，再决定是否复用主线。不要将整个旧快照覆盖新版。
4. 正式发布前再评估运行时升级、Windows 安装器和签名。核对每个包的文件清单、许可、无私人路径和空书架；只分发发布产物。
