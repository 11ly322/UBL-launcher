# 陶瓦联机验证矩阵

UBL 0.0.21 起联机由陶瓦（Terracotta 0.4.2）负责，旧的 Qomicex/EasyTier 直连/中继验证矩阵已不再适用。以下用于后续陶瓦版本回归。

## 每次发布前

- [ ] 两台不同公网 IP 的 Windows 机器、家庭 NAT、IPv4 建房/加入。
- [ ] 同一局域网两台机器。
- [ ] 对称 NAT / 双重 NAT / CGNAT 至少一种。
- [ ] Windows Defender 防火墙“公用网络”严格模式。
- [ ] 房主开启 Minecraft 对局域网开放后能被自动扫描到。
- [ ] 房主退出存档后房间关闭，房客显示正确异常。
- [ ] 房客退出后房主成员数下降。
- [ ] 房间码复制/粘贴自动格式化（`U/XXXX-XXXX-XXXX-XXXX`）。
- [ ] 断网后 5 次轮询内的错误提示与重试路径。
- [ ] 退出启动器后没有遗留陶瓦/EasyTier 进程。
- [ ] 首次使用时陶瓦组件下载失败可重试、切换镜像、校验失败会报错。

## 记录字段

```json
{
  "role": "host|guest",
  "phase": "starting|ready|error",
  "roomCodeMasked": "U/****-****-****-****",
  "players": 2,
  "natDifficulty": "UNKNOWN|EASIEST|SIMPLE|MEDIUM|TOUGH",
  "terracottaVersion": "0.4.2",
  "os": "Windows 11 24H2",
  "error": "…",
  "timestamp": "ISO-8601"
}
```

## 已确认 / 边界

- UBL 已验证组件下载与 SHA256、本机 `/meta`、`/state`、Host scanning 路径和退出清理。
- 双机真实建房/加入、对称 NAT、严格防火墙与 IPv6 尚未形成自动回归。
- 公共节点由陶瓦自身选择；UBL 不运营信令/中继。
