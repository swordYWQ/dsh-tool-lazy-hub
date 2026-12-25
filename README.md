# dsh-tool-lazy-hub

DSH 的**手动按需加载**插件：默认不隐藏任何工具，只把用户手动关闭的能力组从会话工具面中收起；被关闭的工具仍然可以被模型检索并按需激活。

当前版本：`0.4.0`（已在 DSH `0.3.0-rc.4` 上适配）。

## 安装

从 npm 安装（推荐）：

```bash
dsh plugin --profile web add dsh-tool-lazy-hub
```

也可以直接从 GitHub 仓库安装：

```bash
dsh plugin --profile web add github:swordYWQ/dsh-tool-lazy-hub
```

> 刚发布的 npm 版本可能受 pnpm 的发布时效等待影响（通常约 24 小时）；想立刻试用可指定具体版本号，例如 `dsh-tool-lazy-hub@0.4.0`。

## 行为

- **默认全开**：某个工作区还没有保存选择，或它的 `hiddenGroups` 为空时，所有插件、MCP 与内置工具都保持原样，不注册 `restrict`，也不注入目录提示。
- **只有手动关闭才隐藏，并按工作区记忆**：输入框下方发送栏里的「工具开关」浮窗中关闭某个能力组，或手动编辑偏好文件写入 `hiddenGroups`。每次切换立即作用于当前工作区的已挂载会话，并保存为该工作区的本机默认值；同工作区的新会话与其它受管会话会沿用，其他工作区不受影响。比如游戏工作区可以关闭自媒体或设计工具组，自媒体工作区可以关闭游戏工具组。
- **新会话首次发消息前也能选择**：刚打开新会话、当前会话的 Agent 尚未创建或工具尚未挂载完成时，插件先从全局工具目录生成预览，并从 DSH 的会话元数据识别当前工作区，让发送栏里的开关可以立即保存该工作区的选择。等 Agent 创建并挂载工具后，同一份选择自动生效；真正的会话级工具清单挂载完成后，浮窗会切回实际统计，不会在未挂载完成时提前施加限制。无法可靠识别工作区时只显示预览并禁止写入，不猜测目录，也不把选择归到别的工作区。
- **核心组不可关闭**：`ops`、`subagent`、`acp`、`cordis`、`job`、`schedule`、`team`、`misc` 始终开启。`pins` 里配置的组在浮窗里显示为「固定加载」，也不能关闭。
- **懒加载仍然可用**：只要目录里有工具，插件就会注册 `tool_search` 与 `tool_activate`。被手动关闭的组对模型不可直接调用，但可以：
  1. `tool_search({"query":"关键词"})` 搜到工具；
  2. `tool_activate({"activate":["组名或工具名"]})` 激活。整组激活对本会话生效，不修改默认设置；单个工具激活只放行该工具。
- **目录提示按需出现**：系统提示只列出尚未加载的组；全部可见时该段为空，不增加模型上下文开销。
- **自动发现晚挂载的工具**：插件加载时如果工具还没挂好，会保持等待并在 `agent/created`、`tools/change`、`agent/pre-step` 以及 2.5 秒轮询里重试。后续新增的工具属于已开启组时立即可见；属于被手动关闭组时才加入 deny。

> 旧版的 `denyMcp`、`denyGroups` 自动隐藏策略已移除；即使旧配置里还留有这两个键也会被忽略。若想保留原先的隐藏效果，请在浮窗里手动关闭对应组。

## 发送栏里的「工具开关」

- 按钮注册在 `conversation.input.left`，紧接在输入框工具行的权限与协作模式选项之后；它位于输入卡片内的发送栏，而不是卡片下方。新会话首屏（hero）与已有会话（composer）都使用同一个工具栏插槽，因此不需要先发一条消息。
- 点击后在浮窗里按能力组列出工具：`MCP 服务器 scys-mcp`、`游戏工作台`、`内置浏览器` 等；每组显示工具数量、估算 tokens 与「本工作区加载 / 本工作区关闭 / 仅本会话已激活 / 固定加载 / 核心」徽章。标题下方显示「保存范围：工作区「目录名」」，悬停可看完整路径。
- 开关即切换当前工作区的默认加载：开启会恢复该组的默认加载，并清除该工作区已挂载会话里该组的临时激活；关闭会立即隐藏该组，并写入偏好文件。同一工作区的其他已挂载会话也会立即更新；其他工作区保持不变。
- 新会话的 Agent 还不存在时，浮窗显示「已先保存到当前工作区，开始对话时生效」的预览提示。预览只统计全局工具，不包含尚未创建的 Agent 作用域工具，也不包含插件自己的 `tool_search` / `tool_activate`；选择仍会立即记在当前工作区名下，首次发消息后按实际挂载的目录应用。若尚未识别工作区，则显示「尚未识别工作区，当前仅为预览」，开关暂不可用。
- 可展开查看该组前 40 个工具名。点「刷新」可重新读取，点浮窗外或按 `Esc` 关闭。页面每 3.5 秒同步一次状态。
- 外壳样式只使用 DSH 主题变量（`--dsw-alias-*`、`--dsw-specific-menu` 等），浮窗通过 portal 挂到 `document.body`。

## 偏好文件

`~/.dsh/tool-lazy-hub/preferences.json`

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

