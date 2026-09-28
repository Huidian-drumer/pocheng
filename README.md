# 破城

《破城》是一款小队部署与自动攻坚策略原型。玩家选择兵种并在合法区域部署，小队会自动推进、接敌、攻击防御塔和指挥所；玩家可以使用一次“集结”改变全军目标。

![破城 3D 运行画面](docs/images/pocheng-runtime.png)

> 当前仓库是可公开分发的源码版。完整 3D 演示使用的部分第三方商业美术资产不允许再分发，因此不包含在仓库中；对应的 TypeScript 游戏逻辑、测试、地图配置和 Tuanjie 表现层接入代码已保留。

## 当前包含

- 50 ms 固定步长的 TypeScript Simulation；
- 部署、自动推进、自动接敌、死亡、目标攻击和一次集结；
- 步兵、长枪兵、弓兵、盾兵与规则 AI；
- 确定性的结构攻击站位、近战/远程分层和等待重试；
- 地图、导航、视野、Objective、Capture 与历史 RTS 模式；
- Canvas Web 原型和中文部署型原型；
- 本地 Gameplay Bridge；
- 仅包含自研代码的 Tuanjie 表现层适配器；
- 单元测试与地图一致性检查。

## 快速开始

需要 Node.js 22.12 或更高版本。

```bash
npm ci
npm run dev
```

Vite 启动后可访问：

- `/`：当前 Web 第一可玩版本；
- `/?prototype=deployment-zh`：中文部署型自动战斗原型；
- `/?legacy=1`：保留的早期 RTS 模式；
- `/?gate=g1`、`/?gate=g2`、`/?gate=g3`：各阶段调试入口。

## 验证

```bash
npm run build
npm test
npm run map:breakthrough:check
```

突破战 Simulation 的本地只读表现桥默认监听 `127.0.0.1:4320`：

```bash
npm run start:breakthrough-bridge
```

Bridge 只接受 localhost 来源。它不会上传数据，也不包含任何账号、令牌或商业资产。

## 目录

```text
src/                      TypeScript 游戏逻辑、输入、Web 表现与 UI
config/                   规则和地图定义
tests/                    自动化测试
tools/                    地图校验、诊断与本地 Bridge
integrations/tuanjie/     Tuanjie 运行时接入代码（不含第三方资产）
docs/                     架构、资产接入和公开发布说明
```

## 3D 版本与资产

公开仓库不包含 TARBO/NO328 Tower Defense Pack、Toony Tiny RTS Set 等需要单独授权的模型、纹理、动画、场景或 Windows 构建。它们的许可不允许把原始包或演示场景作为开源仓库内容再次分发。

如果你依法持有这些资产，可参考 [3D 资产接入说明](docs/ASSET_SETUP.md) 在本地重建表现层。公开仓库中的 MIT 许可证只覆盖本项目自研代码，不改变任何第三方资产的许可证。

## 设计原则

- Simulation 是位置、HP、战斗、死亡、目标和结果的唯一权威；
- 鼠标/触摸先转换为 Command，再由 Simulation 修改状态；
- Renderer、DOM、Animator、Collider 和场景 Transform 不直接结算玩法；
- 3D 端消费只读 Snapshot 和表现事件；
- 逻辑帧固定为 50 ms，渲染只做插值；
- Camera 与 Vision 分离；
- 同一输入、配置和种子应产生确定性结果。

更多说明见 [架构文档](docs/ARCHITECTURE.md)。

## 许可证

自研代码采用 [MIT License](LICENSE)。第三方软件与资产见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。

## 贡献

欢迎提交 Issue 和 Pull Request。开始前请阅读 [CONTRIBUTING.md](CONTRIBUTING.md)。
