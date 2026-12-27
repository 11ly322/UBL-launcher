# unflod bindery launcher（UBL）— Minecraft 桌面启动器

0.0.5 起由“方界”更名为 unflod bindery launcher（UBL）。

[UBL 官网](https://11ly322.github.io/fangjie-launcher/)

[![Release](https://img.shields.io/github/v/release/11ly322/UBL-launcher?include_prereleases&label=release)](https://github.com/11ly322/UBL-launcher/releases)
[![License: MIT](https://img.shields.io/badge/license-MIT-c4f06a.svg)](LICENSE)
![Platform](https://img.shields.io/badge/platform-Windows%2010%2F11%20x64-4a7c1f)

unflod bindery launcher（UBL）是一个面向 Windows 的 Minecraft 桌面启动器，使用 Electron + React + TypeScript 构建。以游戏版本为中心组织启动、下载与实例管理：游戏实例、加载器安装、模组搜索下载、正版登录与离线皮肤。以书架和低 bit 像素为视觉主体。

> **0.0.21**：联机改为陶瓦联机（Terracotta 0.4.2），首次使用时自动下载并校验组件；安装版默认把配置、日志、缓存、陶瓦组件和游戏数据都放在安装目录的 `data/` 下，卸载保留该文件夹。下载引擎按 PCL2 对比基准将单文件分段收敛为最多 8 路、超时 60 秒，并新增模组多文件并行下载；保留 0.0.20 的连接池和 xmcl 批量并发。
>
> 0.0.8 及更早版本的内置更新器仍有替换缺陷，请手动安装一次 0.0.9 或更新版本；0.0.9 起更新助手改用独立 PowerShell 流程，后续更新会写入安装目录并在完成后自动重启。

![UBL](resources/icon.png)

## 下载

从 [GitHub Releases](https://github.com/11ly322/UBL-launcher/releases/tag/v0.0.21) 选择：

- `UBL-Launcher-0.0.21-Setup.exe`：Windows 安装包，按用户安装，无需管理员权限；会创建开始菜单项并注册卸载信息。
- `UBL-Portable-0.0.21.zip`：免安装便携版，解压后双击 `UBL.exe`。
- `SHA256SUMS.txt`：两个发布包的 SHA256 校验和。

系统要求：Windows 10/11 x64。首次创建实例会自动下载对应 Java 运行时；安装版默认安装到 `%LOCALAPPDATA%\Programs\UBL`。自 0.0.21 起，安装版默认把配置、日志、Chromium 缓存、临时文件、陶瓦组件和游戏数据放在安装目录的 `data/` 下；卸载会保留这个文件夹。旧版本用户首次启动时会把原有 `%APPDATA%\fangjie-launcher` 配置迁移到新位置，自定义过的游戏数据目录保持原设置。启动器升级不会丢失旧实例。不希望安装程序写卸载注册项时可直接使用便携版。

## 界面

| 首页 | 实例库 |
| --- | --- |
| ![首页](docs/home.png) | ![实例库](docs/instances.png) |

| 创建实例 | 资源页 |
| --- | --- |
| ![创建实例](docs/create-instance.png) | ![资源页](docs/mods.png) |

| 空实例首页 | 手柄焦点 |
| --- | --- |
| ![空实例首页](docs/home-empty.png) | ![手柄焦点](docs/gamepad.png) |

| 玩家档案 |
| --- |
| ![玩家档案](docs/account.png) |

| 陶瓦联机 |
| --- |
| ![陶瓦联机](docs/multiplayer.png) |

## 当前能力

- **顶部工作台**：启动、实例、资源、联机与设置集中在单层顶栏；首页只保留当前实例主卡与热门模组；下载任务通过顶栏图标查看。
- **账号切换**：主界面顶栏直接切换正版/离线；切到离线不会退出在线登录或删除已保存的 Microsoft 账号，切回正版即可继续使用原登录。可保存多个 Microsoft 账号并热切换，每个账号的令牌独立加密。
- **版本隔离**：设置中可选择关闭、隔离可安装 Mod 的版本、隔离非正式版、隔离可安装 Mod 的版本与非正式版或隔离所有版本；只影响新建实例。
- **全界面手柄**：所有页面与弹窗支持方向键/左摇杆焦点导航、长按连续移动，A 确认，B 返回/关闭，Start 重新聚焦；LB/RB 在当前页切换标签，LT/RT 切换主页面，右摇杆滚动页面或弹窗；聚焦滑杆/下拉时用左右键调整，A 切换取值。文本输入仍需实体键盘。连接手柄后顶栏显示状态；顶栏提供退出启动器。
- **游戏实例**：为每个世界创建独立目录，存档、模组、配置与日志互不干扰。
- **多加载器**：原版、Fabric、Quilt、Forge、NeoForge。创建实例时先按所选 Minecraft 版本核验元数据，只展示真正有版本可下载的加载器；也可不建实例、单独把加载器装进共享版本目录。
- **实例加载器管理**：实例设置中可随时切换或移除模组加载器；切换前会核验该游戏版本可用的加载器，只更新实例的启动版本与加载器记录，不删除存档、配置或模组文件。
- **资源页（模组工坊）**：支持 Modrinth 与 CurseForge 两个下载源；按实例加载器与游戏版本过滤，并可进一步筛选游戏版本、加载器与运行环境；游戏版本既可下拉，也可手动输入任意版本；内置离线中英词典，中文搜索词自动转换为英文关键词，结果标题/简介可自动显示中文；提供版本选择、必需前置索引与跳转、介绍页；已安装模组可直接切换版本并替换旧文件；资源包/光影同样支持双源。
- **独立下载**：模组详情可直接“仅下载文件”，不安装到实例；保存到数据目录的 `downloads/mods/`，并进入下载任务列表。
- **模组更新中心**：批量检查已安装模组的兼容更新，分组展示可更新/已是最新/不可自动更新；支持单个或全部更新、跳过版本、固定版本，更新前自动备份旧 JAR 并支持手动回滚。
- **世界快照**：手动或启动前自动快照存档、`options.txt`、`config/` 与模组清单；恢复前预览创建/覆盖项并自动生成安全快照；删除实例时可保留并归档快照。
- **性能基础**：每实例模组索引、首屏快照瘦身与按需详情加载、Modrinth/CurseForge 磁盘缓存、Java 检测缓存、下载任务事件合并；大文件使用最多 8 路多连接 Range 分段下载，小文件按 48 路批量并发，模组文件最多 4 路并行，整合包多文件最多 6 路并行。
- **整合包**：在实例页点击“导入整合包”，选择 `.mrpack`、CurseForge `.zip` 或普通 ZIP；普通 ZIP 直接解压 `mods/`、`config/` 等目录到所选已有实例。清单格式可导入到版本与加载器匹配的已有实例，也可按整合包清单创建新实例。导入前展示版本、加载器、文件数与覆盖文件数，导入时支持 `overrides/` 与 `client-overrides/`；导出模组列表。
- **OptiFine**：选择官方 installer，无窗口调用本地安装接口并绑定生成的 profile。
- **网络设置**：HTTP(S) 代理、Modrinth/CurseForge API 基址；所有主进程 native fetch 走统一 seam。
- **插件与离线**：本地 manifest 校验、版本/权限展示；全局离线开关。
- **正版登录**：通过 Microsoft 官方登录窗口完成 Xbox Live 与 Minecraft 服务验证，可保存多个正版账号；每个账号的登录令牌使用 Electron `safeStorage` 加密保存，切换账号后仍可保留登录状态。
- **离线皮肤**：上传 64×64 PNG 皮肤，按实例安装 CustomSkinLoader 并写入本地皮肤配置。仅在自己的客户端显示。
- **陶瓦联机**：接入陶瓦（Terracotta 0.4.2）。房主先在 Minecraft 中开启“对局域网开放”，再创建房间获得 `U/XXXX-XXXX-XXXX-XXXX` 房间码；房客输入房间码加入，陶瓦会广播局域网房间并提供备用直连地址。组件首次使用时自动下载、SHA256 校验并保存在启动器数据目录下，不随安装包分发。旧的 Qomicex/EasyTier 连接器已移除。
- **故障诊断（P0）**：崩溃模式映射、JAR 依赖扫描、修复 diff 预览、逐文件备份与回滚；需要 `npm run build:core` 构建 Rust sidecar。
- **实例工具（P0）**：模组勾选批量启停、实例深复制、实例模板（JVM 参数/模组列表/内存/分辨率）。
- **软件更新（P1 基础）**：从 GitHub Releases 检查安装版更新；Node 证书库失败时自动使用 Electron Chromium 网络栈；下载后由 Rust 校验 SHA256，支持 NSIS 静默替换；真实签名安装包替换仍待实测。
- **Flight Recorder（P0）**：读取 `logs/flight-recorder.csv`，展示 FPS、1% lows、帧时间折线图并导出 CSV。
- **界面与主题**：0.0.5 重做为扁平、仿 iOS 的卡片界面，并以书架和低 bit 像素插画作为 UBL 的视觉主体；苔原、深海、余烬三套配色各自支持黑夜与白天模式，切换立即生效并写入本地配置。
- **可选数据目录**：设置中可把游戏数据迁移到任意空文件夹；完整复制后重启生效，旧目录保留，删除前可自行确认。若已保存的目录所在磁盘离线或不可写，启动器会保留原设置、临时使用默认目录并在主界面提示，磁盘恢复后重启即可继续使用。
- **实用功能**：实例详情、模组启停/移除、下载任务、资源占用、启动日志、本地 Java 选择、自动 Java 下载。
- **陶瓦联机状态**：房间码、玩家数、NAT 难度与联机摘要导出。

## 从源码运行

环境要求：Windows 10/11 x64、Node.js 20.19+。

```powershell
npm install
npm run build:core   # 构建 Rust 崩溃诊断 / Flight Recorder sidecar
npm run dev
```

生产构建与便携包：

```powershell
npm run build
npm run package
```

默认生成免安装便携版到 `release/UBL-win32-x64/`，双击 `UBL.exe` 运行。

如需 NSIS 安装包：

```powershell
npm run package:installer
```

安装包输出到 `release/UBL-Launcher-0.0.21-Setup.exe`。

陶瓦组件不随安装包或便携包分发：首次使用联机时，启动器从陶瓦官方/镜像源下载 `terracotta-0.4.2-windows-x86_64-pkg.tar.gz`，校验 SHA256 后解压到 `data/tools/terracotta/0.4.2/`。删除旧的 Qomicex 构建后，发布流水线只需构建 Rust sidecar 和 Electron 应用。构建脚本会查找 electron-builder 缓存或系统安装的 NSIS 3.x；也可用 `MAKENSIS` 环境变量指定 `makensis.exe`。安装包未做代码签名，Windows SmartScreen 可能提示未知发布者。

> 如果 Electron 二进制下载失败，可配置镜像后重新执行安装：
>
> ```powershell
> $env:ELECTRON_MIRROR = 'https://npmmirror.com/mirrors/electron/'
> node node_modules/electron/install.js
> ```
>
> 在某些自动化终端中可能存在 `ELECTRON_RUN_AS_NODE=1`，启动 Electron 前需要移除该环境变量，否则 Electron 会按 Node 进程运行。

## 数据位置

安装版默认把全部可变文件放在安装目录的 `data/` 下；便携版放在 `UBL.exe` 同级的 `data/` 下：

- `config.json`：账户、实例元数据与启动器设置。
- `logs/launcher-main.log`：主进程日志；旧版主日志会迁移为 `legacy-launcher-main.log`。
- `temp/`：Chromium 与联机组件的临时文件。
- `skins/`：本地皮肤 PNG。
- `tools/terracotta/0.4.2/`：首次使用联机时下载的陶瓦组件。
- `game/minecraft/`：共享的游戏版本、资源、运行库与 Java。
- `game/instances/<id>/.minecraft/`：实例存档、模组、日志与配置。

可在「设置 → 存储位置」查看启动器数据目录与游戏数据目录，或点击「更改位置」迁移游戏数据到新的空文件夹；如果游戏数据曾放在别处，可点「迁入启动器目录」把它复制到 `<启动器数据目录>/game`。迁移会完整复制游戏数据，旧目录不会删除；完成后需要重启启动器，路径记录在 `data-location.json`。安装版首次从旧版本升级时会读取并复制 `%APPDATA%\fangjie-launcher` 里的配置、皮肤和日志；如果曾保存过自定义游戏数据目录，则继续沿用该目录。卸载程序会保留 `data/` 文件夹，便于以后重新安装或手动清理。

## 技术说明

- Minecraft 版本清单、游戏本体与资源来自 Mojang `piston-meta` / `piston-data`。
- Fabric 元数据走 [BMCLAPI](https://bmclapi2.bangbang93.com/) 镜像，避免官方 Meta 偶发挂起；Quilt 使用官方 Meta；Forge/NeoForge 使用 BMCLAPI 镜像版本列表。
- 模组搜索：Modrinth 官方 API；CurseForge 通过 [MCIM](https://mod.mcimirror.top/) 提供的公开镜像。
- 下载队列对 xmcl 的并发任务做了有界批处理（48），并为 HTTP 请求设置连接、首包与空闲超时（body 60 秒），避免数千个资源同时打开导致进程资源耗尽。2 MiB 以上文件按 HTTP Range 并行分段下载，单文件最多 8 路；小文件保持单流；服务器不支持 Range 或分段失败时自动回退单流；整合包多文件最多 6 个并发，模组及其前置下载最多 4 个文件并发。2026-12-27 的 109 轮 Mojang CDN 基准显示：4 段与 8 段的差异不显著，8 段均值和方差略优；16 段相对 PCL2 CE 的 4 段没有稳定优势，且本机链路约 35 MiB/s 已接近饱和。详见 [下载并发基准](docs/download-benchmark.md)。
- Forge / NeoForge 安装器与其前置库使用校验后的直连下载，避免镜像 HEAD 请求造成的长时间挂起。
- 正版登录使用 Microsoft OAuth 流程；令牌通过 Electron `safeStorage` 加密后写入本地配置。登录窗口由启动器打开，密码不会经过应用代码。
- 离线皮肤通过 [CustomSkinLoader](https://modrinth.com/mod/customskinloader) 的 `LocalSkin` 源实现。应用皮肤时会向实例写入该模组与配置。

## 已验证范围

在隔离的测试目录中实际跑通：

- Minecraft 1.21.4 原版文件、Java 21 自动下载、Fabric 0.20.1 安装。
- Fabric 实例安装 Sodium 并启动到客户端初始化，日志确认 Sodium 与 Fabric 依赖被加载。
- Quilt 0.30.1、Forge 54.1.22、NeoForge 21.4.161 的实例安装与启动到客户端初始化（纹理图集阶段）。
- CurseForge 源搜索与安装 Mouse Tweaks，自动补装 Fabric API；下载文件写入实例 `mods/`。
- CustomSkinLoader 安装、`CustomSkinLoader.json` 与 `LocalSkin/skins/<玩家名>.png` 写入。
- Microsoft 登录窗口打开、OAuth 取消后正确返回“已取消 Microsoft 登录”。
- 陶瓦联机本机烟雾测试：0.4.2 组件启动并写入端口文件，`/meta`、`/state`、Host scanning 控制接口可用；真实双机建房/加入仍待两台机器验证。
- 下载并发基准：2026-12-27 共 109 轮、1421 个 Range 请求全部成功，对比 PCL2 CE 的 4 分块配置；结论见 [下载并发基准](docs/download-benchmark.md)。
- OptiFine 1.20.1 真实安装：官方 installer 无窗口桥接生成 `1.20.1-OptiFine_HD_U_I6` 并回写实例。

## 已知限制

- 崩溃诊断/Flight Recorder 依赖 `resources/bin/fangjie-core-sidecar.exe`；开发构建需先 `npm run build:core`。
- Flight Recorder 目前是 CSV 读取与可视化，尚未内置游戏内采样器。

- 仅面向 Windows，尚未适配 macOS/Linux。
- 正版登录的“完成授权并在线启动”未使用真实 Microsoft 账号做端到端测试；请使用自己的账号验证。未成年人 Xbox 家庭组账号需要成年人授权。
- 本地皮肤只在自己客户端显示，其他玩家看不到离线皮肤；仅支持经典（wide）模型。实际皮肤显示效果取决于 CustomSkinLoader 与游戏版本。
- 整合包支持 `.mrpack`、CurseForge `.zip` 与普通 ZIP 导入。普通 ZIP 没有版本清单，无法自动判断 Minecraft 版本/加载器，只能选择已有实例直接解压；复杂整合包/真实文件下载仍需更多回归；CurseForge 私有项目 API Key 未实现。
- 资源包/光影已支持 Modrinth 与 CurseForge 搜索；OptiFine 需要用户提供官方 installer 和本机 Java，启动器调用其本地安装接口，无需在窗口中点击。
- 皮肤 3D 预览未实现。
- 网络设置已支持代理和 Modrinth/CurseForge 基址，但 Mojang/Java/Microsoft 等全部路径尚未迁移到统一下载源。
- CurseForge 依赖 MCIM 公开镜像，若镜像不可用可切换回 Modrinth。
- Forge / NeoForge 的安装需要联网下载较大的安装器与前置；首次安装会比 Fabric 慢。
- 陶瓦联机依赖陶瓦公共节点；真实跨机器建房/加入尚未在本机验证。陶瓦是 AGPL-3.0 独立进程，不随安装包分发，首次使用时下载并校验；启动器主体仍为 MIT。
- 下载分段或并发无法突破线路/CDN 的实际带宽上限；不同时段、不同地区的测速会有明显波动。
- 自动更新器已有检查/下载/SHA256/NSIS 入口，但未用真实签名安装包验证；当前发布包仍未签名。

## 开发与测试

```powershell
npm run typecheck   # 主进程 + 渲染进程类型检查
npm test            # 工具函数测试
npm run build       # 构建生产包
```

验证脚本（会在工作区 `test-artifacts/` 下生成隔离数据，不会修改真实配置）：

```powershell
node scripts/visual-check.cjs       # 界面截图
node scripts/e2e-check.cjs          # 真实安装 / 模组 / 启动测试
node scripts/loader-launch-check.cjs # 多加载器启动测试
```

## Rust 核心（实验）

`rust/fangjie-core` 是面向 Tauri v2 的独立 Rust 核心，包含崩溃诊断、JAR 扫描、diff 预览/回滚、下载源抽象、实例复制/模板、Flight Recorder 与插件接口。它已经通过 `cargo test` 与 `cargo check --features tauri`，但**尚未接入当前 Electron UI**。详见 [rust/README.md](rust/README.md)。

## 开源

- 许可证：[MIT](LICENSE)
- 参与贡献：[CONTRIBUTING.md](CONTRIBUTING.md)
- 安全问题：[SECURITY.md](SECURITY.md)
- 更新记录：[CHANGELOG.md](CHANGELOG.md)
- 联机实现说明：[docs/multiplayer.md](docs/multiplayer.md)
- 代码签名：[docs/code-signing.md](docs/code-signing.md)（CI 需 `WINDOWS_CERT_PFX_BASE64` / `WINDOWS_CERT_PASSWORD`）
- 跨机器 NAT 验证：[docs/nat-test-matrix.md](docs/nat-test-matrix.md)
- CI：推送 `v*` 标签会构建 Windows 便携包与 NSIS 安装包，并上传为 Actions artifact；维护者从 artifact 发布 GitHub Release

本项目为非官方启动器，与 Mojang Studios、Microsoft、Modrinth、CurseForge 无隶属关系。Minecraft 相关版权归其各自所有者所有。
