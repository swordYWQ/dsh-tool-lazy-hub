<p align="center">
  <img src="https://raw.githubusercontent.com/swordYWQ/dsh-tool-lazy-hub/main/assets/banner.png" alt="dsh-tool-lazy-hub：DSH 按工作区手动管理工具懒加载。默认全开，只收起你手动关闭的能力组，被收起的工具仍可检索、按需激活；首次实测首轮上下文约 100K tokens，关闭部分无关组后可压到 40 多 K。" width="100%">
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/dsh-tool-lazy-hub"><img src="https://img.shields.io/npm/v/dsh-tool-lazy-hub?style=flat-square&color=2563EB&label=npm" alt="npm version"></a>
  <a href="https://github.com/swordYWQ/dsh-tool-lazy-hub/blob/main/LICENSE"><img src="https://img.shields.io/github/license/swordYWQ/dsh-tool-lazy-hub?style=flat-square&color=0EA5E9" alt="MIT License"></a>
  <img src="https://img.shields.io/badge/DSH-%5E0.3.0--rc.4-4F46E5?style=flat-square" alt="DSH ^0.3.0-rc.4">
  <a href="https://github.com/topics/dsh-plugin"><img src="https://img.shields.io/badge/topic-dsh--plugin-16A34A?style=flat-square&logo=github&logoColor=white" alt="GitHub topic: dsh-plugin"></a>
  <a href="https://github.com/swordYWQ/dsh-tool-lazy-hub/stargazers"><img src="https://img.shields.io/github/stars/swordYWQ/dsh-tool-lazy-hub?style=flat-square&color=EAB308&label=stars" alt="GitHub stars"></a>
</p>

**dsh-tool-lazy-hub** 是 **DeepSeek Harness（DSH）** 的**手动按需加载**插件：每个工作区都可以单独决定默认加载哪些能力组。插件默认全开、不隐藏任何工具；你在发送栏的「工具开关」里手动关掉的能力组会从模型的常驻工具面中收起，但不会卸载，仍可通过 `tool_search` 检索、通过 `tool_activate` 按需激活。

能力组按**当前会话的工具目录**实时生成：常见工具族保留友好的分组与显示名，MCP 工具按服务器分组；未预置的第三方工具同样会按命名空间或独立工具自动成组，不会因为不在本地插件名单里就没有分组。你换了 MCP 服务器、装了新插件或新工具，分组也会随之变化。

> 仓库版本 **0.5.1**（未发布 npm）。npm 上当前为 `0.4.0`；想用最新的友好分组、未识别工具兼容与清理后的实现，请从 GitHub 安装。

## 目录

