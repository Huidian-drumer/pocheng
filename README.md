<div align="center">

# 破城 · Po Cheng

**从营地出兵，沿道路推进，在正面攻坚中突破防线。**

[![CI](https://github.com/Huidian-drumer/pocheng/actions/workflows/ci.yml/badge.svg)](https://github.com/Huidian-drumer/pocheng/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/Code%20License-MIT-22c55e.svg)](LICENSE)
[![TypeScript](https://img.shields.io/badge/Simulation-TypeScript%205.9-3178c6.svg)](https://www.typescriptlang.org/)
[![Status](https://img.shields.io/badge/Status-Playable%20Prototype-f59e0b.svg)](#项目状态)

[快速开始](#快速开始) · [玩法与架构](#玩法与架构) · [3D 资产接入](docs/ASSET_SETUP.md) · [贡献](CONTRIBUTING.md) · [首页规划](docs/HOMEPAGE_PLAN.md)

</div>

![破城 Web 运行画面](docs/images/pocheng-runtime.png)

《破城》是一款小队攻坚策略游戏原型。玩家选择兵种、组织进攻，小队会沿路线推进、接敌并攻击防御设施与核心；玩家可以通过集结改变部队的进攻目标。

> 这是可公开分发的源码仓库。私有 3D 演示使用的部分商业美术资产不具备再分发授权，因此仓库只提供自研代码、测试、地图配置和表现层接入代码，不包含商业模型、纹理、动画、原始演示场景或含这些资产的构建。

## 最新开发版本（2026-10-10 源码）

最新主线为原 No328 环境道路战斗：基地出战、主路/侧路、过桥、接敌、战后回到原路线、攻击核心及结算。旧突破战与 Web 模式仍保留。

**最新 3D Windows Player 尚未生成**（上次构建被编辑器许可证阻止）。当前公开仓库能运行 Web 原型、最新规则 Simulation 和本地表现 Bridge，但 Web 原型不等同于最新 3D 战斗。3D 重建需要独立取得合法素材，按 [恢复与构建指南](docs/RESTORE_CURRENT_VERSION.md) 操作。源码不会包含商业场景或成品。

## 项目状态

| 项目 | 当前状态 |
| --- | --- |
| TypeScript Simulation | 可运行，50 ms 固定逻辑步 |
| Web 灰盒与中文部署原型 | 可本地启动 |
| 自动推进、接敌、死亡与结构攻击 | 已实现 |
| Tuanjie 3D 表现层适配 | 源码开放，需自行准备合法资产 |
| Windows 3D 成品包 | 不公开分发第三方商业资产 |
| 微信小游戏 | 实验性，未作为公开版本承诺 |
| 产品视觉与完整体验 | 仍在迭代，不代表最终品质 |

当前仓库保留研发中的多种历史入口，目的是让玩法演进和架构边界可检查；它不是已经完成平衡与内容生产的发行版。

## 核心玩法

```text
选择兵种 → 下达出战命令 → 沿路线推进 → 自动接敌
    → 摧毁防线或转移目标 → 攻击核心 → 得到结果
```

- 首发职业：步兵、长枪兵、弓兵、盾兵；
- 战斗行为由唯一 Simulation 结算，画面和动画只负责表现；
- 结构攻击使用确定性站位，区分近战与远程位置；
- 玩家命令先进入 Command 层，再改变游戏状态；
- 地图、导航、视野、Objective、Capture 与旧 RTS 模式继续保留，便于回归验证。

## 快速开始

需要 Node.js 22.12 或更高版本。

```bash
git clone https://github.com/Huidian-drumer/pocheng.git
cd pocheng
npm ci
npm run dev
```

Vite 启动后可访问：

- `/`：Web 第一可玩版本；
- `/?prototype=deployment-zh`：中文部署型自动战斗原型；
- `/?legacy=1`：保留的早期 RTS 模式；
- `/?gate=g1`、`/?gate=g2`、`/?gate=g3`：阶段性调试入口。

## 验证

```bash
npm run build
npm test
npm run map:breakthrough:check
```

最新原道路战斗 Simulation 的本地表现桥默认监听 `127.0.0.1:4322`：

```bash
npm run start:no328-road-live-march-bridge
```

Bridge 只接受 localhost 来源，不上传数据，也不包含账号、令牌或商业资产。旧突破战使用 `npm run start:breakthrough-bridge`（4320）。

## 玩法与架构

```mermaid
flowchart LR
  A[鼠标 / 触摸] --> B[Input Adapter]
  B --> C[Command]
  C --> D[TypeScript Simulation<br/>50 ms fixed step]
  D --> E[只读 Snapshot]
  D --> F[表现 Events]
  E --> G[Canvas / DOM]
  E --> H[Tuanjie 3D Presenter]
  F --> G
  F --> H
```

Simulation 是位置、HP、命令、战斗、死亡、目标和结果的唯一权威。Renderer、DOM、Animator、Collider 与场景 Transform 不直接扣血、占领目标或决定胜负。详细说明见 [架构文档](docs/ARCHITECTURE.md)。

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

公开仓库不包含 TARBO/NO328 Tower Defense Pack、Toony Tiny RTS Set、Toony People 等需要单独授权的模型、纹理、动画、场景或 Windows 构建。

如果你依法持有这些资产，可参考 [3D 资产接入说明](docs/ASSET_SETUP.md) 在本地重建表现层。MIT 许可证只覆盖本项目自研代码，不改变任何第三方资产的许可证；完整边界见 [第三方声明](THIRD_PARTY_NOTICES.md)。

## 参与项目

- 提交问题：使用 GitHub Issues 描述复现步骤和期望结果；
- 提交代码：先阅读 [CONTRIBUTING.md](CONTRIBUTING.md)，确保构建、地图检查与测试全部通过；
- 报告安全问题：请按 [SECURITY.md](SECURITY.md) 的方式私下报告；
- 不要在 Issue 或 PR 中上传商业资产包、许可证文件、密钥或个人路径日志。

## 许可证

自研代码与公开文档采用 [MIT License](LICENSE)。第三方软件与资产不在 MIT 授权范围内。
