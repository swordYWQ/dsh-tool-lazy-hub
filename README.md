<p align="center">
  <img src="https://raw.githubusercontent.com/swordYWQ/dsh-tool-lazy-hub/main/assets/banner.png" alt="dsh-tool-lazy-hub：让工具上下文按需到达。DSH 按工作区管理的工具懒加载：默认全开，只有手动关闭的能力组才从模型工具面收起，被收起的工具仍可 tool_search 检索、tool_activate 按需激活。首次实测整段上下文从约 100K tokens 压到 40 多 K；工具定义每轮请求都会重发，省下的是每一轮重复发生的消耗。" width="100%">
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/dsh-tool-lazy-hub"><img src="https://img.shields.io/npm/v/dsh-tool-lazy-hub?style=flat-square&color=2563EB&label=npm" alt="npm version"></a>
  <a href="https://github.com/swordYWQ/dsh-tool-lazy-hub/blob/main/LICENSE"><img src="https://img.shields.io/github/license/swordYWQ/dsh-tool-lazy-hub?style=flat-square&color=0EA5E9" alt="MIT License"></a>
  <img src="https://img.shields.io/badge/DSH-%5E0.3.0--rc.4-4F46E5?style=flat-square" alt="DSH ^0.3.0-rc.4">
  <a href="https://github.com/topics/dsh-plugin"><img src="https://img.shields.io/badge/topic-dsh--plugin-16A34A?style=flat-square&logo=github&logoColor=white" alt="GitHub topic: dsh-plugin"></a>
  <a href="https://github.com/swordYWQ/dsh-tool-lazy-hub/stargazers"><img src="https://img.shields.io/github/stars/swordYWQ/dsh-tool-lazy-hub?style=flat-square&color=EAB308&label=stars" alt="GitHub stars"></a>
</p>

**dsh-tool-lazy-hub** 是 **DeepSeek Harness（DSH）** 的**手动按需加载**插件：每个工作区都有独立的工具组开关。默认不隐藏任何工具；你在发送栏的「工具开关」里手动关闭哪些能力组，插件就把这些组从模型的常驻工具面中收起。被收起的工具不会消失，仍可通过 `tool_search` 检索、通过 `tool_activate` 按需激活。

> 当前版本 **0.4.0**，已在 DSH **0.3.0-rc.4** 上适配。

## 目录

