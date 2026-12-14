# 《破城》最新版下载与恢复

最新版开发基线：2026-10-10，原道路战斗整合。公开源码不含商业素材、历史运行证据、打包产物、依赖缓存及本地账号数据。

## 直接运行 Web 原型

从 [GitHub 下载源码 ZIP](https://github.com/Huidian-drumer/pocheng/archive/refs/heads/main.zip)，解压，使用 Node.js 22.12 或更新的兼容版本，在目录内执行：

```sh
npm ci
npm run dev
```

浏览器打开终端显示的地址，中文部署原型使用 `/?prototype=deployment-zh`。这是历史 Web 玩法入口，不是最新 3D 场景的复刻。

## 验证最新战斗逻辑

```sh
npm run build
npm test
npm run build:no328-road-live-march-bridge
npm run diagnose:current-play
npm run start:no328-road-live-march-bridge
```

最新 Bridge 监听 `127.0.0.1:4322`。诊断脚本输出离线 Simulation 战斗记录，并非 Windows 真人试玩。冻结道路合同位于 `config/maps/NO328_ORIGINAL_ENVIRONMENT_ROAD_CORRIDOR_V1.json`，版本 1.1.0；战斗规则身份 `NO328_ORIGINAL_ROAD_LIVE_MARCH_COMBAT_RULES_2026_10_10_V1`。

## 恢复 3D 开发环境

- Tuanjie 1.10.3 / Editor 2022.3.62t15，URP 14.2.0-t1；参考 `integrations/tuanjie/Packages/`。
- 自行准备合法授权的 NO328/TARBO Tower Defense Pack 与冻结角色所需的 Toony 资源。原始作者场景是 `Assets/TARBO-TowerDefensePack/Demo/Tarbo Rush_River.unity`。
- 将 `integrations/tuanjie/Assets/StrategyDefense/` 中的自研脚本与 `Assets/StreamingAssets/config/` 下的地图配置导入对应工程。
- 需恢复原项目中经授权的角色 Prefab、材质、Noto Sans SC 字体以及原场景和干净生产副本。源代码中的 `V1CharacterProductionBuilder`、`NO328ProductionSceneBuilder`、`NO328OriginalEnvironmentRestoreBuilder` 提供生成参考；最终构建器有严格的场景身份和 Hash 校验，不保证任意资源版本重建后自动匹配。
- 原工作区的 Tuanjie 工程通常位于仓库根目录的 `tuanjie-no328-environment-integration/`。最新构建器依赖同级源码根目录生成的 `dist-road-live-march-bridge/`。完成资产与身份核验后，用 `NO328OriginalRoadLiveMarchBuilder.BuildWindowsBatch` 构建。

**限制：** 最新 Windows Player 在 2026-10-10 因编辑器许可证机器绑定错误未能生成；该版尚未完成 Windows 指针验收。公开下载不包含这些商业资产或其派生场景，不能仅靠下载 ZIP 恢复完整的 3D 画面。保留原授权资产和生产副本是恢复完整私有 3D 工程的必要条件。

产品视觉与体验仍待人工验收。本次开源同步不改变玩法、规则数值或产品状态。
