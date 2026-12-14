# NO328 原道路实时行军 Windows 验收工具

本目录服务于 `NO328_ORIGINAL_ROAD_LIVE_MARCH_INTEGRATION`。它只验证已经冻结的道路合同是否接入真实 Windows 出战与 3D 行军，不验证 AI、伤害、评分、胜负或完整比赛。

## 证据边界

- 正式玩法输入只能使用 Windows `SetCursorPos` + `SendInput` 点击真实 Player UI；录制结束后仅允许用 `SendInput` 发送两次 F9，短暂开启/关闭只读轨迹调试层并截取调试对照图。
- 验收脚本只允许读取 `GET /health`、`GET /snapshot`、`GET /events?after=<sequence>`。
- 脚本没有 POST、PUT、PATCH、DELETE，也不调用 Unity `Button.onClick`。
- 正式结果统一标记为 `ARTIFICIAL_UI_DRIVEN`，不能写成真人试玩。
- 直接调用按钮/API 的诊断必须单独标记，不能混入本工具生成的正式证据。
- 离线 Simulation 测试不能替代 Windows Player、Bridge、Presenter 与可见成员过桥验证。

## 文件

- `LIVE_MARCH_POINTER_PLAN.template.json`：主路、侧路、出口占用与三队连续出兵的参数化动作模板。
- `LIVE_MARCH_POINTER_CALIBRATION.template.json`：1280×720 Player 客户区按钮坐标模板。
- `Measure-LiveMarchPointerCoordinates.ps1`：只读取鼠标位置，不点击 Player。
- `Invoke-LiveMarchWindowsAcceptance.ps1`：真实 OS 指针验收器；只读观察并保存截图、事件、snapshot 与输入记录；F9 仅控制表现层调试覆盖，不产生 Gameplay 命令。
- `Analyze-LiveMarchEvidence.mjs`：离线分析证据目录，核对路线节点、走廊/桥面、出口占用、多人安全等待与证据口径。

## 当前模板状态

最终 Bridge 身份已经由 `dist-road-live-march-bridge/no328-original-road-live-march-identity.json` 冻结，端口为 `4322`。模板已写入该身份；只有真实 Player 按钮坐标仍为 `null`。静态校验应返回：

```text
PLAN_VALID_CALIBRATION_PENDING
```

这不是运行通过。正式运行会拒绝未校准按钮、4322 端口上的错误服务或身份不匹配的旧构建。除 Player `.exe` 外，工具还冻结并校验 `_Data/Managed/Assembly-CSharp.dll`、`_Data/globalgamemanagers` 以及打包后的道路合同 JSON，避免仅凭引擎 stub 的 `.exe` Hash 误认旧 Runtime 或错误场景数据。

## 1. 静态校验

```powershell
pwsh -NoProfile -File .\tools\no328-original-road-live-march-acceptance\Invoke-LiveMarchWindowsAcceptance.ps1 `
  -ValidateOnly
```

合同与分析配置也可以独立检查：

```powershell
node .\tools\no328-original-road-live-march-acceptance\Analyze-LiveMarchEvidence.mjs `
  --validate-plan `
  --plan .\tools\no328-original-road-live-march-acceptance\LIVE_MARCH_POINTER_PLAN.template.json `
  --contract .\config\maps\NO328_ORIGINAL_ENVIRONMENT_ROAD_CORRIDOR_V1.json
```

## 2. 冻结身份

复制模板为新的运行文件，不要覆盖模板。`expectedIdentity` 已按最终身份清单冻结，不要手工替换：

```text
modeId           = NO328_ORIGINAL_ROAD_LIVE_MARCH_V1
mapId            = MAP01_FRONTIER_VILLAGE
layoutId         = NO328_ORIGINAL_ROAD_LIVE_MARCH_V1
mapLayoutVersion = NO328_ORIGINAL_ENVIRONMENT_ROAD_CORRIDOR_V1@1.1.0
contractId       = NO328_ORIGINAL_ENVIRONMENT_ROAD_CORRIDOR_V1
contractVersion  = 1.1.0
contractHash     = sha256:5c3c597db5afd79e0c557dd77f11f305f1f7d44bc4322a390b7fae6f232cd967
configId         = NO328_ORIGINAL_ROAD_LIVE_MARCH_CONFIG_V1
configVersion    = 1.0.0
rulesBuildId     = NO328_ORIGINAL_ROAD_LIVE_MARCH_RULES_2026_10_08_V1
rulesBuildHash   = sha256:b66ae87b316724c4ac6634296393d99892940c8bac6a663d73c3c750bef1345a
bundleId         = no328-original-road-live-march-host
bundleHash       = sha256:eab5f28798d71b86c33a97afd3e40a7eb9b27923266df883a40e31b9750d55a0
Player EXE SHA   = dd1e0cb3707d7d23f495c88a8c32bc7701ec00f69cd37560860feacf85294623
Assembly-CSharp  = 8e0c6a0ce66a6cc2eed38a4566830336ee23ab32373400955a471056062fc8ab
globalgamemanagers = d81e61cee277f13ffb086f8cc36bf6cd402f392473635b9787a57b157d3aa9b6
Packaged road contract = 45928ce2de287b9247f369cb53b326c36eac5c1ab642df6e775c1da1b0fd3f4f
```

