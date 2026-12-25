// dsh-tool-lazy-hub / catalog.js
// Pure helpers: grouping, token estimation, directory rendering, allow-set math.
// No cordis imports here so it can be unit-tested offline against a schema dump.

const MCP_PREFIX = /^mcp__([A-Za-z0-9_.-]+?)__/

/**
 * Friendly presets for common tool families. They are the primary display
 * grouping when a known family is present; tools not matched by any rule fall
 * through to the generic namespace/tool grouping below. No plugin needs to be
 * installed (or listed here) for its tools to be grouped.
 */
const RULES = [
  [/^(dsh_browser_|bcdp_)/, 'browser'],
  [/^(ops_|apply_patch$)/, 'ops'],
  [/^game_studio_/, 'game-studio'],
  [/^mnemon_/, 'mnemon'],
  [/^remote_/, 'remote'],
  [/^ssh_/, 'ssh'],
  [/^(acp_|acp_cache$|compress$|decompress$|search_context$)/, 'acp'],
  [/^schedule_/, 'schedule'],
  [/^team_task_|^team_/, 'team'],
  [/^(subagent|list_subagent_models$)/, 'subagent'],
  [/^mcp_connector_/, 'mcp-connector'],
  [/^cordis_/, 'cordis'],
  [/^job_/, 'job'],
  [/^windows_/, 'desktop'],
  [
    /^(canvas_state|view_canvas|check_design|compare_design|preview_page|look_design|find_photos|find_inspiration|pick_style|extract_design_system|handoff_design|guizang_)/,
    'design',
  ],
  [/^(generate_image|generate_images|edit_image|read_image|image_to_|modlens_|decompose_image_layers$)/, 'media'],
  [/^(read_page|web_fetch|web_search|x_search|advance_fetch|advanced_search|search_fetch_tool_manual|multi_search|platform_search|video_search)$/, 'web'],
  [/^dsh_im_/, 'im'],
]

const LABELS = {
  ops: '文件与命令高级工具（PDF/DOCX/表格/批量读）',
  browser: '内置浏览器（点击/截图/表单/网络）',
  'game-studio': '游戏工作台',
  mnemon: 'Mnemon 记忆',
  remote: '远端主机与远端会话',
  ssh: 'SSH 主机',
  acp: '上下文管理（压缩/状态）',
  schedule: '定时任务',
  team: '团队任务板',
  subagent: '子代理',
  'mcp-connector': 'MCP 连接器管理',
  cordis: 'Cordis 插件调试',
  job: '后台作业',
  desktop: 'Windows 桌面控制',
  design: '设计工作台',
  media: '图片生成与识别',
  web: '联网搜索与抓取',
  im: '群聊归档',
  core: '其他',
}

/** Baseline tool names that must never be hidden: without them the agent cannot
 * read files, run commands, talk to the user or spawn help. */
export const DEFAULT_FLOOR = [
  // files + one shell (ops_bash covers Windows too; pwsh would be 1.2k duplicate)
  'read', 'write', 'edit', 'glob', 'grep', 'ops_bash',
  // conversational essentials
  'ask_user_question', 'todo_write', 'present', 'create_goal', 'get_goal', 'update_goal',
  // agents
  'subagent', 'subagent_fork', 'send_message', 'list_agents', 'wait_agent', 'interrupt_agent',
  // skills + context status
  'skill', 'acp_status',
]

/**
 * Group ids are derived only from installed tool names, so they change with
 * whatever MCP servers and tool namespaces are installed in this workspace.
 *
 * - MCP tools (`mcp__<server>__<tool>`) -> `mcp:<server>`
 * - Known families (RULES above)          -> friendly preset group
 * - Floor / built-in utility tools         -> `core` (never hideable)
 * - Other tools containing `_`             -> `ns:<first token>`
 * - Other single-name tools                -> `tool:<name>` (one group each)
 */
const CORE_TOOLS = new Set([
  ...DEFAULT_FLOOR,
  // Replacements some installations use for the floor tools above.
  'ops_read_files', 'ops_write_file', 'ops_edit_file', 'ops_bash', 'ops_glob', 'ops_grep',
  'bash', 'pwsh',
  // Built-in DSH utilities that do not share a name prefix with one family.
  // Keeping them in `core` preserves the original "其他" bucket behaviour
  // instead of splitting every official tool into a one-tool group.
  'workflow', 'plugin_manager', 'dsh_feedback', 'cua_run_code', 'load_workspace_dependencies',
  'list_mcp_resources', 'list_mcp_resource_templates', 'read_mcp_resource',
  'timeline_pull', 'timeline_read', 'timeline_reply', 'timeline_tasks', 'timeline_tree',
  // Registered by this plugin; kept here as a defensive guard for direct callers.
  'tool_search', 'tool_activate',
])

export function groupOf(name, coreNames = CORE_TOOLS) {
  const mcp = MCP_PREFIX.exec(name)
  if (mcp) return `mcp:${mcp[1]}`
  for (const [re, key] of RULES) if (re.test(name)) return key
  if (coreNames.has(name)) return 'core'
  const underscore = name.indexOf('_')
  if (underscore > 0) return `ns:${name.slice(0, underscore)}`
  return `tool:${name}`
}

