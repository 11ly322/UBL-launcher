# 陶瓦联机（Terracotta，UBL 0.0.21）

UBL 0.0.21 起使用 [陶瓦联机（Terracotta）](https://github.com/burningtnt/Terracotta) 0.4.2 替代旧的 Qomicex/EasyTier 连接器。

## 集成结构

```text
Electron Renderer (MultiplayerPage)
        │ IPC: multiplayer:state / host / guest / stop / diagnostics
        ▼
Electron Main (src/main/multiplayer.ts)
        │ 首次使用时下载并校验组件
        ▼
Terracotta 0.4.2（独立进程，--hmcl 模式）
        │ HTTP API：127.0.0.1:<随机端口>
        ▼
/state       房间状态（polling，约 500ms）
/state/scanning?player=...   房主扫描 Minecraft 局域网端口
/state/guesting?room=...     房客加入
/state/ide                   回到待机
/panic?peaceful=true         退出组件
```

- 启动器不内嵌、不修改陶瓦；它作为独立进程运行，运行时下载到 `<launcher-home>/tools/terracotta/0.4.2/`。
- 陶瓦通过 `--hmcl <port-file>` 启动，启动器等待端口文件后读取本机 HTTP API 端口；组件日志位于 `<launcher-home>/temp/terracotta/`。
- 端口只绑定 `127.0.0.1`，启动器不暴露该服务到外部网络。

## 组件下载（自动）

- 固定版本：0.4.2。
- 文件：`terracotta-0.4.2-windows-x86_64-pkg.tar.gz`，大小 8,135,914 字节，SHA256 `07ebe139e3ca5f74576e58b1a96efe59abdfbe148d3f1a49bfdca8b6f70745f0`。
- 源（顺序回退）：Gitee 镜像 → alist 镜像 → GitHub Release → 其他 GitHub 代理镜像。
- 下载复用 `downloadToFile`（Range 分段、超时、SHA256/大小校验）；解压到 `data/tools/terracotta/0.4.2/`。
- 解压后包含 `terracotta-0.4.2-windows-x86_64.exe` 与 `VCRUNTIME140.DLL`。

## 状态映射

| 陶瓦 `/state` | UBL 状态 |
| --- | --- |
| `host-scanning` | `active=true, role=host, phase=starting`，提示等待 Minecraft 开放局域网 |
| `host-starting` | 创建房间中，显示房间码 |
| `host-ok` | `phase=ready`，显示房间码与成员数 |
| `guest-connecting` / `guest-starting` | 加入中，显示 NAT 难度 |
| `guest-ok` | `phase=ready`，显示备用直连 `url` |
| `exception` | `phase=error`，关闭组件并显示对应错误 |

- 启动器按 `/state` 的 `index` 丢弃较旧响应。
- 状态轮询连续失败 5 次后视为组件断开。
- 应用退出时调用 `/panic?peaceful=true`，避免遗留后台进程。

## 使用流程

1. 房主在 Minecraft 世界中打开“对局域网开放”。
2. 启动器进入“联机 → 创建房间”，填写玩家名并点击创建。陶瓦自动扫描 Minecraft 端口，无需手动填写端口。
3. 房主把房间码（`U/XXXX-XXXX-XXXX-XXXX`）发给朋友。
4. 房客在“加入房间”输入房间码；加入成功后打开 Minecraft 多人游戏，应能看到局域网房间，也可使用启动器显示的备用地址直连。
5. 点“关闭房间 / 离开房间”会退出陶瓦组件并回到待机。

## 文件与许可

- 安装版默认所有可变文件都位于 `<安装目录>/data/`；陶瓦组件在其中，不再散落在 AppData 或系统临时目录。
- 陶瓦为 AGPL-3.0 独立组件，不随安装包分发；许可证文本见 `resources/bin/LICENSE-terracotta.txt`，说明见 `resources/bin/README-terracotta.txt`。
- 旧 Qomicex 连接器、构建工作流和 `native/qomicex-no-packet.patch` 已移除。

## 已验证 / 待验证

- 已验证：组件下载/解压（Gitee 镜像 8.1 MB，SHA256 通过）、`--hmcl` 端口发现、`/meta`、`/state`、Host scanning 请求、退出清理。
- 待验证：两台真实机器之间的建房/加入与跨 NAT 连接（需要两个独立网络环境）。
