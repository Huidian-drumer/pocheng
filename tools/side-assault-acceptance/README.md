# SIDE_ASSAULT Windows 指针验收与审阅包工具

这组工具为 `SIDE_ASSAULT_MODE_V1` 的真实 Windows Player 生成可复核证据。证据必须统一标注为 `ARTIFICIAL_UI_DRIVEN`，不能写成真人手测。

## 不可越界的输入与观察边界

- 游戏操作只通过 Windows `SetCursorPos` 与 `SendInput` 进入真实 Player 窗口。
- 工具不调用 C# `Button.onClick`，不调用 Gameplay 命令端点，也没有 POST/PUT/PATCH/DELETE 代码路径。
- 观察端固定为 `http://127.0.0.1:4321`，只允许 `GET /health`、`GET /snapshot` 与 `GET /events?after=<sequence>`。
- 工具不会启动、重启、关闭或结束 Player/sidecar；验收者必须先启动本轮新构建。
- AVI 必须由 Player 内运行时录像组件连续产生。工具没有录屏或拼帧能力，只会发现新 AVI、检查 RIFF/AVI 头、验证它在结果保持结束前仍被更新，并要求同局指标 JSON 明确给出 `continuousVideoCompleted=true`、匹配的录像文件名和正帧数，随后复制并计算哈希。
- 每次运行使用新的证据目录；脚本拒绝覆盖已有证据。

## 文件

- `SIDE_ASSAULT_POINTER_PLAN.template.json`：动作、只读等待条件、七个截图节点、结果保持和录像门禁。
- `SIDE_ASSAULT_POINTER_CALIBRATION.template.json`：与动作计划分离的 UI 客户区坐标。C# UI 稳定后再填写。
- `Measure-SideAssaultPointerCoordinates.ps1`：只读取真实鼠标位置，生成新的校准文件；不点击 Player。
- `Invoke-SideAssaultAcceptance.ps1`：正式 OS 指针验收器。
- `review-index.template.html`：只使用包内相对链接的审阅页模板。
- `Assemble-SideAssaultReviewPackage.ps1`：按哈希白名单装配审阅目录和 ZIP，不包含 `Assets`、`ProjectSettings`、`Packages`、`Library`、源码或整个项目。

## 1. 静态校验

静态校验不会寻找或启动 Player：

```powershell
pwsh -NoProfile -File .\tools\side-assault-acceptance\Invoke-SideAssaultAcceptance.ps1 `
  -ValidateOnly
```

模板坐标为空时，预期状态是 `PLAN_VALID_CALIBRATION_PENDING`，并列出正式流程实际用到的坐标。

## 2. UI 坐标稳定后校准

以窗口模式启动 Player，并保持客户区为校准文件声明的尺寸（模板为 `1280×720`）。然后把鼠标依次移到提示的真实 UI 控件中心：

```powershell
pwsh -NoProfile -File .\tools\side-assault-acceptance\Measure-SideAssaultPointerCoordinates.ps1 `
  -TargetProcessId 12345 `
  -OutputCalibrationPath .\tools\side-assault-acceptance\SIDE_ASSAULT_POINTER_CALIBRATION.run01.json
```

脚本只测量 `required=true` 的坐标。若要补录备用按钮，可加 `-IncludeOptional`；若只重测个别按钮，可传 `-PointName BTN_TURN,BTN_ATTACK_TOWER` 并选择一个新的输出文件。旧校准不会被覆盖。

校准后再次静态校验：

```powershell
pwsh -NoProfile -File .\tools\side-assault-acceptance\Invoke-SideAssaultAcceptance.ps1 `
  -CalibrationPath .\tools\side-assault-acceptance\SIDE_ASSAULT_POINTER_CALIBRATION.run01.json `
  -ValidateOnly