export function groupLabel(key) {
  if (key.startsWith('mcp:')) return `MCP 服务器 ${key.slice(4)}`
  if (key.startsWith('ns:')) return `命名空间 ${key.slice(3)}`
  if (key.startsWith('tool:')) return `独立工具 ${key.slice(5)}`
  return LABELS[key] ?? key
}

/** Rough schema-to-token calibration: characters / 2.9. */
export function estimateTokens(chars) {
  return Math.round(chars / 2.9)
}

function serializedChars(name, def) {
  const parameters = def?.parameters ?? def?.input ?? {}
  try {
    return JSON.stringify({ name, description: def?.description ?? '', parameters }).length
  } catch {
    return name.length + 64
  }
}

function describe(def, limit = 110) {
  const raw = String(def?.description ?? '').replace(/\s+/g, ' ').trim()
  return raw.length > limit ? `${raw.slice(0, limit - 1)}…` : raw
}

/**
 * defMap: { [toolName]: ToolDefinition }
 * extraCore: additional floor tool names from config that must stay in `core`.
 */
export function buildCatalog(defMap, extraCore = []) {
  const coreNames = new Set([...CORE_TOOLS, ...(Array.isArray(extraCore) ? extraCore : [])])
  const cat = { tools: {}, byKey: {}, groups: [], totalTools: 0, totalChars: 0 }
  for (const [name, def] of Object.entries(defMap ?? {})) {
    const key = groupOf(name, coreNames)
    const chars = serializedChars(name, def)
    cat.tools[name] = { name, key, desc: describe(def), chars }
    cat.totalTools += 1
    cat.totalChars += chars
    if (!cat.byKey[key]) cat.byKey[key] = { key, label: groupLabel(key), tools: [], chars: 0 }
    cat.byKey[key].tools.push(name)
    cat.byKey[key].chars += chars
  }
  cat.groups = Object.values(cat.byKey).sort((a, b) => b.chars - a.chars)
  for (const g of cat.groups) g.tools.sort()
  return cat
}

/**
 * Resolve one desired tool name against the live catalog.
 * OPS-style installs rename official tools (`ops_bash` for `bash`, `ops_read_files` for `read`),
 * so a floor entry also matches its prefixed / unprefixed twin.
 */
/** Official tool name → the OPS-installation replacement for it. */
const OPS_ALIASES = {
  read: 'ops_read_files',
  write: 'ops_write_file',
  edit: 'ops_edit_file',
  bash: 'ops_bash',
  glob: 'ops_glob',
  grep: 'ops_grep',
  pwsh: 'ops_bash',
}

export function resolveToolName(cat, name) {
  if (cat.tools[name]) return name
  const plain = name.startsWith('ops_') ? name.slice(4) : name
  const candidates = [OPS_ALIASES[plain], plain, `ops_${plain}`, `mcp__${plain}`].filter(Boolean)
  for (const candidate of candidates) if (cat.tools[candidate]) return candidate
  return undefined
}

/** Names to keep visible. Floor always wins; groups and extra tools are additive. */
export function computeAllow(cat, { floor = [], groups = [], extraTools = [] } = {}) {
  const allow = new Set()
  for (const name of floor) {
    const hit = resolveToolName(cat, name)
    if (hit) allow.add(hit)
  }
  for (const key of groups) for (const name of cat.byKey[key]?.tools ?? []) allow.add(name)
  for (const name of extraTools) {
    const hit = resolveToolName(cat, name)
    if (hit) allow.add(hit)
  }
  return [...allow].sort()
}
export function allowChars(cat, names) {
  let chars = 0
  for (const name of names) chars += cat.tools[name]?.chars ?? 0
  return chars
}

/** Per-agent prompt section. Kept small on purpose: budget is enforced by chars. */
export function renderDirectory(state, opts = {}) {
  const catalog = state.catalog
  const loadedGroups = new Set(state.loadGroups ?? [])
  const extraTools = new Set(state.extraTools ?? [])
  const examples = opts.examples ?? 2
  const maxChars = Math.round((opts.maxTokens ?? 800) * 2.9)

  const visible = new Set((state.floor ?? []).filter((n) => catalog.tools[n]))
  for (const key of loadedGroups) for (const name of catalog.byKey[key]?.tools ?? []) visible.add(name)
  for (const name of extraTools) if (catalog.tools[name]) visible.add(name)
  const loadedCount = state.loadedCount ?? visible.size

  const pending = catalog.groups.filter((g) => !loadedGroups.has(g.key))
  // Opt-in mode: nothing hidden means no directory at all. The model sees the
  // ordinary tool surface and is not told that capabilities are unloaded.
  if (!pending.length || catalog.totalTools === 0) return ''

  const head =
    `## 工具按需加载\n` +
    `本会话当前可见 ${loadedCount}/${catalog.totalTools} 个工具。以下能力组未加载：需要时先 ` +
    `tool_search({"query":"关键词"}) 检索，再用 tool_activate({"activate":["组名或工具名"]}) 加载（下一轮生效）。`

  const lines = []
  let budget = maxChars - head.length
  for (const g of pending) {
    const sample = g.tools.slice(0, examples).join('/')
    const line = `- ${g.key}（${g.tools.length} 个）· ${g.label}${sample ? ` · ${sample}` : ''}`
    if (line.length + 1 > budget) continue
    lines.push(line)
    budget -= line.length + 1
  }
  return lines.length ? `${head}\n${lines.join('\n')}` : head
}
