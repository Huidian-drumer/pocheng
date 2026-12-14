# NO328 战斗正面与可读性修复：Windows 指针验收

本目录是 `V1_NO328_COMBAT_FRONTAGE_AND_READABILITY_REPAIR` 的独立验收入口。旧版工具、旧计划与旧证据均不覆盖。

## 证据边界

- 证据分类固定为 `TOOL_SIMULATED_POINTER` / `ARTIFICIAL_UI_DRIVEN`，不能写成真人手测。
- 输入只通过 Windows `SetCursorPos` 与 `SendInput` 进入真实 `1280×720` Player。
- 桥接只允许 `GET /snapshot` 与 `GET /events` 观察，不发送 Gameplay POST，不直接调用 `Button.onClick`，不写 HP、塔状态、结果或计时。
- 三条路径均从 `PREPARATION` 自然运行到 `RESULT`。每条结果页至少保留 3000 ms 后才重开。
- 工具不会启动或关闭 Player；运行前需要人工启动一组干净的新修复版 Player 与其 sidecar。

## 计划约束

- A：主路六队。先在屏幕可见高亮区成功投放，再对完全相同的屏幕坐标复点以触发 `POSITION_BLOCKED`，保持选择并在另一高亮点继续。第一到最后一次地面投放之间不会用 Snapshot 选择坐标。
- B/C：使用完全相同的兵种顺序、投放坐标与固定延迟。唯一有意差异是 C 在六队投入后使用一次实际消耗的集结指向 `CORE_01`，B 不集结。
- 保存活塔、塔毁（A/B）、首次核心交战和最终结果 Snapshot，并保留相应真实客户区截图，以供站位分配和等待状态分析。
- C 允许在塔存活时自然攻击核心，因此计划不会伪造或强等 C 的塔毁事件。

## 最终身份与校准

仓库中的默认计划故意保持 `calibrated = false`，并使用 `PENDING_FINAL_*` 身份占位。正式运行前必须：

1. 用最终修复构建的只读快照填写 `processName`、`mapHash`、`rulesBuildId`、`rulesBuildHash` 与 `bundleHash`；
2. 用最终修复场景导出的指针校准文件复核 UI、两个高亮出兵区、塔、替换后的核心和镜头坐标；
3. 将 `calibrated` 改为 `true`，写入真实 `calibratedAt` 与校准方法；
4. 另存为新的 calibrated 计划，不能覆盖本目录的占位模板。

静态校验占位模板：

```powershell
& .\tools\breakthrough-combat-frontage-repair-acceptance\Invoke-NO328CombatFrontageAndReadabilityRepair.ps1 -ValidateOnly
```

正式运行示例：

```powershell
& .\tools\breakthrough-combat-frontage-repair-acceptance\Invoke-NO328CombatFrontageAndReadabilityRepair.ps1 `
  -PlanPath .\tools\breakthrough-combat-frontage-repair-acceptance\NO328_COMBAT_FRONTAGE_REPAIR_POINTER_PLAN.calibrated.json
```

默认输出到：

`ProductionEvidence/V1_NO328_COMBAT_FRONTAGE_AND_READABILITY_REPAIR/WindowsPointerAcceptance_<timestamp>/`

核心输出包括：

- `BREAKTHROUGH_POINTER_ACCEPTANCE.json`
- `BREAKTHROUGH_POINTER_ACTIONS.jsonl`
- `BREAKTHROUGH_RUNTIME_EVENTS.jsonl`
- `SCREEN_ONLY_POST_SNAPSHOT.json`
- `TOWER_ALIVE_SNAPSHOT_A/B/C.json`
- `TOWER_DESTROYED_SNAPSHOT_A/B.json`
- `CORE_ENGAGEMENT_SNAPSHOT_A/B/C.json`
- `FINAL_SNAPSHOT_A/B/C.json`
- `01_...png` 至 `24_...png`