- [为什么需要它](#为什么需要它)
- [效果对比](#效果对比)
- [安装](#安装)
- [快速开始](#快速开始)
- [界面](#界面)
- [行为规则](#行为规则)
- [能力组如何生成](#能力组如何生成)
- [偏好存储](#偏好存储)
- [配置](#配置)
- [Host HTTP API](#host-http-api)
- [兼容性](#兼容性)
- [测试](#测试)
- [插件信息与收录](#插件信息与收录)
- [许可](#许可)

## 为什么需要它

DSH 会把当前会话可用工具的**名称、描述与参数 schema** 一起送入模型上下文。内置工具、已装插件与各个 MCP 服务器叠加后，工具定义很容易达到数十万字符；但同一时间你通常只在一个工作区里做事，许多已安装的能力当下用不到，而它们的工具定义每轮请求都会重复发送、持续占用上下文。

dsh-tool-lazy-hub 把「要不要加载某类能力」交给你按工作区决定：

- **安全优先**：默认全开；核心能力组（`core`、`ops`、`subagent`、`acp`、`cordis`、`job`、`schedule`、`team`）永远不可关闭；晚挂载的工具不会被遗漏。
- **按工作区记忆**：同一工作区的新会话沿用你的选择，其他工作区不受影响。
- **收起不等于卸载**：关闭的组仍可检索、可激活；重新打开开关即可恢复默认加载。
- **随环境变化**：常见工具族有内置的友好分组，其余工具按名称自动成组，不要求插件先出现在本地名单里。

## 效果对比

<p align="center">
  <img src="https://raw.githubusercontent.com/swordYWQ/dsh-tool-lazy-hub/main/assets/context-comparison.png" alt="效果对比信息图：首次实测，默认全开时首轮上下文约 100K tokens；手动关闭部分与本工作区无关的能力组后，可压到 40 多 K tokens。工具定义每轮请求都会重复发送，因此省下的是每一轮都会发生的上下文消耗。" width="100%">
</p>

**首次实测**：全部能力组开启时，首轮上下文约 **100K tokens**；手动关闭部分与本工作区无关的能力组后，可以压到 **40 多 K**。

| 观测项 | 默认全开 | 关闭部分无关组后 |
| --- | ---: | ---: |
| 首轮上下文规模（首次实测，约数） | 约 100K tokens | 40 多 K tokens |
| 后续每轮请求 | 工具定义继续随请求占用上下文 | 继续省下被收起的那部分 |

- **每轮都能省下来**：工具定义不是只在第一轮发送。只要工具仍在常驻工具面里，后续每一轮请求都会再次带上；收起无关能力组，减少的是每一轮重复发生的上下文消耗。
- **给对话留出预算**：上下文越长，留给对话、代码和工具结果的空间越少，也更容易触发压缩。按工作区只保留当前要用的能力组，可以让每轮请求更轻。
- **选择由你掌握**：插件默认全开，不会自动猜测并隐藏任何组；关闭哪些组由你按工作区决定。被收起的工具仍可 `tool_search` 检索、`tool_activate` 激活。

> 数据说明：「约 100K → 40 多 K」是首次测试中观察到的整段请求上下文规模（含系统提示、工具定义、对话历史等），为约数，不是精确计费值；不同工作区、已装插件、MCP 服务器与对话长度都会影响结果。浮窗里的 tokens 是插件按工具 schema 字符数做的粗略估算（`Math.round(chars / 2.9)`），只用于比较各组大小，不等同于完整上下文。

## 安装

需要 DSH `^0.3.0-rc.4`；发送栏工具开关要求 Web 界面。

**从 GitHub 安装（最新代码）**

```bash
dsh plugin --profile web add github:swordYWQ/dsh-tool-lazy-hub
```

**从 npm 安装**

npm 上当前为上一版 `0.4.0`（不含 0.5.x 的友好分组兼容与未识别工具分组）。发布新版后可直接安装包名：

```bash
dsh plugin --profile web add dsh-tool-lazy-hub@0.4.0
```

> 示例中的 `web` 请替换为本机正在使用的 profile 名称（桌面端通常为 `desktop`）。刚发布的 npm 版本可能受 pnpm 的发布时效等待影响（通常约 24 小时）；想立刻试用新代码请使用上面的 GitHub 方式。

## 快速开始

1. 安装后打开 DSH 会话。输入框下方发送栏工具栏里的「**工具开关**」就是入口；新会话首屏（尚无历史消息）也可使用。
2. 点击打开浮窗。每个能力组显示工具数量、估算 tokens 与状态徽章；关闭当前工作区用不到的组即可。切换立即生效，并保存为当前工作区的本机默认值。
3. 同一工作区的新会话与已挂载会话会沿用你的选择；其他工作区不受影响。
4. 被关闭组的工具需要使用时，让模型调用两个元工具：

   ```json
   {"name":"tool_search","arguments":{"query":"关键词"}}
   {"name":"tool_activate","arguments":{"activate":["组键或工具名"]}}
   ```

   整组激活仅对当前会话生效；传工具名则只放行那个工具。
5. 在浮窗里重新打开该组，即可恢复该工作区的默认加载，并清除已挂载会话中该组的临时整组激活。

## 界面

<p align="center">
  <img src="https://raw.githubusercontent.com/swordYWQ/dsh-tool-lazy-hub/main/assets/plugin-switch.png" alt="界面示意：发送栏中的工具开关浮窗按能力组列出工具数量、估算 tokens 与状态徽章，包含其他（核心）、MCP 服务器、命名空间等示意组；核心能力组始终开启，固定加载组不可关闭。" width="100%">
</p>

<p align="center"><sub>发送栏里的「工具开关」。<strong>图为界面示意，不是真实截图</strong>：按钮、徽章与提示文案依据客户端实现绘制；组名、工具数与 tokens 为示意数据，真实外观与数值以你的 DSH 环境为准，浮窗仅节选部分能力组。</sub></p>

### 交互细节

- **入口位置**：按钮注册在 `conversation.input.left` 插槽（`order: 10`），位于输入卡片内的发送栏工具栏。新会话首屏与已有会话共用该插槽，因此不需要先发一条消息。
- **浮窗内容**：按当前目录实际存在的能力组列出工具，每组显示工具数量、估算 tokens 与状态徽章：
  - `本工作区加载`：按当前工作区默认加载；
  - `本工作区关闭`：默认不注入工具 schema，但仍可检索、激活；
  - `仅本会话已激活`：当前会话临时激活该整组，不改工作区默认；
  - `固定加载`：由 `pins` 配置声明，不能在浮窗中关闭；
  - `核心 · 始终开启`：核心能力组（`core`、`ops`、`subagent`、`acp`、`cordis`、`job`、`schedule`、`team`），不能在浮窗中关闭。
- **保存范围**：标题下方显示「保存范围：工作区「目录名」」，悬停可看完整路径。
- **开关语义**：开启会恢复该组的默认加载，并清除该工作区已挂载会话里该组的临时激活；关闭会立即隐藏该组，并把选择写入偏好文件。同一工作区的其他已挂载会话立即更新，其他工作区保持不变。
- **新会话预览**：Agent 还不存在或工具尚未挂载完成时，浮窗先用全局工具目录预览并允许提前保存；预览显示「已先保存到当前工作区，开始对话时生效」。预览只统计全局工具，不包含尚未创建的 Agent 作用域工具与插件自己的元工具。首次发消息后按实际挂载的目录应用。若尚未识别工作区，则显示「尚未识别工作区，当前仅为预览」，开关暂不可用。
- **细节操作**：可展开查看该组前 40 个工具名（更多时显示「另有 N 个」）；点「刷新」重新读取；点浮窗外或按 `Esc` 关闭。浮窗打开期间每 3.5 秒同步一次状态。
- **样式**：以 DSH 主题变量为主并带回退色值，浮窗通过 portal 挂到 `document.body`。

## 行为规则

### 默认全开，按工作区手动关闭

- 某个工作区还没有保存选择，或它的 `hiddenGroups` 为空时，所有工具保持原样：插件不调用 `restrict`，也不注入目录提示。
- 只有两种方式会关闭能力组：在「工具开关」浮窗中手动关闭，或手动编辑偏好文件写入 `hiddenGroups`。
- 每次切换立即作用于当前工作区的已挂载会话，并保存为该工作区的本机默认值；同工作区的新会话与其他已挂载会话沿用，其他工作区不受影响。

### 新会话首次发消息前也能选择

- 刚打开新会话、Agent 尚未创建或工具尚未挂载完成时，插件先从全局工具目录生成预览，并从 DSH 会话元数据识别当前工作区，让发送栏开关可以立即保存选择。
- 等 Agent 创建并挂载工具后，同一份选择自动生效；会话级工具清单挂载完成后，浮窗切回实际统计，不会在未挂载完成时提前施加限制。
- 无法可靠识别工作区时只显示预览并禁止写入，不猜测目录，也不把选择归到别的工作区。

### 核心组与固定组

- `core`（界面显示「其他」）组始终开启、不可关闭。它包含基础与核心工具（文件、命令、对话、技能等）；配置里的 `safetyFloor` 列出的工具名也会归入 `core`。内置的文件/命令高级工具、子代理、上下文管理、定时任务、团队任务板、插件调试与后台作业等核心能力组同样始终开启。
- 若目录里找不到任何核心探测工具（例如文件或 shell 类工具尚未挂载），插件出于安全不施加隐藏。
- 在 `pins` 中配置的组键显示为「固定加载」，同样不能关闭；被 `pins` 固定的组不会被写入隐藏列表。

### 懒加载：检索与激活

只要目录里有工具，插件就会注册两个元工具（它们自身不计入能力组与 tokens 估算）：

1. `tool_search({"query":"关键词"})`：在全部能力组（包括被关闭的组）中检索匹配的工具。查询支持工具名、描述与能力组键/名称；空 `query` 返回各组概览，`limit` 默认 8、最大 20。
2. `tool_activate({"activate":["组键或工具名"]})`：激活指定能力组或单个工具；整组激活从下一轮开始生效，只保存在当前会话内存中，不修改工作区默认设置。单个工具激活只放行该工具，不展开整个组。

### 目录提示与晚挂载发现

- **目录提示按需出现**：系统提示只列出尚未加载的组，并提示模型先用 `tool_search` 检索、再用 `tool_activate` 加载；全部可见时该段为空，不增加模型上下文开销。提示预算由 `directory.maxTokens` 控制。
- **自动发现晚挂载的工具**：工具在插件加载之后才挂载时，插件在 `agent/created`、`tools/change`、`agent/pre-step` 以及每 2.5 秒的轮询里刷新目录。新增工具属于已开启组时立即可见；属于被手动关闭的组时加入隐藏列表。

## 能力组如何生成

分组规则在 [`lib/catalog.js`](lib/catalog.js)，依据当前工具目录中的工具名实时生成。浮窗与偏好里的组键如下：

| 工具名形态 | 组键 | 界面名称 | 说明 |
| --- | --- | --- | --- |
| `mcp__<server>__<tool>` | `mcp:<server>` | MCP 服务器 `<server>` | 每个 MCP 服务器一组 |
| 常见工具族的内置规则 | `browser`、`ops`、`web` 等预设键 | 对应友好名称（如「内置浏览器」「联网搜索与抓取」） | 保留熟悉的显示名与分组；其中 `ops`、`subagent`、`acp`、`cordis`、`job`、`schedule`、`team` 始终开启 |
| 基础与核心工具（含 `safetyFloor` 命中的工具名） | `core` | 其他 | 永远开启，不可关闭 |
| 其余含下划线的工具名，取第一段为前缀 | `ns:<prefix>` | 命名空间 `<prefix>` | 适用于任意第三方插件，例如 `acme_sync` → `ns:acme` |
| 其余名称不含下划线的工具 | `tool:<name>` | 独立工具 `<name>` | 每个工具单独成组，可单独关闭，例如 `soloprobe` → `tool:soloprobe` |

例如：`mcp__docs__search` 与 `mcp__docs__export` 同属 `mcp:docs`；`image_generate` 与 `image_describe` 同属 `ns:image`；`web_search` 属于内置的 `web` 组；`read`、`write` 属于 `core`；`acme_sync` 属于 `ns:acme`；`soloprobe` 单独成为 `tool:soloprobe`。

**不依赖本机已安装的插件名单**：常见工具族有内置显示名；没预置、没在本机安装过的第三方插件，只要有工具出现在目录里，就会落入 `ns:<prefix>` 或 `tool:<name>`，不会因为没有本地名单而消失或全部塞进不可区分的「其他」。分组会随该工作区实际安装、挂载的工具变化；偏好中保留的未知组键会在对应工具出现后再生效。

**边界说明**：DSH 当前公开的 Tools API 不提供「工具属于哪个插件」的归属信息。内置友好规则按工具名前缀/名称匹配，`ns:<prefix>` 按第一段下划线切分，因此不等于精确到插件：同一插件的工具若前缀不同，会落到多个组；不同插件的工具若前缀相同，会共用一个组；单名单工具则各自成组。

## 偏好存储

保存位置：`~/.dsh/tool-lazy-hub/preferences.json`

```json
{
  "version": 2,
  "workspaces": {
    "c:\\users\\me\\projects\\demo": {
      "path": "C:\\Users\\me\\projects\\demo",
      "hiddenGroups": ["mcp:demo", "ns:acme"],
      "updatedAt": "2026-01-01T00:00:00.000Z"
    }
  }
}
```

- **按工作区隔离**：`workspaces` 按工作区保存独立默认值。键来自 DSH 会话头中的绝对工作目录；路径会规范化（Windows 上忽略大小写并统一分隔符）。`path` 用于显示和校验，工作区身份不从浏览器提交的 cwd 或模型参数推断。
- **隐藏列表**：每个工作区的 `hiddenGroups` 是该工作区默认关闭的组键；缺失或为空等同于全开，写回时移除空记录。
- **读取过滤**：读取时忽略非字符串、空字符串、核心能力组键（`core`、`ops`、`subagent`、`acp`、`cordis`、`job`、`schedule`、`team`）与 `pins` 中的组键；未知组键保留，等待对应工具出现。
- **原子写入**：写入使用临时文件加原子替换；文件不存在或无法解析时全开。
- **激活不落盘**：临时激活只保存在当前会话内存中。手动编辑偏好文件后，插件会在下一步（`agent/pre-step`）重新读取并应用。
- **本机诊断文件**：同目录下的 `log.jsonl` 与 `catalog-<agentId>.json` 只写在本机、不上传；前者记录事件与工作区路径，后者是每个 Agent 的工具目录快照（超过 7 天的会被清理）。

## 配置

在 `cordis.patch.yml` 或 profile 补丁的插件配置下使用以下选项：

```yaml
id: tool-lazy-hub
name: 'dsh-tool-lazy-hub'
config:
  mode: session             # session（默认）| off
  ui:
    enabled: true           # 发送栏工具开关、HTTP 路由与前端状态接口
  pins: []                  # 始终加载的组键，例如 [web, mcp:docs]
  safetyFloor: []           # 追加进 core 的工具名；留空使用 lib/catalog.js 的 DEFAULT_FLOOR
  directory:
    enabled: true
    maxTokens: 800
    examples: 2
  dryRun: false             # true 时只计算 deny 列表，不真正 restrict
  agentIdPrefix: 'session-' # 只管理此 ID 前缀的 Agent；'' 表示全部
```

| 配置项 | 默认值 | 说明 |
| --- | --- | --- |
| `mode` | `session` | 设为 `off` 时插件直接返回：不注册元工具、不挂门控、不注册路由、不注入目录提示。 |
| `ui.enabled` | `true` | 是否启用发送栏开关、前端状态接口与 HTTP 路由；设为 `false` 时仍可通过偏好文件使用懒加载。 |
| `pins` | `[]` | 始终加载且不可关闭的能力组键（如 `["web", "mcp:docs"]`），界面显示「固定加载」。 |
| `safetyFloor` | 内建 `DEFAULT_FLOOR` | 工具名列表，列出的工具始终归入 `core` 不可隐藏；留空或空数组回退内建默认值。 |
| `directory.enabled` | `true` | 是否向系统提示注入尚未加载的能力组目录。 |
| `directory.maxTokens` | `800` | 目录提示的估算 token 预算（字符预算 = `maxTokens × 2.9`）。 |
| `directory.examples` | `2` | 每个未加载组列出的示例工具数。 |
| `dryRun` | `false` | 调试用：只计算并记录隐藏列表，不真正调用 `restrict`。 |
| `agentIdPrefix` | `"session-"` | 只接管 ID 以此前缀开头的 Agent；设为 `""` 时对所有 Agent 生效。 |

## Host HTTP API

同源路由，均返回 JSON；仅在 `ui.enabled: true` 时注册。

### `GET /dsh-tool-lazy-hub/api/state?sessionId=<agentId>`

返回 `ok`、`ready`、`preview`、`groups[]`、`hiddenGroups`、`pinnedGroups`、`visibleTools` / `totalTools`、`hiddenTools`、`activatedGroups`，以及当前 `workspace: {key, name, path}`（无法识别时为 `null`）。每个 group 包含 `key`、`label`、`toolCount`、`tools`（前 40 个）、`tokens`、`hidden`、`activeHidden`、`activated`、`pinned`、`locked`。

Agent 尚未创建或工具尚未挂载完成、但可读到全局工具目录时，会返回 `preview: true` 的预览快照；真实控制器完成挂载后 `preview` 变为 `false`。

### `POST /dsh-tool-lazy-hub/api/toggle`

请求体：

```json
{"sessionId":"<agentId>","group":"mcp:docs","enable":false}
```

- 切换该会话所属工作区的选择并持久化。
- 预览阶段也可切换：选择先写入偏好文件，待 Agent 挂载时应用；已有控制器尚未挂载完成时不会提前调用限制。
- 成功后更新同一工作区的已挂载会话，不改动其他工作区；开启某组时清除该工作区内已挂载会话中该组的临时整组激活。
- 错误状态：缺少 `group` 或 `enable` 非布尔返回 `400`；关闭任一核心能力组返回 `403`；开启既不存在也不在已保存隐藏列表中的组键返回 `404`；关闭未知组或工具清单尚未就绪返回 `409`；关闭 `pins` 中的固定组返回 `409`；无法识别工作区时写入返回 `409`；写入偏好失败返回 `500`。

## 兼容性

- **DSH 版本**：面向 DSH `0.3.0-rc.4` 适配（`engines.dsh: ^0.3.0-rc.4`）；该版本的 `ToolsService` 使用 `getAll(scope?)`。
- **分组依据**：DSH 公开 Tools API 不暴露工具归属插件，本插件按工具名规则动态生成能力组，限制见[能力组如何生成](#能力组如何生成)。
- **作用域**：使用全局工具目录加上 Agent 作用域额外注册的工具进行统计；只有全局工具会进入可关闭的隐藏列表，Agent 作用域工具不参与 `restrict`。
- **前端**：通过 `exports["./client"]` 与 `package.json` 的 `dsh.client` 清单加载，发送栏使用 `conversation.input.left` 插槽。
- **生命周期**：元工具、目录段落、事件监听与限制都按 Agent / 插件作用域注册；插件卸载或热重载时逐一释放。
- **注入的服务**：`tools`、`agents`、`sessions`、`webServer`；通过 `sessions` 读取会话头中的工作目录。

## 测试

```bash
node test/smoke.mjs
```

当前共 8 项检查（`8 checks passed`），使用中性的 fake Host 与模拟工具集覆盖：

- 默认零隐藏、目录提示为空与前端状态接口；
- 动态分组：内置友好组与 `mcp:<server>`、`ns:<prefix>`、`tool:<name>`、`core` 一起按工具目录生成；未知命名空间与单词工具的开关可正常持久化，并随目录变化；
- 晚挂载只注册一次，挂载后按偏好生效；
- 新会话无 Agent 时的预览、提前保存、持久化与挂载后应用；无法识别工作区时拒绝写入；元工具不计入目录；
- 手动关闭→持久化→`tool_search`→单工具 / 整组激活→恢复默认，`core` 返回 `403`、`pins` 返回 `409`；
- `pins` 固定组与自定义 `safetyFloor` 归入 `core`；
- 工作区隔离、同工作区继承与临时激活仅本会话有效；
- 卸载时释放元工具、目录段落、监听与限制。

## 插件信息与收录

| 项目 | 内容 |
| --- | --- |
| 包名 | `dsh-tool-lazy-hub` |
| 仓库版本 | `0.5.1`（尚未发布到 npm） |
| npm 已发布 | `0.4.0`（尚未包含 0.5.x 的友好分组兼容与未识别工具分组） |
| 仓库 | <https://github.com/swordYWQ/dsh-tool-lazy-hub> |
| npm | <https://www.npmjs.com/package/dsh-tool-lazy-hub> |
| GitHub topics | `dsh-plugin` · `deepseek-harness` · `dsh` · `lazy-loading` |
| Bundle 清单 | `dsh.bundle.patch` → `./cordis.patch.yml`（插入 `tool-lazy-hub`） |
| Client 清单 | `platform: "web"`，`inject: ["@deepseek-ai/dsh-client-ui-conversation"]`，`immediately: true` |
| 引擎要求 | `dsh ^0.3.0-rc.4` |
| 问题反馈 | <https://github.com/swordYWQ/dsh-tool-lazy-hub/issues> |

**收录声明**

本项目授权 [DSH Plugin](https://dsh-plugin.org/) 收录本仓库，并在该站展示插件信息。

**贡献**

欢迎通过 [Issues](https://github.com/swordYWQ/dsh-tool-lazy-hub/issues) 反馈问题或提交 Pull Request。提交前请运行 `node test/smoke.mjs`。

## 许可

本项目基于 [MIT License](https://github.com/swordYWQ/dsh-tool-lazy-hub/blob/main/LICENSE) 开源。Copyright © 2026 swordYWQ.
