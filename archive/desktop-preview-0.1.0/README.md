# 知页桌面版 0.1.0 · 暂停开发，供日后恢复

**归档时间：2026-12-21。** 当前日常使用网页版。这里保存的是 Electron 桌面预览版的开发现场，不是软件安装目录，不会在运行仓库根目录的网页版时启动。无需把本目录合入 main。

| 要做什么 | 从哪里开始 |
| --- | --- |
| 了解选型、通信、存储、构建及退出逻辑 | [设计记录](DESIGN.md) |
| 从头构建 Ubuntu 和 Windows 包、复测、规划后续任务 | [恢复开发手册](RESUME.md) |
| 查看完整的可编辑源码、锁文件、测试及资源 | [source](source/) |
| 查看桌面窗口 / 后端入口 | [desktop-main.cjs](source/scripts/desktop-main.cjs) · [main.ts](source/apps/server/src/main.ts) · [app.ts](source/apps/server/src/app.ts) |
| 重新打包 / 桌面回归 | [build-desktop.py](source/scripts/build-desktop.py) · [smoke-desktop.cjs](source/scripts/smoke-desktop.cjs) |
| 核对归档源文件 | [SHA256SUMS](SHA256SUMS) |

## 将来如何接着做

从空目录执行。使用新分支继续开发，原归档留作回退点：

```bash
git clone --single-branch --branch archive/desktop-preview-0.1.0 https://github.com/xmy048/PDF-book-learn-tool.git zhiye-resume
cd zhiye-resume
git switch -c feat/resume-desktop
cd archive/desktop-preview-0.1.0
sha256sum -c SHA256SUMS --quiet
cd source
```

到这里已进入桌面版工程。按[恢复开发手册](RESUME.md)安装构建依赖。**后续命令在本目录下的 source 中执行**，仓库最外层保留的是归档时的网页主线。

## 快照范围

- 网页主线基准：`f9d60a6`。桌面快照来自本地 `feat/storage-phase1` 的 `33830a3` 工作树，另包含当时尚未提交的文件夹选择器、服务端桌面会话校验、就绪通知和桌面构建脚本。恢复时不依赖本地分支、原工作树或上述本地提交。
- 保留兼容版本的前后端和共享模块，避免日后主线 API 变化导致单独的桌面脚本失效。依赖版本见 [package-lock.json](source/package-lock.json)。
- 仅保留程序源文件、公开字体和图标、文档和合成测试。没有学习项目、用户设置、数据库、PDF、备份、凭据、构建缓存、依赖安装目录或二进制安装包。重新构建需要联网下载锁定依赖。
- 如交给新的开发者：先复现 Ubuntu 回归，再在 Windows x64 实机验证。正式发布和用户资料迁移均不在本次归档范围内。