- [为什么需要它](#为什么需要它)
- [效果对比](#效果对比)
- [安装](#安装)
- [快速开始](#快速开始)
- [界面](#界面)
- [行为规则](#行为规则)
- [偏好存储](#偏好存储)
- [能力组划分](#能力组划分)
- [配置](#配置)
- [Host HTTP API](#host-http-api)
- [兼容性](#兼容性)
- [测试](#测试)
- [插件信息与收录](#插件信息与收录)
- [许可](#许可)

## 为什么需要它

DSH 会把当前会话可用工具的**名称、描述与参数 schema** 一并送入模型上下文。内置工具、已装插件与各个 MCP 服务器叠加后，工具定义很容易达到数十万字符；但同一时间你通常只在一个工作区里做事——写代码时用不到游戏工作台、媒体生成或另一个项目的 MCP 服务器，而这些工具定义每轮请求都会重复发送、继续占用上下文。

dsh-tool-lazy-hub 把「要不要加载某个能力组」交给你按工作区决定：

- **安全优先**：默认全开；核心组永远不可关闭；晚挂载的工具不会被遗漏。
- **按工作区记忆**：同一工作区的新会话沿用你的选择，其它工作区不受影响。
- **收起不等于卸载**：关闭的组仍可检索、可激活；重新打开开关即可恢复默认加载。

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

> 数据说明：「约 100K → 40 多 K」是首次测试中观察到的整段请求上下文规模（含系统提示、工具定义、对话历史等），为约数，不是精确计费值；不同工作区、已装插件、MCP 服务器与对话长度都会影响结果。插件的 `lib/catalog.js` 另有工具 schema 字符估算（`Math.round(chars / 2.9)`），只用于浮窗里比较各组大小，不等同于完整上下文。

## 安装

需要 DSH `^0.3.0-rc.4`，发送栏开关要求 Web 界面。

**从 npm 安装（推荐）**

```bash
dsh plugin --profile web add dsh-tool-lazy-hub
```

**从 GitHub 安装**

```bash
dsh plugin --profile web add github:swordYWQ/dsh-tool-lazy-hub
```

**指定版本**

```bash
dsh plugin --profile web add dsh-tool-lazy-hub@0.4.0
```

> 示例中的 `web` 请替换为本机正在使用的 profile 名称（桌面端通常为 `desktop`）。刚发布的 npm 版本可能受 pnpm 的发布时效等待影响（通常约 24 小时）；想立刻试用可指定具体版本号，或改用 GitHub 安装。

## 快速开始

1. 安装后打开 DSH 会话。输入框下方发送栏工具栏里的「**工具开关**」就是入口；新会话首屏（尚无历史消息）也可使用。
2. 点击打开浮窗。每个能力组会显示工具数量、估算 tokens 与状态徽章；关闭与你当前工作区无关的组（例如游戏工作区关闭设计或媒体工具组，自媒体工作区关闭游戏工具组）。切换立即生效，并保存为当前工作区的本机默认值。
3. 同一工作区的新会话与其它已挂载会话会自动沿用；其他工作区不受影响。
4. 被关闭组的工具需要使用时，让模型调用两个元工具即可：

   ```json
   {"name":"tool_search","arguments":{"query":"关键词"}}
   {"name":"tool_activate","arguments":{"activate":["组名或工具名"]}}
   ```

   整组激活仅对当前会话生效；单工具激活只放行该工具。
5. 在浮窗里重新打开该组：恢复该工作区的默认加载，并清除该工作区已挂载会话中该组的临时激活。

## 界面

<p align="center">
  <img src="https://raw.githubusercontent.com/swordYWQ/dsh-tool-lazy-hub/main/assets/plugin-switch.png" alt="界面示意：发送栏中的工具开关浮窗列出 MCP 服务器 taptap-maker、其他、taptap、游戏工作台、媒体生成、Mnemon 记忆、MCP 连接器管理、定时任务等能力组的工具数、tokens 与状态徽章；核心组为始终开启，其它组可切换。下方图例解释五种徽章。" width="100%">
</p>

<p align="center"><sub>发送栏里的「工具开关」。<strong>图为界面示意，不是真实截图</strong>：按钮、徽章与提示文案依据 v0.4.0 客户端实现绘制，数据来自真实工具目录，仅用于展示界面布局；浮窗节选 8 / 19 个能力组。</sub></p>

### 交互细节

- **入口位置**：按钮注册在 `conversation.input.left` 插槽（`order: 10`），位于输入卡片内的发送栏工具栏。新会话首屏（hero）与已有会话（composer）共用该插槽，因此不需要先发一条消息。
- **浮窗内容**：按能力组列出工具，例如 `MCP 服务器 scys-mcp`、`游戏工作台`、`内置浏览器`。每组显示工具数量、估算 tokens，以及下列徽章之一：
  - `本工作区加载`：按当前工作区默认加载；
  - `本工作区关闭`：默认不注入工具 schema，但仍可检索、激活；
  - `仅本会话已激活`：当前会话临时激活，不改工作区默认；
  - `固定加载`：由 `pins` 配置声明，不能在浮窗中关闭；
  - `核心 · 始终开启`：核心组，不能在浮窗中关闭。
- **保存范围**：标题下方显示「保存范围：工作区「目录名」」，悬停可看完整路径。
- **开关语义**：开启会恢复该组的默认加载，并清除该工作区已挂载会话里该组的临时激活；关闭会立即隐藏该组，并把选择写入偏好文件。同一工作区的其他已挂载会话也会立即更新，其他工作区保持不变。
- **新会话预览**：Agent 还不存在或工具尚未挂载完成时，浮窗显示「已先保存到当前工作区，开始对话时生效」。预览只统计全局工具，不包含尚未创建的 Agent 作用域工具，也不包含插件自己的 `tool_search` / `tool_activate`；选择仍会立即记在当前工作区名下，首次发消息后按实际挂载的目录应用。若尚未识别工作区，则显示「尚未识别工作区，当前仅为预览」，开关暂不可用。
- **细节操作**：可展开查看该组前 40 个工具名（更多时显示「另有 N 个」）；点「刷新」重新读取；点浮窗外或按 `Esc` 关闭（`Esc` 会把焦点还给按钮）。浮窗打开期间每 3.5 秒同步一次状态。
- **样式**：以 DSH 主题变量为主（`--dsw-alias-*`、`--dsw-specific-menu` 等，并带回退色值），浮窗通过 portal 挂到 `document.body`。

## 行为规则

### 默认全开，按工作区手动关闭

- 某个工作区还没有保存选择，或它的 `hiddenGroups` 为空时，所有插件、MCP 与内置工具保持原样：不注册 `restrict`，也不注入目录提示。
- 只有两种方式会关闭能力组：在「工具开关」浮窗中手动关闭，或手动编辑偏好文件写入 `hiddenGroups`。
- 每次切换立即作用于当前工作区的已挂载会话，并保存为该工作区的本机默认值；同工作区的新会话与其他已挂载会话沿用，其他工作区不受影响。

### 新会话首次发消息前也能选择

- 刚打开新会话、当前会话的 Agent 尚未创建或工具尚未挂载完成时，插件先从全局工具目录生成预览，并从 DSH 的会话元数据识别当前工作区，让发送栏里的开关可以立即保存该工作区的选择。
- 等 Agent 创建并挂载工具后，同一份选择自动生效；真正的会话级工具清单挂载完成后，浮窗会切回实际统计，不会在未挂载完成时提前施加限制。
- 无法可靠识别工作区时只显示预览并禁止写入：不猜测目录，也不把选择归到别的工作区。

### 核心组与固定组

- `ops`、`subagent`、`acp`、`cordis`、`job`、`schedule`、`team`、`misc` 这 8 个核心组始终开启，不可关闭。
- 在 `pins` 中配置的组在浮窗里显示为「固定加载」，同样不能关闭。

### 懒加载：检索与激活

只要目录里有工具，插件就会注册两个元工具（它们自身不计入能力组与 tokens 估算）：

1. `tool_search({"query":"关键词"})`：在全部能力组（包括被手动关闭的组）中检索匹配的工具。
2. `tool_activate({"activate":["组名或工具名"]})`：激活指定能力组或单个工具；整组激活从下一轮开始生效，仅保存在当前会话内存中，不修改工作区默认设置。单个工具激活只放行该工具，不展开整个组。

### 目录提示与晚挂载发现

- **目录提示按需出现**：系统提示只列出尚未加载的组，并提示模型用 `tool_search` 检索、用 `tool_activate` 加载；全部可见时该段为空，不增加模型上下文开销。默认预算由 `directory.maxTokens` 控制。
- **自动发现晚挂载的工具**：插件加载时如果工具还没挂好，会保持等待，并在 `agent/created`、`tools/change`、`agent/pre-step` 以及每 2.5 秒的轮询里重试。后续新增的工具属于已开启组时立即可见；属于被手动关闭组时才加入 deny 列表。

### 已移除的旧策略

旧版的 `denyMcp`、`denyGroups` 自动隐藏策略已移除；即使旧配置里还留有这两个键也会被忽略。若想保留原先的隐藏效果，请在浮窗里手动关闭对应组。

## 偏好存储

保存位置：`~/.dsh/tool-lazy-hub/preferences.json`

```json
{
  "version": 2,
  "workspaces": {
    "c:\\users\\me\\projects\\game": {
      "path": "C:\\Users\\me\\projects\\game",
      "hiddenGroups": ["game-studio"],
      "updatedAt": "2026-12-21T03:00:00.000Z"
    },
    "c:\\users\\me\\projects\\media": {
      "path": "C:\\Users\\me\\projects\\media",
      "hiddenGroups": ["mcp:some-server"],
      "updatedAt": "2026-12-21T03:05:00.000Z"
    }
  }
}
```

- **按工作区隔离**：`workspaces` 按工作区保存独立默认值。键来自 DSH 会话元数据里的绝对工作目录；路径会规范化（Windows 上忽略大小写并统一分隔符）。`path` 用于显示和校验，`name` 只是目录名。工作区身份不从浏览器提交的 cwd 或模型参数推断。
- **默认关闭列表**：每个工作区的 `hiddenGroups` 是只影响该工作区的默认关闭能力组键；缺失或为空等同于该工作区全开，写回时会移除空记录。
- **读取过滤**：读取时会过滤非字符串、空字符串、核心组和 `pins`；未知组可以保留，等对应插件出现后再生效。
- **原子写入**：写入使用临时文件加原子替换；文件不存在时全开。
- **旧版迁移**：`version: 1` 的全局 `hiddenGroups` 会在第一次可靠识别到真实工作区时迁移到该工作区名下并写为 v2；之后其他工作区不会继承这份旧全局选择。迁移写入失败时不会在内存里假装已归属，当前工作区仍沿用旧选择并稍后重试。
- **激活不落盘**：临时激活只保存在当前会话内存中，不会写回此文件。手动编辑偏好文件后，插件会在下一步（`agent/pre-step`）重新读取并应用。

## 能力组划分

分组规则在 [`lib/catalog.js`](lib/catalog.js)：按工具名前缀归入内置浏览器、OPS、游戏工作台、媒体生成、网络搜索、记忆服务等；MCP 工具 `mcp__<server>__<tool>` 按服务器归为 `mcp:<server>`。未匹配的工具归入 `misc`（核心组，始终开启）。因此浮窗按插件 / 服务器维度开关，而不是拆散单个 MCP 服务器内部的工具。

| 分组键 | 界面名称 |
| --- | --- |
| `acp` | 上下文管理（压缩 / 状态）· **核心** |
| `browser` | 内置浏览器（点击 / 截图 / 表单 / 网络） |
| `cordis` | Cordis 插件调试 · **核心** |
| `design` | 设计工作台 |
| `desktop` | Windows 桌面控制 |
| `game-studio` | 游戏工作台 |
| `im` | 群聊归档 |
| `job` | 后台作业 · **核心** |
| `mcp-connector` | MCP 连接器管理 |
| `media` | 图片生成与识别 |
| `mnemon` | Mnemon 记忆 |
| `misc` | 其他 · **核心** |
| `ops` | 文件与命令高级工具（PDF / DOCX / 表格 / 批量读）· **核心** |
| `remote` | 远端主机与远端会话 |
| `schedule` | 定时任务 · **核心** |
| `ssh` | SSH 主机 |
| `subagent` | 子代理 · **核心** |
| `team` | 团队任务板 · **核心** |
| `web` | 联网搜索与抓取 |
| `mcp:<server>` | MCP 服务器 `<server>`（每个 MCP 服务器单独一组） |

> 没有工具的组不会出现在浮窗中；分组结果以当前安装的工具与 `lib/catalog.js` 的匹配规则为准。

## 配置

在 `cordis.patch.yml` 或 profile 补丁的插件配置下使用以下选项：

```yaml
id: tool-lazy-hub
name: 'dsh-tool-lazy-hub'
config:
  mode: session            # session（默认）| off
  ui:
    enabled: true          # 发送栏工具开关、HTTP 路由与前端状态接口
  pins: []                 # 始终加载的组，例如 [ops, browser]
  safetyFloor: []          # 留空使用 lib/catalog.js 的 DEFAULT_FLOOR
  directory:
    enabled: true
    maxTokens: 800
    examples: 2
  dryRun: false            # true 时只计算 deny 列表，不真正 restrict
  agentIdPrefix: 'session-'  # 只管理此前缀的会话；设为 '' 表示所有 Agent
```

| 配置项 | 默认值 | 说明 |
| --- | --- | --- |
| `mode` | `session` | 设为 `off` 时插件直接返回：不注册懒加载工具、不挂门控、不注册路由、不注入目录提示。 |
| `ui.enabled` | `true` | 是否启用发送栏开关及 HTTP 路由；设为 `false` 时仍可通过偏好文件使用懒加载。 |
| `pins` | `[]` | 始终加载的能力组键列表（如 `["ops", "browser"]`）；界面显示「固定加载」，不可关闭。 |
| `safetyFloor` | `DEFAULT_FLOOR` | 探测工具面是否已就绪的安全底线工具名列表：能匹配到的工具少于 6 个时继续等待挂载；留空回退默认值，一般无需修改。 |
| `directory.enabled` | `true` | 是否向系统提示注入「未加载能力组」目录提示。 |
| `directory.maxTokens` | `800` | 目录提示的估算 token 预算（字符预算 = `maxTokens × 2.9`）。 |
| `directory.examples` | `2` | 每个未加载组列出的示例工具数。 |
| `dryRun` | `false` | 调试用：只计算并记录 deny 列表，不真正调用 `restrict`。 |
| `agentIdPrefix` | `"session-"` | 只接管 ID 以此前缀开头的会话 Agent；设为空字符串 `""` 时对所有 Agent 生效。 |

## Host HTTP API

同源路由，均返回 JSON；仅在 `ui.enabled: true` 时注册。

### `GET /dsh-tool-lazy-hub/api/state?sessionId=<agentId>`

返回 `ready`、`groups[]`、`hiddenGroups`、`visibleTools` / `totalTools`、`activatedGroups`，以及当前 `workspace: {key, name, path}`（无法识别时为 `null`）。

当还没有完成挂载的应用控制器（Agent 尚未创建或工具尚未挂载完成）、且能读到可用工具目录时，返回 `ready: true, preview: true`；待真实控制器完成挂载后 `preview` 变为 `false`。

### `POST /dsh-tool-lazy-hub/api/toggle`

请求体：

```json
{"sessionId":"<agentId>","group":"game-studio","enable":false}
```

- 切换该会话所属工作区的选择并持久化。
- 预览阶段也可切换：选择先写入偏好文件，待 Agent 挂载时应用；已有控制器尚未挂载完成时不会提前调用限制。
- 成功后更新同一工作区的已挂载会话，不改动其他工作区；开启某组时只清除该工作区内受影响的临时激活。
- 错误状态：缺参数返回 `400`；关闭核心组返回 `403`；开启不在已保存隐藏列表中的未知组返回 `404`；关闭固定组返回 `409`；目录尚未就绪或没有任何可读清单时关闭未知组返回 `409`；无法识别工作区时写入返回 `409`；写入偏好失败时返回 `500`。

## 兼容性

- **DSH 版本**：面向 DSH `0.3.0-rc.4` 适配（`engines.dsh: ^0.3.0-rc.4`）。该版本的 `ToolsService` 使用 `getAll(scope?)`，旧的 `definitions()/schemas()` 不存在。
- **目录统计**：使用全局 `getAll()` 作为全局工具目录；Agent 控制器就绪后，按代理作用域额外注册的工具会单独统计，不计入可关闭的全局清单，避免把 `restrict` 后可见工具的减少误判成目录变化。
- **前端**：使用发送栏的 `conversation.input.left` 插槽，通过 `exports["./client"]` 与 `dsh.client` 清单由 Host 加载。
- **生命周期**：工具、目录段落、事件监听都按代理作用域注册；插件卸载或热重载时会逐一释放。
- **注入的服务**：`tools`、`agents`、`sessions`、`webServer`；通过 `sessions` 读取会话头中的工作目录。

## 测试

```bash
node test/smoke.mjs
```

### 冒烟测试覆盖

`node test/smoke.mjs` 当前共 8 项检查（`8 checks passed`），使用忠实的 fake Host，覆盖以下行为：

- **默认与晚挂载**：默认零隐藏与空目录提示；晚挂载只注册一次（含挂载前预览）。
- **新会话流转**：新会话无 Agent 时的预览、关闭 / 开启、持久化与挂载后实际生效；无法识别工作区时只预览且拒绝写入；非受管会话不提供预览；预览不计入元工具。
- **懒加载**：手动关闭后的持久化、检索、单工具激活与整组激活、恢复默认；临时激活不跨会话也不跨工作区。
- **工作区与迁移**：不同工作区选择隔离，同工作区已挂载会话 / 新会话继承；v1 偏好迁移且不泄露到其他工作区；旧 `denyMcp` / `denyGroups` 键被忽略。
- **边界与释放**：核心组与固定组过滤；插件卸载时释放元工具、目录段落、监听与限制。

### 界面回归说明

开发期间，发送栏与工作区界面曾使用打包的 React 和实际客户端脚本在无头 Chrome 中做过回归（不在仓库的 `test/smoke.mjs` 里）：

- 首屏 hero 的按钮注册在 `conversation.input.left`，位于发送栏内；无历史消息时可打开浮窗并切换。
- 浮窗显示保存范围的工作区名称；切换会话后重新打开浮窗，会按新会话的工作区显示开关与徽章，切回原工作区仍保留其选择。
- 无法识别工作区时显示预览警示并禁用开关、不提交写入。
- 390 px 窄屏下按钮仍留在换行后的发送栏内，浮窗不越界；可按 `Esc` 关闭并把焦点还给按钮。

> 界面回归使用的是模拟发送栏和模拟 API，不替代实际桌面窗口验收。

## 插件信息与收录

| 项目 | 内容 |
| --- | --- |
| 包名 | `dsh-tool-lazy-hub`（npm 已发布 `0.4.0`） |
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