- `workspaces` 按工作区保存独立默认值。键来自 DSH 会话元数据里的绝对工作目录：路径规范化（Windows 上忽略大小写，并统一分隔符）；`path` 是用于显示和校验的规范化路径，`name` 只是目录名。工作区身份不从浏览器提交的 cwd 或模型参数推断。
- 每个工作区的 `hiddenGroups` 是只影响该工作区的默认关闭能力组键；缺失或为空等同于该工作区全开，写回时会移除空记录。
- 读取时会过滤非字符串、空字符串、核心组和 `pins`；未知组可以保留，等对应插件出现后再生效。
- 写入使用临时文件加原子替换；文件不存在时全开。旧版 `version: 1` 的全局 `hiddenGroups` 会在第一次可靠识别到真实工作区时迁移到该工作区名下并写为 v2；之后其他工作区不会继承这份旧全局选择。迁移写入失败时不会在内存里假装已归属，当前工作区仍沿用旧选择并稍后重试。
- 激活只保存在当前会话内存中，不会写回此文件。

## 能力组如何划分

分组规则在 `lib/catalog.js`：按工具名前缀匹配内置浏览器、OPS、游戏工作台、媒体生成、网络搜索、记忆服务等；MCP 工具 `mcp__<server>__<tool>` 按服务器归为 `mcp:<server>`。未匹配的工具归入 `misc`（核心组，始终开启）。因此浮窗按插件/服务器维度开关，而不是拆散单个 MCP 服务器内部的工具。

## 配置

`cordis.patch.yml` / profile 补丁里的配置示例：

```yaml
id: tool-lazy-hub
name: 'dsh-tool-lazy-hub'
config:
  mode: session          # session | off
  ui:
    enabled: true        # 输入框发送栏里的工具开关
  pins: []               # 始终加载的组，例如 [ops, browser]
  safetyFloor: []        # 缺省使用 catalog 的 DEFAULT_FLOOR
  directory:
    enabled: true
    maxTokens: 800
    examples: 2
  dryRun: false          # true 时只计算 deny，不真正 restrict
```

- `mode: off` 时插件不挂门控、不注册路由。
- `ui.enabled: false` 只关闭 HTTP 路由与前端状态接口，不隐藏其它功能。
- 插件 `inject: ['tools', 'agents', 'sessions', 'webServer']`；通过 `sessions` 读取会话头中的工作目录。前端通过包 `exports["./client"]` 与 `dsh.client` 清单由 Host 加载。

## Host HTTP API

同源路由，均返回 JSON：

- `GET /dsh-tool-lazy-hub/api/state?sessionId=<agentId>`：返回 `ready`、`groups[]`、`hiddenGroups`、`visibleTools/totalTools`、`activatedGroups`，以及当前 `workspace: {key,name,path}`（无法识别时为 `null`）。Agent 尚未创建或尚未挂载完成但全局目录可读时，还会返回 `ready: true, preview: true`；待真实控制器就绪后 `preview` 变为 `false`。
- `POST /dsh-tool-lazy-hub/api/toggle`，请求体 `{"sessionId":"<agentId>","group":"game-studio","enable":false}`：切换该会话所属工作区的选择并持久化。预览阶段也可切换，选择先写入偏好文件，待 Agent 挂载时应用；已有控制器尚未挂载完成时不会提前调用限制。成功后会更新相同工作区的已挂载会话，但不会改动其他工作区；开启某组时也只会清除该工作区内受影响的临时激活。核心组返回 403，固定组返回 409，未就绪且没有任何可读目录时关闭未知组返回 409，无法识别工作区时写入返回 409，缺参数返回 400。

## 与 DSH 版本的兼容点

DSH `0.3.0-rc.4` 的 `ToolsService` 使用 `getAll(scope?)`（旧的 `definitions()/schemas()` 不存在）。本插件用全局 `getAll()` 获取全局目录，并在控制器就绪后把按代理作用域额外注册的工具（不计入可 deny 的全局清单）单独统计，避免 `restrict` 之后视图收缩被误判为目录变化。前端使用发送栏的 `conversation.input.left` 插槽；工具、目录段落与事件监听都是按代理作用域注册的，插件卸载或热重载时会逐一释放。

## 测试

```bash
node test/smoke.mjs
```

用忠实的 fake Host 覆盖：默认零隐藏与空目录提示、晚挂载只注册一次（含挂载前预览）、新会话无 Agent 时的预览/关开/持久化/挂载后实际生效、无法识别工作区时只预览且拒绝写入、非受管会话不提供预览、预览不计入元工具、手动关闭的持久化/检索/单工具与整组激活/恢复、不同工作区选择隔离与同工作区已挂载/新会话继承、临时激活不跨会话也不跨工作区、v1 偏好迁移且不泄露到其他工作区、旧 deny 键被忽略、核心与固定组过滤、插件卸载时释放元工具/目录段落/监听/限制。

发送栏与工作区界面用打包的 React 和实际客户端脚本在无头 Chrome 中做过界面回归（不属于 `test/smoke.mjs`）：验证首屏 hero 的按钮注册在 `conversation.input.left`、位于发送栏内且紧邻模式选项，不在 `conversation.composer.dock`；无历史消息时可打开浮窗并切换；浮窗显示保存范围的工作区名称，切换会话会分别显示各自工作区的开关与徽章，切回原工作区保留其选择；无法识别工作区时显示预览警示并禁用开关、不提交写入；390 px 窄屏下按钮仍留在换行后的发送栏内，浮窗不越界，可按 `Esc` 关闭并把焦点还给按钮。测试使用的是模拟发送栏和模拟 API，不替代实际桌面窗口验收。

## 收录声明

本项目授权 [DSH Plugin](https://dsh-plugin.org/) 收录本仓库，并在该站展示插件信息。
