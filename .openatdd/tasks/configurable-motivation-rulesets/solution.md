# 方案卡：configurable-motivation-rulesets

<!-- openatdd:recommendation -->
## 推荐方案

新增一个工作区级、版本不可变的 `MotivationRulesetService`，把当前心魔数值规则固化为内置 `xinmo-default@1`。AI 通过新的 `clawmate_motivation_rules` 工具提交严格校验的待确认草案；用户明确确认后才能激活。`GamificationService` 在每个日期第一次结算时绑定实际规则版本，后续同日重算继续使用该版本，切换玩法只影响尚未结算的日期。
<!-- /openatdd:recommendation -->

<!-- openatdd:rationale -->
## 为什么适合当前项目

- 延续现有边界：模型负责建议和叙事，代码负责确定性结算，用户负责授权。
- 复用 `JsonCollectionStore` 的工作区隔离、锁和原子写入，不增加数据库或运行时依赖。
- 默认规则逐项复刻当前常量、等级和公式；旧 `gamification.json` 无需迁移即可读取。
- 第一阶段只开放已经存在的日结参数，不提前引入通用事件 DSL、媒体发放或 Desktop 编辑器。
- 将新逻辑放进独立文件，`tools.ts` 仅做最小注册接线，降低与当前未提交改动冲突的风险。
<!-- /openatdd:rationale -->

<!-- openatdd:changes -->
## 主要改动

- 新增规则模型、默认心魔规则、严格解析校验、可读摘要和纯结算函数。
- 新增 `motivation-rulesets.json`，保存待确认提议、不可变版本、当前活动版本和启用历史。
- 新增 `clawmate_motivation_rules` 工具，支持查询、列出版本、提出草案、确认激活和切换旧版本；所有激活动作要求 `confirmed=true`。
- `GamificationService` 为每日 credit 记录可选规则引用；旧记录缺少引用时视为 `xinmo-default@1`，已有日期不会因切换版本而改用新规则。
- 每日复盘在保留现有字段的基础上增加实际使用的规则集引用，方便 AI 解释和测试追溯。
- 更新心魔 skill 指引：AI 可以设计规则草案，但不得自行确认、直接写结算结果或声称未激活规则已经生效。
<!-- /openatdd:changes -->

<!-- openatdd:risks -->
## 风险

- **兼容偏差**：默认规则只要少一个常量就会改变旧结果。缓解：用现有测试和金丝雀夹具逐字段对比 `xinmo-default@1` 与旧实现。
- **历史漂移**：切换规则后重跑旧日期可能重算。缓解：每日 credit 首次绑定版本；旧 credit 自动绑定默认版本；历史版本不可删除或覆盖。
- **AI 越权**：模型可能直接激活或塞入未知字段。缓解：未知字段和越界值在服务端拒绝；激活必须显式 `confirmed=true`，并在 skill 中要求先展示完整摘要。
- **脏工作区冲突**：`tools.ts` 当前已有用户改动。缓解：规则工具主体独立文件，接线前后检查局部 diff，不改现有 daily review 逻辑结构。
- **规则过度自由**：极端参数可能让体系失去意义。缓解：第一阶段对所有数值设置安全范围，等级阈值严格有序且必须包含零起点。
<!-- /openatdd:risks -->

<!-- openatdd:exclusions -->
## 明确排除

- 不实现图片、语音、视频、物质奖励或支付发放。
- 不实现任意事件/条件/动作 DSL、动态成就 DSL、规则市场或跨用户同步。
- 不让 AI 自动确认或每次结算时临场调整规则；有限自动调参留待后续授权模式。
- 不新增 Desktop 规则编辑器，不改 Observer 协议、截图监督、任务 Provider 或 Codex 验收流程。
<!-- /openatdd:exclusions -->

## 实现细节

### 1. 规则模型与确定性计算

新增 `motivation-rules.ts`：

- `MotivationRules` 第一版仅包含：
  - 完成任务基础奖励与小计上限；
  - frog 完成加成；
  - frog/habit/side 逾期惩罚；
  - 连续达标完成率、达标奖励和连续加成上限；
  - 专注时长门槛与奖励；
  - 每日奖励/惩罚上限；
  - 意志等级名称和阈值。
- 导出内置 `XINMO_DEFAULT_RULESET`，数值与当前实现逐项一致。
- `parseMotivationRulesDraft()` 递归拒绝未知字段、非有限数字、越界值、重复或无序等级；不依赖模型或工具声明完成运行时校验。
- `evaluateDailyOutcome()` 是无 I/O 纯函数；输入规则、当前记录、当日摘要与时间，输出新记录和结算结果。
- 固定成就定义仍在代码中，沿用现有顺序和一次性解锁行为。

