# dsh-model-router / 模型路由器

Automatically route each model call to a different model by task type, with configurable rules. / 按任务类型自动给每次模型调用分配不同模型，规则可配置。

## Features / 功能

- **Task-type routing / 按任务类型路由**：rules match keywords in the task text (case-insensitive substring), e.g. code tasks, long-context documents, planning. / 规则按任务文本中的关键词（大小写不敏感子串）匹配，如代码、长文档、规划类任务。
- **Manual `#tag` override / 手动标签切换**：a `#tag` in the message (e.g. `#旗舰`, `#code`) wins over automatic rules. / 消息中带 `#标签` 即手动指定模型，优先于自动规则。
- **Catalog freshness check / 模型目录校验**：routes are validated against the Host model catalog and corrected before each step; unknown entries degrade to fresh (never blocked). / 路由会对照宿主模型目录校验并自动纠正，查不到的条目按可用处理、不阻塞。
- **Safe fallback / 安全回退**：when no rule matches, the call keeps its own configured model (agent-default-model); explicitly selected subagent models are untouched. / 无规则命中时保留调用自带的模型（agent-default-model），显式指定的子代理模型不受影响。
- **Settings UI / 设置界面**：edit rules visually in Settings (rules are plain config; no code changes needed). / 在设置页可视化编辑规则，无需改代码。

## Install / 安装

```
# via dsh CLI
dsh plugin add dsh-model-router
```

Or install from the plugin market's Discover tab. / 也可在插件市场“发现”标签一键安装。

> Note: brand-new npm releases may hit pnpm's ~24h release-age wait; if installation fails right after publishing, retry later or follow the release-age wait guide on dshmarket.com.

## Configuration / 配置

The bundle ships a prefilled rule set so routing works on first install. Two config keys / 插件自带预置规则，开箱即用。两个配置项：

```yaml
default: {}   # fallback route {provider, model, reasoningEffort}; empty = keep the call's own model
rules:
  - id: code           # unique rule id
    label: 代码 / code # display label
    match: [代码, code]  # keyword substrings; also usable as manual #tags
    provider: xiaomi   # provider id from your model catalog
    model: mimo-v2.6-pro
    reasoningEffort: high  # optional
```

Matching order / 匹配顺序: manual `#tag` first, then the first rule whose keyword appears in the task text. Entries whose `match` values start with `#` in the prefilled set are tag-only and never fire on ordinary prose. / 先匹配手动 `#标签`，再按顺序匹配关键词；预置规则中以 `#` 开头的条目仅供手动触发。

## Requirements / 要求

- DSH `^0.3.0-rc.3` (uses the `agent/inbox/claimed` + `agent.model.select()` contract).

## Development / 开发

```
npm test   # runs tests/smoke.mjs against the pure routing logic (no Host needed)
```

Routing decisions live in `logic.js` (dependency-free); `index.js` wires them into the Harness; `client.js` provides the settings page.

## License / 许可

MIT