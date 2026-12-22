# 模型路由器插件 — 交付审查清单（Lead 交叉验证所得）

子代理交付后逐条核对，缺了会导致配置界面写不进或路由不生效。

## 配置写回（configForms）关键契约
1. **Config 字段必须 `.volatile()`**：`rules`(z.array)、`enabled`、`default` 全部 `.volatile()`。
   - 依据 `dsh-settings/lib/index.js:507`：写非 volatile 路径抛 `Config field "<path>" is not volatile`。
   - 模板 `dsh-tool-subagent/lib/model-selection-settings.js`：`enabled: z.boolean().default(false).volatile()`、`allowedModels: z.array(...).default([]).volatile()`。
2. **configForms namespace = 插件 entry id**：`configForms.get('model-router')`（不是包名）。
   - 依据 `dsh-client-ui-settings/lib/client.js:1294`：`{ namespace: entryId }` → `ctx.remote.settings.mutate(namespace, ops, revision)`。
3. **数组写法**（`dsh-settings/lib/types/index.js` applyPathOp）：
   - 整组替换：`mutate([{ op:'set', path:['rules'], value: <整个数组> }])`
   - 改单条：`path:['rules','0','model']`（数字索引）
   - 删单条：`op:'unset'` + `path:['rules','0']`（splice）
4. **快照/栅栏**：`getSnapshot()` → `{status,value,base,user,revision,writable}`；`value` 是整个 Config。`mutate(ops, expectedRevision)` 返回 boolean，false=被拒(已自动 recover)。参考 settings-subagent 的 `SubagentModelSelectionCardController`。

## Host 路由引擎契约
5. **DSH 0.3 契约（🔴 曾因违反导致整轮运行失败）**：
   - ❌ **禁止用 `agent/request` 改 provider/model/reasoningEffort**。该事件已 `@deprecated`，
     契约原文：*"a replacement may adjust controls but **must keep the provider, model, and
     reasoning effort selection**"* + *"**do not add new listeners**"*。
     违反即抛 `agent/request proposed "X" after step preparation fixed "Y"`，整轮失败。
   - ✅ **正确做法**：`agent.model.select({provider, model, reasoningEffort?})`，且必须在
     **step preparation 之前**调用。
   - **时序依据**（`dsh-agent-loop/src/agent.ts`）：
     L290 `this.inbox.claim()` → 触发 **`agent/inbox/claimed`（同步 emit）** → L291 `this.model.current()` 捕获 selection。
     所以 `agent/inbox/claimed` 是**唯一赶得上的钩子**；`agent/pre-step`（L298）已经太晚，
     只能做异步修正，效果从下一步开始。
   - `AgentModel.select()` 是**同步**（`void`），写入 `pending`；`current()` 返回 `pending ?? lastUsed`。
     `agent/inbox/claimed` 的 handler **不得 await**，否则 select 会晚于 selection 捕获。
   - **推理强度**：换模型时若规则未显式指定 effort，必须**不携带**旧模型的 effort
     （否则适配器报 "does not support reasoning effort"）。用 `selectionFor()` 处理。
   - `agent/pre-step(this, {agent,messages,turn,step,signal,modelSelection}, next) => PreStepDecision`：
     `modelSelection` 是 **Readonly**，不能改；`PreStepDecision` 只有 `messages` + `startsRequestSeries`，
     **没有 selection 字段**。保留它做 catalog 修正与状态清理。
6. **文本提取**：`message.content` 是 block 数组，`block.type==='text'` → `block.text`（见 agent-loop `textOf`）。
7. **分类**：手动标签 `#<类型>` 优先；否则关键词命中；多规则取第一条；无匹配回退 default（不改 provider/model 用 next() 原值）。

## bundle 与显示
8. `package.json`：dsh.bundle.patch + dsh.client(platform/immediate/inject) + exports(./client, ./locale/*.json, ./icon) + files 全量。
9. `cordis.patch.yml`：insert `id: model-router`, `name:'@local/model-router'`, `config:` 预填规则+default。
10. locale en+zh meta.title/description（中文「模型路由器」）；界面文案走 ctx.locale。
11. 原创 icon.svg <256KiB。
12. **组件不得裸引用 apply 局部变量**（ctx/t 放模块级 let）。
13. 主题只用 `--dsw-alias-*`/`--dsw-radius-*`；不 require ui-primitives。
14. smoke 测试覆盖（`tests/smoke.mjs`，13 用例）：
    - `selectionFor` 五种情形（换模型丢 effort / 显式 effort / 一致不调 / 首次 / null）
    - `claimed` 同步性（**select 必须在函数返回前发生**）、按关键词路由、一致时不调 select
    - sticky 跨 step 保持、跨 turn 重置
    - **回归锁**：`index.js` 不得再注册 `agent/request`；`agent/inbox/claimed` 必须先于 `agent/pre-step` 注册
    - `preStep` 的 catalog 修正（失效回落 default）

## 交付后验证
- plugin_manager install_bundle → 看 `application: applied`。
- cordis_inspect_query Config.listConfigs name=@local/model-router 确认 schema 含 volatile 字段。
- 页面确认 设置→模型路由器 出现、能增删改规则并保存。