### 2. 版本注册表

新增 `motivation-ruleset-service.ts`，复用 `JsonCollectionStore` 写入工作区级 `motivation-rulesets.json`：

- 内置 `xinmo-default@1` 不必复制入文件，但始终可查询和激活。
- 自定义版本一经确认即不可修改；再次调整必须创建新版本。
- 待确认提议包含 `proposalId`、目标 `rulesetId/version`、名称、说明、规则、摘要、创建时间和状态。
- 注册表保存唯一 `activeRef` 和启用历史；重复确认同一提议返回同一结果。
- 切换旧版本只写新的启用记录，不复制或覆盖版本。
- ID 使用现有 Node `crypto` 能力生成；存储继续沿用 0600、文件锁和原子 rename 行为。

### 3. 结算版本绑定

扩展 `GamificationDayCredit`，增加可选 `rulesetId`、`rulesetVersion`：

- 已存在的旧 credit 没有引用时固定解释为 `xinmo-default@1`。
- 当日已有 credit 时，无论当前活动版本如何变化，都继续使用该 credit 的规则版本进行修订和幂等重算。
- 尚未结算的日期使用当前活动版本，并把引用写入 credit。
- `gamification.json` 外层 `schemaVersion: 1` 和现有字段保持不变，新增字段为可选兼容扩展。
- `DailyOutcomeResult` 增加 `ruleset` 引用；`clawmate_daily_review` 只做加法透传，不改变现有字段和 `companionMode` 判定。

### 4. 工具和 Agent 指引

新增独立 `motivation-rules-tool.ts`，由 `tools.ts` 注册：

- `get_active`：查询当前版本、启用时间和摘要。
- `list_versions`：列出内置及已确认版本。
- `propose`：保存合法草案，返回待确认摘要，不激活。
- `activate_proposal`：要求 `confirmed=true`，确认并激活提议。
- `activate_version`：要求 `confirmed=true`，切换到既有版本，用于回滚。

更新中英文 `xinmo-productivity` skill，要求 AI 在激活前展示名称、主要参数变化、预期影响和风险；用户没有明确同意时只能停留在提议状态。

### 5. 测试与验证

- 新增规则纯函数和严格校验测试，覆盖默认值、边界、未知字段、等级排序与极端值拒绝。
- 新增规则集服务测试，覆盖提议、非法拒绝、显式确认、重复确认、版本切换和并发存储。
- 扩展 gamification 测试，覆盖默认规则金丝雀、旧 credit、同日版本绑定、自定义结算、跨日切换和历史不重写。
- 新增工具纵向测试，执行 `get_active → propose → invalid propose → activate_proposal → daily_review → activate_version`。
- 运行现有 companion snapshot、productivity、plugin 注册、完整 Node 测试和 typecheck。

## 影响路径

- `packages/clawmate-companion/src/core/productivity/motivation-rules.ts`（新增）
- `packages/clawmate-companion/src/core/productivity/motivation-ruleset-service.ts`（新增）
- `packages/clawmate-companion/src/core/productivity/motivation-rules-tool.ts`（新增）
- `packages/clawmate-companion/src/core/productivity/gamification.ts`
- `packages/clawmate-companion/src/core/productivity/runtime.ts`
- `packages/clawmate-companion/src/core/productivity/tools.ts`（仅最小接线）
- `packages/clawmate-companion/skills/xinmo-productivity/SKILL.md`
- `packages/clawmate-companion/skills/xinmo-productivity/SKILL.zh.md`
- 对应新增/扩展测试文件

## 验收追踪

| 验收 | 实现 | 验证 |
|---|---|---|
| AC-01 | `xinmo-default@1`、旧 credit 默认绑定、保持 daily review/companion 接口 | 默认规则金丝雀、旧 JSON 夹具、现有 gamification/companion/store 测试 |
| AC-02 | 严格草案解析、原子保存待确认提议 | 合法/非法/未知字段/越界值及无部分写入测试 |
| AC-03 | 显式确认、不可变版本、唯一活动引用和重复确认幂等 | 工具级提议→确认→重复确认→查询旅程 |
| AC-04 | 纯规则结算、daily credit 版本引用、daily review 加法透传 | 自定义参数边界、同日重试/修订、规则引用断言 |
| AC-05 | 历史 credit 固定版本、激活历史、旧版本重新启用 | 两版本跨日结算、切换与历史快照回归 |
| AC-06 | `clawmate_motivation_rules` 工具及 skill 使用边界 | 插件注册与完整管理/结算纵向集成测试 |