`MAIN` 只能映射到合同 `BLUE`，`FLANK` 只能映射到合同 `YELLOW`。颜色只存在于诊断合同，不得显示成玩家阵营或正式路线名。

## 3. 校准真实按钮

先以 1280×720 窗口模式启动本轮新 Player，然后逐项移动鼠标到提示的按钮中心并按 Enter：

```powershell
pwsh -NoProfile -File .\tools\no328-original-road-live-march-acceptance\Measure-LiveMarchPointerCoordinates.ps1 `
  -TargetProcessId 12345 `
  -OutputCalibrationPath .\tools\no328-original-road-live-march-acceptance\LIVE_MARCH_POINTER_CALIBRATION.run01.json
```

校准程序只读取鼠标坐标，不发送点击。

## 4. 正式 Windows 验收

验收器不会启动、关闭或重启 Player。先启动本轮新构建，再运行：

```powershell
pwsh -NoProfile -File .\tools\no328-original-road-live-march-acceptance\Invoke-LiveMarchWindowsAcceptance.ps1 `
  -PlanPath .\tools\no328-original-road-live-march-acceptance\LIVE_MARCH_POINTER_PLAN.run01.json `
  -CalibrationPath .\tools\no328-original-road-live-march-acceptance\LIVE_MARCH_POINTER_CALIBRATION.run01.json `
  -TargetProcessId 12345 `
  -EvidenceDirectory .\ProductionEvidence\NO328_ORIGINAL_ROAD_LIVE_MARCH_INTEGRATION\WindowsRun_01 `
  -RecorderDirectory .\path\to\player\evidence
```

验收流程分三段，并按最终 Runtime 的真实字段与事件判断：Snapshot 优先读取 `tasks`（兼容 `routeTasks`）；桥面生命周期使用 `BRIDGE_LOCK_ACQUIRED / BRIDGE_LOCK_RELEASED`；终点使用 `CONTRACT_GOAL_REACHED / SAFE_HOLD_REACHED`；任务终态只接受 `ARRIVED / ARRIVED_SAFE_HOLD`。

流程为：

1. 一队盾兵走主路并安全抵达；
2. 重开后一队盾兵走侧路并安全抵达；
3. 重开后连续派出盾兵、步兵和弓兵，故意在出口占用时尝试一次出战，再等待出口清空后重试。

正式脚本持续保存 snapshot，因此不依赖外部脚本逐段发送 MOVE。首次 snapshot 及每次重开后，脚本还会等待 Player 侧 `NO328_ORIGINAL_ROAD_LIVE_MARCH_BRIDGE_RUNTIME.json` 明确写入同一 `matchId` 的 `HUD_READY`，并要求 `hudSnapshotApplied=true`、`hudSelectionControlsInteractable=true`，才允许下一次指针输入。计划中的每次点击后均等待权威 snapshot 或事件确认，并记录 `currentSegmentId/currentSegmentKind`、`arrivalSlotId/terminalSlotId`、`reachedGoal/reachedContractGoal`。

## 5. 离线分析

```powershell
node .\tools\no328-original-road-live-march-acceptance\Analyze-LiveMarchEvidence.mjs `
  --evidence .\ProductionEvidence\NO328_ORIGINAL_ROAD_LIVE_MARCH_INTEGRATION\WindowsRun_01 `
  --plan .\tools\no328-original-road-live-march-acceptance\LIVE_MARCH_POINTER_PLAN.run01.json `
  --contract .\config\maps\NO328_ORIGINAL_ENVIRONMENT_ROAD_CORRIDOR_V1.json
```

分析器不会修改游戏状态。它只读取本轮证据并生成：

- `LIVE_MARCH_ANALYSIS.json`
- `LIVE_MARCH_ANALYSIS.txt`

如果 Runtime 尚未提供真实可见成员的桥面采样，分析器会把 `BRIDGE_VISIBLE_MEMBER_CONTAINMENT` 写为 `NOT_AVAILABLE`，不会用小队中心轨迹冒充成员验证。

## 正式 PASS 必需文件

- `LIVE_MARCH_POINTER_ACTIONS.jsonl`
- `LIVE_MARCH_HEALTH.jsonl`
- `LIVE_MARCH_SNAPSHOTS.jsonl`
- `LIVE_MARCH_EVENTS.jsonl`
- `LIVE_MARCH_ROUTE_TRACE.jsonl`
- `LIVE_MARCH_INPUT_MANIFEST.json`
- `LIVE_MARCH_EVIDENCE_MANIFEST.json`
- 主路、侧路、出口占用、桥面及终点截图
- 至少一段 Player 产生的未剪辑连续 AVI 及完成元数据
- 分析结果 JSON/TXT

正常视频必须关闭道路网格和粗黄/蓝审阅线。视频收集完成后，验收器才通过真实 F9 输入开启只读调试层、等待一帧、直接抓取 `08_合同与实际轨迹调试对照.png`，随后再次发送 F9 关闭；不再等待 Runtime 并不存在的截图文件。调试对照图必须由同一份道路合同与同局权威 trace 生成，并单独标记为调试图。

