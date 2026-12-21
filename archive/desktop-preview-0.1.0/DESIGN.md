# 桌面版设计记录｜2026-12-21 冻结

## 为什么这样设计

目的：用户双击进入独立阅读窗口，不需要自己安装 Node、输入网址或管理终端。网页版已承担阅读、笔记、自动保存、批注、导入导出等功能，因此桌面版只管理窗口、进程与发布。当前优先维护网页版，暂停桌面产品化；此快照保留已走通的实现，未来可选择继续使用或重新适配新版网页。

| 选择 | 实际收益 | 代价和边界 |
| --- | --- | --- |
| Electron + 现有网页 | 复用 React、PDF.js、Tiptap 及其键盘交互 | 两个平台分别携带 Chromium；体积较大 |
| 独立的 Node 24 子进程 | 复用 Fastify、node:sqlite、sharp 与数据库检查 worker，版本可固定 | 需要正确处理就绪通知、端口冲突和退出 |
| 固定环回地址 | 页面 origin 稳定，有利于查找 IndexedDB 草稿 | 同端口冲突会导致启动失败；不自动连接别的服务 |
| 项目文件与程序分离 | 安装包可分享、重装时可保留项目 | 书架隔离不等于复制资料；不同版本打开同一路径会操作同一项目 |

## 启动与通信

```mermaid
flowchart LR
  A[系统启动入口] --> M[Electron 主进程]
  M -->|fork + IPC| S[Node.js / Fastify]
  M --> W[Chromium 独立窗口]
  W -->|HTTP 127.0.0.1:33211| S
  S --> C[个人设置与书架]
  S --> P[用户选择的项目目录]
  P --> D[SQLite 笔记和索引]
  P --> F[PDF / 图片 / 备份]
```

1. [主进程](source/scripts/desktop-main.cjs)设置独立 userData，申请单实例锁。第二次启动时还原并聚焦已有窗口。通过 fork 指定随包 Node 可执行文件，不使用用户系统里的 Node。
2. 子进程入口 [main.ts](source/apps/server/src/main.ts) 解析参数，准备路径、检查资源，取得实例锁，注册本地服务与静态资源。监听成功时通过 IPC 发送 `zhiye:ready`。主进程等到就绪才创建窗口，启动等待上限为 30 秒。
3. 网页请求走 TCP 环回 HTTP。主进程每次启动生成独立随机值，通过 `ZHIYE_DESKTOP_SESSION` 传给子进程，仅向目标 origin 的请求注入 `X-Zhiye-Desktop`。服务端 [app.ts](source/apps/server/src/app.ts) 对全部请求复核该值，原有 Host、Origin 与写操作会话校验继续执行。未设置桌面变量的正常网页版不启用桌面校验。不要把临时值写入日志或文档。
4. 窗口启用 sandbox 和 contextIsolation，关闭 nodeIntegration。新开本地项目链接用独立窗口，外部 HTTP(S) 链接交给系统浏览器。窗口关闭遇到页面未保存提醒，默认返回编辑；未保存提醒依赖页面事件，不保证异常断电时所有编辑都已落盘。
5. 关闭最后一个窗口时，主进程发送 `zhiye:shutdown`，等待服务退出后结束。服务响应 IPC 断开和终止信号；关闭时停止备份定时器，等待在途备份，关闭数据库并释放项目锁和服务实例锁。相关实现：[实例锁](source/scripts/instance.mjs) · [项目注册表](source/apps/server/src/modules/projects/registry.ts) · [项目锁](source/apps/server/src/modules/projects/project-lock.ts)。

## 程序与个人资料

| 项目 | Ubuntu x64 | Windows x64 |
| --- | --- | --- |
| 启动入口 | 应用菜单「知页桌面预览版」 | 解压后 ZhiYe/ZhiYe.exe |
| 程序根 | /opt/zhiye-preview | 解压后的 ZhiYe 目录 |
| 窗口配置 | XDG_CONFIG_HOME 或 ~/.config 下的 ZhiYeDesktopPreview | %LOCALAPPDATA% 下的 ZhiYeDesktopPreview |
| 服务配置 | 上述目录下 library/{config,state,cache,logs} | 同左 |

`library/state/projects.json` 为项目列表。每个项目目录包含 project.json、library.sqlite、source、documents、assets、backups 等。项目位置由用户选择，不能与应用目录重叠。旧版接入登记原路径，不复制个人项目。浏览器 IndexedDB 草稿与来源和浏览器配置绑定；桌面版不会自动接管网页版未提交草稿。

## 打包过程与约束

[构建脚本](source/scripts/build-desktop.py)以 Ubuntu x64 为构建机，Python 3.12 驱动。版本固定为 Electron 45.8.2、Node.js 24.24.0、软件 0.1.0。Node 与 Electron 使用脚本内 SHA-256，npm 依赖使用 package-lock.json 的 integrity。先校验再使用缓存。

- 临时目录构建：Vite 输出网页，禁用 publicDir 和环境文件；esbuild 打包后端，第三方依赖外置。另复制数据库验证 worker，防止打包后相对路径错误。
- 系统特定依赖：按目标平台解析后端依赖和 sharp 原生库，PDF.js 保留 worker、cmaps、standard_fonts、wasm。复制字体许可与图标，运行时自带许可。
- Electron 的 resources/app 下放 desktop-main.cjs、package.json、runtime、server、node_modules、assets/fonts 和 dist/web。使用现有路径解析逻辑，勿随意改层级。
- 从空目录按清单组装，检查符号链接、数据文件名、敏感路径。Ubuntu 用 dpkg-deb 创建 amd64 包和应用菜单项；Windows 为整目录免安装 ZIP。输出 SHA-256 供校验，未做正式代码签名。
- 本快照不包含账号同步、云服务、自动更新、Windows Setup、系统托盘、文件关联或专属分享格式。将来若做学习资料交换，应另行设计用户主动选择的分享包，不能把项目数据库直接带进软件发布包。
