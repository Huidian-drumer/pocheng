# Contributing

感谢你参与《破城》。提交改动前请遵守以下约定：

1. 不提交来源不明或禁止再分发的模型、纹理、音频、字体、场景和构建产物。
2. 不把战斗结算写进 DOM、Canvas、Animator、Collider 或场景对象。
3. 输入先转换为 Command；Simulation 保持唯一玩法权威。
4. 保持 50 ms 固定逻辑步，新增随机行为必须可以由种子复现。
5. 为规则改动补充或更新测试，并运行：

   ```bash
   npm run build
   npm test
   npm run map:breakthrough:check
   ```

6. Pull Request 说明应包含：问题、改动范围、玩法影响、验证结果和资产许可来源。

发现安全问题请按 [SECURITY.md](SECURITY.md) 私下报告，不要在公开 Issue 中披露可利用细节。