```

## 3. 正式同局验收

正式运行前必须确认：

1. Player/sidecar 是本轮新进程，桥为 `SIDE_ASSAULT_MODE_V1` 且监听 `4321`。
2. Player 内运行时录像器已接线：真实点击开始后创建新 AVI，并持续录到结果画面保持至少 `2000 ms` 后再结束。
3. `-RecorderDirectory` 指向 Player 运行时录像器的实际输出目录，而不是旧证据目录。
4. 使用新的空证据目录；不要把校准时的 Player 进程直接复用为正式证据进程。

当前 Windows 构建启动器把录像目录配置为 `Builds/NO328SideAssaultV1/Evidence`；正式文件名为 `NO328_SIDE_ASSAULT_真实连续流程_01.avi`，同目录指标为 `NO328_SIDE_ASSAULT_WINDOWS_RUNTIME_METRICS_01.json`。Player 在权威结果出现后保持结果面板并继续录制约 `2.35 s`，再完成 AVI 索引与指标文件。

示例：

```powershell
pwsh -NoProfile -File .\tools\side-assault-acceptance\Invoke-SideAssaultAcceptance.ps1 `
  -CalibrationPath .\tools\side-assault-acceptance\SIDE_ASSAULT_POINTER_CALIBRATION.run01.json `
  -TargetProcessId 12345 `
  -RecorderDirectory .\tuanjie-no328-environment-integration\Builds\NO328SideAssaultV1\Evidence `
  -EvidenceDirectory .\ProductionEvidence\SIDE_ASSAULT_MODE_V1\WindowsRun_01
```

动作和事件字段都在 JSON 计划中配置。若最终 C# UI 流程或 TypeScript 事件负载有调整，应复制计划模板为新的、带版本号的计划文件后再改，不要回写旧证据中的 `*.executed.json`。`waitEvent.conditions` 支持按事件深层字段过滤；默认计划让盾兵先走主路、其余五队由侧路推进，再把盾兵完整转入侧路，随后直接攻击核心。它以 `SORTIE`、精确的主路阶段、完整跨线阶段、炮塔真实开火、核心 `ATTACK_STARTED` 和权威结果作为七个画面节点；不会等待或要求先摧毁炮塔。

正式 PASS 至少生成：

- `01默认总览.png`
- `02我方基地出兵.png`
- `03主路推进.png`
- `04侧路推进与转线.png`
- `05防御塔附近交战.png`
- `06核心进攻.png`
- `07本场结果.png`
- `Video/*.avi`（Player 运行时录像器的同局连续原视频副本）
- `Recorder/*SIDE_ASSAULT*.json`（声明 `continuousVideoCompleted`、帧数和文件名的 Player 运行时指标副本）
- `SIDE_ASSAULT_POINTER_ACTIONS.jsonl`
- `SIDE_ASSAULT_RUNTIME_EVENTS.jsonl`
- `SIDE_ASSAULT_SNAPSHOTS.jsonl`
- `SIDE_ASSAULT_ACTION_MANIFEST.json`
- `SIDE_ASSAULT_EVENT_MANIFEST.json`
- `SIDE_ASSAULT_HASH_MANIFEST.json`
- `SIDE_ASSAULT_ACCEPTANCE.json`

结果保持不是固定睡眠冒充：脚本在整个保持窗口内反复读取权威 snapshot，任何一次离开结果状态都会失败。录像的最终写入时间还必须覆盖首次观察到权威结果后的两秒区间（只留 `250 ms` 文件时间戳容差），否则不会标记 PASS。

## 4. 装配审阅包

装配器以 `SIDE_ASSAULT_HASH_MANIFEST.json` 为文件白名单，逐项复核 SHA-256 后才复制；它不会递归打包项目目录。

```powershell
pwsh -NoProfile -File .\tools\side-assault-acceptance\Assemble-SideAssaultReviewPackage.ps1 `
  -EvidenceDirectory .\ProductionEvidence\SIDE_ASSAULT_MODE_V1\WindowsRun_01 `
  -OutputRoot .\ReviewPackages `
  -PackageName SIDE_ASSAULT_REVIEW_RUN_01
```

输出包括：

- `ReviewPackages/SIDE_ASSAULT_REVIEW_RUN_01/ReviewIndex.html`
- `ReviewPackages/SIDE_ASSAULT_REVIEW_RUN_01/REVIEW_PACKAGE_MANIFEST.json`
- `ReviewPackages/SIDE_ASSAULT_REVIEW_RUN_01.zip`

`ReviewIndex.html` 的图片、AVI 和清单链接全部是相对路径；装配时会逐一检查链接目标。装配器只接受明确为 `PASS` 的完整证据，不会把失败或不完整运行改写成通过。
