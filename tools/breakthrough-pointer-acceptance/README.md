# NO328 突破战 Windows 指针验收工具

该工具只为 `V1_NO328_BREAKTHROUGH_MAP_RULES_PROOF` 的真实 Windows Player 验收服务。

证据分类固定为 `TOOL_SIMULATED_POINTER`，不能写成 `USER_MANUAL_PLAYTEST`。

## 输入边界

- 游戏输入只通过 Windows `SetCursorPos` 与 `SendInput` 进入真实 Player 窗口。
- 不调用 Unity `Button.onClick`。
- 不调用 Gameplay POST/API 来替代卡片、地面、取消、集结、拖动、滚轮或重新开始。
- 本地桥只用 `GET /snapshot` 与 `GET /events` 判断真实 Gameplay 是否响应；GET 不承担结算。
- 工具不会启动 Player，也不会结束 Player；执行前必须由验收者启动本轮新构建。
- 工具不会修改 HP、AI、计时、塔状态或结果。

## 运行前坐标获取

1. 以窗口模式启动本轮新 Player，客户区必须为 `1280×720`。
2. 场景构建器会从实际默认 Camera 导出 `NO328_BREAKTHROUGH_POINTER_CALIBRATION.json`。先用 `Import-BreakthroughPointerCalibration.ps1` 将真实 UI Rect 和 `DEPLOY_MAIN / DEPLOY_FLANK / TOWER_01 / CORE_01` 投影写入一次性计划，不覆盖模板。
3. 使用 `Measure-BreakthroughPointerCoordinates.ps1` 在真实 Player 中补录镜头拖动起点、终点和滚轮点。坐标以 Player 客户区左上角为原点，不是桌面坐标。
4. `DEPLOY_MAIN`、`DEPLOY_FLANK` 的构建器投影仍需在真实画面中复核确实落在高亮可走地表；`CORE_01` 必须命中真实目标碰撞体；镜头拖动起点不得覆盖 UI、单位或建筑目标。若不符，使用测量脚本覆盖对应点。
5. 校准脚本只有在所有必需点均落入 `1280×720` 客户区后才将 `calibrated` 写为 `true`。

示例（只展示命令形态，不会自动运行）：

```powershell
pwsh -File .\tools\breakthrough-pointer-acceptance\Import-BreakthroughPointerCalibration.ps1 `
  -CalibrationPath .\tuanjie-no328-environment-integration\Evidence\BreakthroughSceneBuild\NO328_BREAKTHROUGH_POINTER_CALIBRATION.json

pwsh -File .\tools\breakthrough-pointer-acceptance\Measure-BreakthroughPointerCoordinates.ps1 `
  -PlanPath .\tools\breakthrough-pointer-acceptance\NO328_BREAKTHROUGH_POINTER_PLAN.calibration-imported.json `
  -OutputPlanPath .\tools\breakthrough-pointer-acceptance\NO328_BREAKTHROUGH_POINTER_PLAN.calibrated.json
```

## 静态校验

静态校验不会寻找或启动 Player：

```powershell
pwsh -File .\tools\breakthrough-pointer-acceptance\Invoke-BreakthroughPointerAcceptance.ps1 `
  -PlanPath .\tools\breakthrough-pointer-acceptance\NO328_BREAKTHROUGH_POINTER_PLAN.template.json `
  -ValidateOnly
```

未校准模板应返回 `PLAN_SCHEMA_VALID_CALIBRATION_PENDING`。正式执行会主动拒绝未校准计划。

校准结束后，必须先关闭用于校准的 Windows Player 及其自带 sidecar，再重新启动一组干净进程进行正式验收。不要复用校准期间一直运行的进程，否则 15 秒准备期会在正式动作开始前耗尽。正式工具会在注入任何输入前校验：权威快照仍处于 `PREPARATION`、`phaseTimer.elapsedSeconds <= 2`、`preparationRemainingSeconds >= 13`，并核对地图、B0 配置、规则构建和 sidecar bundle 的完整身份；任一不符都会拒绝执行。

## 正式执行

Player 和其 Node sidecar 已真实运行后，再传入校准计划和一个新的空证据目录：

```powershell
pwsh -File .\tools\breakthrough-pointer-acceptance\Invoke-BreakthroughPointerAcceptance.ps1 `
  -PlanPath .\tools\breakthrough-pointer-acceptance\NO328_BREAKTHROUGH_POINTER_PLAN.calibrated.json `
  -EvidenceDirectory .\tuanjie-no328-environment-integration\Evidence\NO328BreakthroughPointerAcceptance
```

若同名 Player 有多个窗口，必须使用 `-TargetProcessId` 指定唯一目标。工具每次输入前验证该窗口是前台窗口；焦点无法确认时立即停止，避免误点其他程序。

## 证据输出

- `BREAKTHROUGH_POINTER_ACCEPTANCE.json`：执行结论、窗口、手势计数、截图 Hash，并明确没有直接 Gameplay API 写入或 `Button.onClick`。
- `BREAKTHROUGH_POINTER_ACTIONS.jsonl`：每个系统级点击、拖动、滚轮以及每个只读检查的时间线。
- `BREAKTHROUGH_RUNTIME_EVENTS.jsonl`：从真实 sidecar 只读取得的 Simulation 事件。
- `01_...png` 至 `10_...png`：Windows 客户区真实截图，固定 `1280×720`。
- 连续 AVI 必须由 Player 内证据组件在真实“开始进攻”按钮被指针命中后启动，并由权威结果结束；该接线需在本轮场景构建中单独验证。本工具不拼接截图伪造视频，也不会把“已有组件”误报成“已经接线”。

执行前先核对本轮 Player 的开始/结果是否已真实接入录像 Begin/End；执行后再核对 Player 自己输出的 AVI/性能 JSON、Windows Player 日志，以及事件中是否真实出现：

- `TOWER_PROJECTILE_LAUNCHED`
- `TOWER_PROJECTILE_HIT`
- `STRUCTURE_HIT / TOWER_01`
- `STRUCTURE_DESTROYED / TOWER_01`
- 塔毁后 `STRUCTURE_HIT / CORE_01`

如自然对局没有完成这条连续链路，结果必须如实记为未通过，不能改血量、关 AI 或跳状态补证。

