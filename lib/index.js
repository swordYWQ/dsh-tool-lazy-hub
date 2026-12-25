// dsh-tool-lazy-hub — opt-in lazy loading for DSH tools.
//
// By default NOTHING is hidden: a fresh install shows every tool exactly as DSH
// provides it. Capability groups the user turns off (from the tool switch in
// the composer toolbar, or by editing preferences.json) are withheld with a scoped
// tools.restrict({ deny }) in each agent, and can still be found with
// tool_search and loaded for the current session with tool_activate.
//
// Never an allow list: an allow list computed before OPS mounts read/write/ops_*
// masks those tools for the whole life of the agent (that was 0.1.x's fatal bug).
// Group activation is additive for the session; persistent defaults are kept
// per workspace in ~/.dsh/tool-lazy-hub/preferences.json and only the UI/API writes them.

import {
  appendFileSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { basename, isAbsolute, join, normalize as normalizePath, resolve } from 'node:path'

import { DEFAULT_FLOOR, buildCatalog, renderDirectory, resolveToolName } from './catalog.js'

export const name = 'tool-lazy-hub'
export const inject = ['tools', 'agents', 'sessions', 'webServer']

const DEFAULTS = {
  mode: 'session', // off | session | manual
  pins: [], // group ids preloaded up front, e.g. ['ops', 'browser']
  safetyFloor: DEFAULT_FLOOR,
  directory: { enabled: true, maxTokens: 800, examples: 2 },
  autoRoute: { enabled: false, maxGroups: 2 }, // P3: wired to the first-turn router
  minAllow: 8,
  dryRun: false,
  agentIdPrefix: 'session-',
  ui: { enabled: true }, // quick tool switches in the composer send toolbar
}

const gated = new WeakSet()
// Same agents as `gated`, but iterable: tools/change has to walk them.
const watched = new Set()
// Below this many matched floor tools the catalog is treated as not-yet-mounted.
const GATE_RETRY_FLOOR = 6

// Groups the gate must never hide, whatever the configuration says.
const NEVER_DENY = new Set(['ops', 'subagent', 'acp', 'cordis', 'job', 'schedule', 'team', 'misc'])

// A gate that cannot see a shell or file tool must not touch this agent's surface.
const CORE_PROBE = ['ops_bash', 'bash', 'pwsh', 'read', 'write']

function wantsAgent(agent, cfg) {
  const prefix = cfg.agentIdPrefix
  if (!prefix) return true
  return String(agent?.id ?? '').startsWith(prefix)
}

function normalize(raw) {
  const cfg = { ...DEFAULTS, ...(raw ?? {}) }
  cfg.directory = { ...DEFAULTS.directory, ...(raw?.directory ?? {}) }
  cfg.autoRoute = { ...DEFAULTS.autoRoute, ...(raw?.autoRoute ?? {}) }
  cfg.ui = { ...DEFAULTS.ui, ...(raw?.ui ?? {}) }
  if (!Array.isArray(cfg.safetyFloor) || !cfg.safetyFloor.length) cfg.safetyFloor = DEFAULT_FLOOR
  if (!Array.isArray(cfg.pins)) cfg.pins = []
  if (typeof cfg.agentIdPrefix !== 'string') cfg.agentIdPrefix = 'session-'
  // Legacy 0.2 auto-hide keys are deliberately ignored: only a human decision
  // (UI switch / preferences.json) may hide a capability group now.
  delete cfg.denyMcp
  delete cfg.denyGroups
  return cfg
}

function warn(error) {
  try {
    console.warn('[tool-lazy-hub]', error)
  } catch {
    /* console may be unavailable in some hosts */
  }
}

const LOG_DIR = join(homedir(), '.dsh', 'tool-lazy-hub')
const LOG_FILE = join(LOG_DIR, 'log.jsonl')
const PREF_FILE = join(LOG_DIR, 'preferences.json')
const API_PREFIX = '/dsh-tool-lazy-hub/api/'

/**
 * Persistent, user-owned defaults. The only source of hiding: an empty
 * hiddenGroups list means "load everything". Core groups can never be hidden.
 */
function sanitizeHiddenGroups(cfg, rawGroups) {
  const hidden = new Set()
  for (const key of Array.isArray(rawGroups) ? rawGroups : []) {
    if (typeof key !== 'string' || !key.trim()) continue
    if (NEVER_DENY.has(key) || cfg.pins.includes(key)) continue
    hidden.add(key)
  }
  return [...hidden].sort()
}

/**
 * Workspace identity comes only from DSH's session header, never from the
 * browser's working directory or from a model-supplied argument. Normalize a
 * genuine absolute path, and compare Windows paths case-insensitively.
 */
function workspaceInfo(cwd) {
  if (typeof cwd !== 'string' || !cwd.trim() || !isAbsolute(cwd.trim())) return null
  let path
  try {
    path = normalizePath(resolve(cwd.trim()))
  } catch {
    return null
  }
  const root = /^[A-Za-z]:\\$/.test(path) || path === '/'
  if (!root && /[\\/]$/.test(path)) path = path.replace(/[\\/]+$/, '')
  const key = process.platform === 'win32' ? path.toLowerCase() : path
  return { key, path, name: basename(path) || path }
}

function workspaceOfContext(ctx, sessionId, agent = null) {
  let cwd = agent?.session?.header?.cwd
  if (!cwd && sessionId) {
    try {
      cwd = ctx.sessions?.get?.(sessionId)?.header?.cwd
    } catch {
      /* an optional session lookup is allowed to be unavailable */
    }
  }
  return workspaceInfo(cwd)
}

/**
 * Preferences are scoped by workspace. Version 1 had one global hiddenGroups
 * list; keep it in memory until the first resolvable workspace claims it, then
 * atomically write version 2 so it cannot leak to a different workspace.
 */
function loadPreferences(cfg) {
  let raw = {}
  try {
    raw = JSON.parse(readFileSync(PREF_FILE, 'utf8'))
  } catch {
    /* first run: no preferences yet */
  }
  const workspaces = {}
  if (raw && raw.version === 2 && raw.workspaces && typeof raw.workspaces === 'object' && !Array.isArray(raw.workspaces)) {
    for (const [key, entry] of Object.entries(raw.workspaces)) {
      if (!entry || typeof entry !== 'object') continue
      const info = workspaceInfo(entry.path ?? key)
      if (!info || info.key !== key) continue
      const hiddenGroups = sanitizeHiddenGroups(cfg, entry.hiddenGroups)
      if (!hiddenGroups.length) continue
      workspaces[info.key] = { path: info.path, hiddenGroups }
      if (typeof entry.updatedAt === 'string') workspaces[info.key].updatedAt = entry.updatedAt
    }
    return { version: 2, workspaces, legacyHiddenGroups: [] }
  }
  return {
    version: 2,
    workspaces,
    legacyHiddenGroups: raw && raw.version !== 2 ? sanitizeHiddenGroups(cfg, raw.hiddenGroups) : [],
  }
}

function savePreferences(prefs) {
  try {
    mkdirSync(LOG_DIR, { recursive: true })
    const temp = `${PREF_FILE}.tmp-${process.pid}`
    const workspaces = {}
    for (const key of Object.keys(prefs.workspaces ?? {}).sort()) {
      const entry = prefs.workspaces[key]
      const hiddenGroups = [...new Set(entry?.hiddenGroups ?? [])].sort()
      if (!hiddenGroups.length) continue
      workspaces[key] = { path: entry.path, hiddenGroups }
      if (typeof entry.updatedAt === 'string') workspaces[key].updatedAt = entry.updatedAt
    }
    writeFileSync(temp, `${JSON.stringify({ version: 2, workspaces }, null, 2)}\n`, 'utf8')
    renameSync(temp, PREF_FILE)
    return true
  } catch (error) {
    warn(error)
    log('prefs-save-failed', describeError(error))
    return false
  }
}

function preferencesSignature(prefs) {
  const rows = Object.keys(prefs.workspaces ?? {})
    .filter((key) => prefs.workspaces[key]?.hiddenGroups?.length)
    .sort()
    .map((key) => [key, prefs.workspaces[key].hiddenGroups])
  return JSON.stringify([rows, prefs.legacyHiddenGroups ?? []])
}

/**
 * Resolve saved choices for one workspace. `migrate` is true only when there
 * is a trustworthy session header to attribute a legacy global choice to.
 */
function workspacePreferences(rt, cfg, info, { migrate = false } = {}) {
  if (!info) return { workspace: null, hiddenGroups: [] }
  let record = rt.prefs.workspaces[info.key]
  if (!record && migrate && rt.prefs.legacyHiddenGroups?.length) {
    record = { path: info.path, hiddenGroups: [...rt.prefs.legacyHiddenGroups], updatedAt: new Date().toISOString() }
    const migrated = {
      version: 2,
      workspaces: { ...rt.prefs.workspaces, [info.key]: record },
      legacyHiddenGroups: [],
    }
    if (savePreferences(migrated)) {
      rt.prefs = migrated
      log('prefs-migrated-v2', { workspace: info.path, hiddenGroups: record.hiddenGroups })
    } else {
      // Do not claim the legacy choices in memory when they could not be
      // attributed persistently; the current workspace still inherits them,
      // and a later attachment retries the migration.
      return { workspace: info, hiddenGroups: [...rt.prefs.legacyHiddenGroups] }
    }
  }
  return { workspace: info, hiddenGroups: [...(record?.hiddenGroups ?? [])] }
}

function workspaceForSession(ctx, cfg, rt, sessionId, { migrate = false } = {}) {
  const info = rt.agents.get(sessionId)?.workspace ?? workspaceOfContext(ctx, sessionId, ctx.agents?.get?.(sessionId) ?? null)
  return workspacePreferences(rt, cfg, info, { migrate })
}
// catalog-<agentId>.json is a debugging copy per agent; nothing reads it back, so
// stale ones are just disk growth. Keep a week of them.
const DUMP_TTL_MS = 7 * 24 * 60 * 60 * 1000

/** Drop old per-agent catalog dumps (best effort). */
function pruneDumps() {
  try {
    const cutoff = Date.now() - DUMP_TTL_MS
    for (const entry of readdirSync(LOG_DIR)) {
      if (!entry.startsWith('catalog-') || !entry.endsWith('.json')) continue
      const file = join(LOG_DIR, entry)
      try {
        if (statSync(file).mtimeMs < cutoff) unlinkSync(file)
      } catch {
        /* best effort */
      }
    }
  } catch {
    /* best effort */
  }
}

/** Append one diagnostic line (best effort; never throws into the host). */
function log(event, data = {}) {
  try {
    mkdirSync(LOG_DIR, { recursive: true })
    try {
      if (statSync(LOG_FILE).size > 512 * 1024) writeFileSync(LOG_FILE, '')
    } catch {
      /* no log yet */
    }
    appendFileSync(LOG_FILE, `${JSON.stringify({ t: new Date().toISOString(), event, ...data })}\n`)
  } catch {
    /* diagnostics must never break the gate */
  }
}

/** Describe an unknown thrown value for the diagnostic log. */
function describeError(error) {
  if (error instanceof Error) return { message: error.message, stack: String(error.stack ?? '').split('\n').slice(0, 4).join(' | ') }
  return { message: String(error) }
}

/**
 * Definitions as a plain object.
 *
 * `definitions()` alone is the GLOBAL view: registrations made inside an agent
 * scope (OPS mounts most of its tools per agent) are invisible there. Pass the
 * agent as the scope to see what the agent can actually call.
 */
function definitionsOf(ctx, scope) {
  let defs
  try {
    // DSH 0.3: ToolsService exposes getAll(scope?) (the old definitions()/schemas()
    // helpers are gone). Keep the legacy names as fallbacks for older hosts/tests.
    if (typeof ctx.tools.getAll === 'function') {
      defs = scope ? ctx.tools.getAll(scope) : ctx.tools.getAll()
    } else if (typeof ctx.tools.definitions === 'function') {
      defs = scope ? ctx.tools.definitions(scope) : ctx.tools.definitions()
    } else if (typeof ctx.tools.schemas === 'function') {
      defs = scope ? ctx.tools.schemas(scope) : ctx.tools.schemas()
    }
  } catch (error) {
    log('read-tools-failed', { scoped: Boolean(scope), ...describeError(error) })
    return {}
  }
  if (!defs) return {}
  if (Array.isArray(defs)) return Object.fromEntries(defs.filter((d) => d?.name).map((d) => [d.name, d]))
  if (defs instanceof Map) return Object.fromEntries(defs)
  if (typeof defs === 'object' && typeof defs.values === 'function' && typeof defs.get === 'function') {
    return Object.fromEntries([...defs.values()].map((d) => [d.name, d]))
  }
  return defs
}

/**
 * Both views in one catalog.
 *
 * The global view is what `restrict()` can mask; the agent view additionally
 * carries registrations made inside that agent's scope (OPS mounts most of its
 * tools per agent), which are not restrictable and must not be advertised as
 * loadable. Names outside the global view are reported separately so the
 * restriction only ever names global tools.
 */
function catalogFromMaps(globalDefs, agentDefs) {
  const merged = { ...globalDefs, ...agentDefs }
  const globalNames = new Set(Object.keys(globalDefs))
  const scopedNames = Object.keys(agentDefs).filter((toolName) => !globalNames.has(toolName))
  return { catalog: buildCatalog(merged), globalNames, scopedNames, merged }
}

/**
 * Cheap change signature. Only global names and agent-scoped *extra* names
 * participate: a tool hidden by our own restrict() disappears from the agent's
 * getAll() view, and must not look like a catalog change (otherwise applying
 * the filter would retrigger the catalog refresh and loop forever).
 */
function signatureOf(globalDefs, agentDefs) {
  const globalNames = Object.keys(globalDefs).sort()
  const scopedNames = Object.keys(agentDefs).filter((name) => !globalDefs[name]).sort()
  return `${globalNames.length}:${scopedNames.length}:${globalNames.join('|')}|scoped|${scopedNames.join('|')}`
}

function buildViews(ctx, agent) {
  const globalDefs = definitionsOf(ctx)
  let agentDefs = {}
  if (agent) {
    try {
      agentDefs = definitionsOf(ctx, agent)
    } catch (error) {
      warn(error)
    }
  }
  const views = catalogFromMaps(globalDefs, agentDefs)
  return { catalog: views.catalog, globalNames: views.globalNames, scopedNames: views.scopedNames }
}

export function apply(ctx, rawConfig) {
  const cfg = normalize(rawConfig)
  if (cfg.mode === 'off') {
    log('apply-off')
    return
  }
  const rt = { agents: new Map(), prefs: loadPreferences(cfg) }
  log('apply', {
    mode: cfg.mode,
    workspacesWithChoices: Object.keys(rt.prefs.workspaces).length,
    legacyChoicesPending: rt.prefs.legacyHiddenGroups.length,
    ui: cfg.ui.enabled,
  })

  const schedule = (delay = 400) => {
    if (rt.timer) return
    rt.timer = setTimeout(() => {
      rt.timer = null
      for (const controller of rt.agents.values()) {
        try {
          controller.refresh()
        } catch (error) {
          warn(error)
          log('refresh-failed', { agentId: controller.agentId, ...describeError(error) })
        }
      }
    }, delay)
    if (typeof rt.timer?.unref === 'function') rt.timer.unref()
  }

  ctx.on('agent/created', (event) => {
    try {
      attachAgent(ctx, event?.agent, cfg, rt)
    } catch (error) {
      warn(error)
      log('gate-failed', { agentId: event?.agent?.id, ...describeError(error) })
    }
  })

  // Tools (notably OPS' read/write/ops_* family) can mount after agent/created.
  // Recompute on every change; a late tool is never masked by a stale deny list.
  ctx.on('tools/change', () => schedule())

  // Catches late mounts even when no tools/change event reached us, and wakes the
  // gate for agents that were created before the plugin (re)loaded.
  ctx.effect(() => {
    const tick = setInterval(() => {
      try {
        for (const agent of ctx.agents?.list?.() ?? []) {
          if (!rt.agents.has(agent?.id) && wantsAgent(agent, cfg)) attachAgent(ctx, agent, cfg, rt)
        }
        schedule(0)
      } catch (error) {
        warn(error)
      }
    }, 2500)
    if (typeof tick.unref === 'function') tick.unref()
    return () => clearInterval(tick)
  }, 'tool-lazy-hub:watcher')

  if (cfg.ui.enabled) {
    try {
      ctx.effect(
        () =>
          ctx.webServer.register({
            kind: 'exact',
            path: `${API_PREFIX}state`,
            handler: (req, res) => handleApi(ctx, cfg, rt, req, res),
          }),
        'tool-lazy-hub:api-state',
      )
      ctx.effect(
        () =>
          ctx.webServer.register({
            kind: 'exact',
            path: `${API_PREFIX}toggle`,
            handler: (req, res) => handleApi(ctx, cfg, rt, req, res),
          }),
        'tool-lazy-hub:api-toggle',
      )
      log('api-ok', { prefix: API_PREFIX })
    } catch (error) {
      warn(error)
      log('api-failed', describeError(error))
    }
  }

  // Attach to agents that already exist when the plugin is (re)loaded mid-session.
  for (const agent of ctx.agents?.list?.() ?? []) attachAgent(ctx, agent, cfg, rt)

  // Everything registered into an agent scope (meta tools, the directory
  // section and event listeners) is owned by that agent's context, not by this
  // plugin's context. Release it explicitly when the plugin is unloaded or
  // hot-reloaded; otherwise the next plugin instance hits duplicate names and
  // the old closures keep running against a disposed context.
  ctx.effect(() => () => {
    if (rt.timer) clearTimeout(rt.timer)
    rt.timer = null
    const attached = [...rt.agents.values()]
    for (const controller of attached) {
      try {
        controller.dispose()
      } catch (error) {
        warn(error)
      }
    }
    rt.agents.clear()
    log('dispose', { agents: attached.length })
  }, 'tool-lazy-hub:lifecycle')
}

/**
 * Create (once) the per-agent controller. The controller is usable even while the
 * catalog is still empty: catalog refreshes later fill it in and register the
 * search/activate tools as soon as something is visible.
 */
function attachAgent(ctx, agent, cfg, rt) {
  if (!agent || typeof agent !== 'object') return null
  const existing = rt.agents.get(agent.id)
  if (existing) return existing
  if (!wantsAgent(agent, cfg)) {
    log('skip-agent', { agentId: agent.id })
    return null
  }
  const controller = gateAgent(ctx, agent, cfg, rt)
  if (controller) rt.agents.set(agent.id, controller)
  return controller
}

function gateAgent(ctx, agent, cfg, rt) {
  const sctx = agent.ctx
  const agentId = agent.id ?? '?'
  if (!sctx || typeof sctx.tools?.restrict !== 'function' || typeof sctx.tools?.register !== 'function') {
    log('gate-unsupported', { agentId })
    return null
  }
  log('gate-begin', {
    agentId,
    hasCtx: Boolean(sctx),
    hasRegister: typeof sctx.tools?.register,
    hasRestrict: typeof sctx.tools?.restrict,
    hasSystemPrompt: Boolean(sctx?.systemPrompt),
  })

  const state = {
    catalog: buildCatalog({}),
    globalNames: new Set(),
    scopedNames: [],
    floor: [],
    pendingRetry: true,
    registered: false,
    directoryRegistered: false,
    loadGroups: new Set(cfg.pins),
    unload: new Set(),
    activatedGroups: new Set(),
    extraTools: new Set(),
    restrict: null,
    loadedCount: 0,
    denyCount: 0,
    disposed: false,
    releasers: [],
  }
  const workspace = workspaceOfContext(ctx, agentId, agent)
  // Version 1 preferences belong to the first real workspace this runtime
  // opens. Never attribute them to a guessed directory or broadcast them.
  workspacePreferences(rt, cfg, workspace, { migrate: true })

  const controller = {
    agent,
    agentId,
    workspace,
    state,
    refresh: () => refreshGate(),
    applyFilter: () => applyFilter(),
    dispose: () => {
      if (state.disposed) return
      state.disposed = true
      lift('dispose')
      for (const release of state.releasers.splice(0).reverse()) {
        try {
          release()
        } catch (error) {
          warn(error)
        }
      }
      rt.agents.delete(agentId)
    },
  }

  /** Replace the live restriction (repeated restrict() calls intersect, so lift first). */
  const lift = (via) => {
    if (!state.restrict) return
    try {
      state.restrict()
    } catch (error) {
      log('lift-failed', { agentId, ...describeError(error) })
    }
    state.restrict = null
    log('restrict-lifted', { agentId, via })
  }
  const restrictWith = (filter, via) => {
    lift('replace')
    state.restrict = sctx.tools.restrict(filter) ?? null
    log('restrict-ok', {
      agentId,
      via,
      allow: filter.allow?.length ?? null,
      deny: filter.deny?.length ?? null,
    })
  }

  let lastSignature = ''
  let dumped = false

  const refreshGate = () => {
    const globalDefs = definitionsOf(ctx)
    const agentDefs = definitionsOf(ctx, agent)
    // Our own lazy-loading entry points are scoped tools registered below; they
    // must never be listed, grouped or counted as loadable capabilities.
    delete globalDefs.tool_search
    delete globalDefs.tool_activate
    delete agentDefs.tool_search
    delete agentDefs.tool_activate
    const signature = signatureOf(globalDefs, agentDefs)
    if (signature === lastSignature) return
    lastSignature = signature
    const fresh = catalogFromMaps(globalDefs, agentDefs)
    if (!fresh.catalog.totalTools && !state.catalog.totalTools) {
      // Tools have not mounted yet — keep the controller alive; the watcher retries.
      log('catalog-waiting', { agentId, global: fresh.globalNames.size, scoped: fresh.scopedNames.length })
      return
    }
    if (!fresh.catalog.totalTools && state.catalog.totalTools) return
    state.catalog = fresh.catalog
    state.globalNames = fresh.globalNames
    state.scopedNames = fresh.scopedNames
    state.floor = cfg.safetyFloor.map((tool) => resolveToolName(fresh.catalog, tool)).filter(Boolean)
    state.pendingRetry = state.floor.length < GATE_RETRY_FLOOR
    log('catalog', {
      agentId,
      totalTools: fresh.catalog.totalTools,
      groups: fresh.catalog.groups.length,
      global: fresh.globalNames.size,
      scoped: fresh.scopedNames.length,
      visibleInAgent: Object.keys(agentDefs).length + 2,
      hiddenGroups: workspacePreferences(rt, cfg, workspace).hiddenGroups,
      matchedFloor: state.floor.length,
    })
    if (!dumped) {
      dumped = true
      try {
        mkdirSync(LOG_DIR, { recursive: true })
        writeFileSync(
          join(LOG_DIR, `catalog-${agentId}.json`),
          JSON.stringify(
            {
              global: [...fresh.globalNames].sort(),
              scoped: fresh.scopedNames.slice().sort(),
              all: Object.keys(fresh.catalog.tools).sort(),
            },
            null,
            1,
          ),
        )
        pruneDumps()
      } catch (error) {
        warn(error)
      }
    }

    registerLazyTools()
    applyFilter()
  }

  const registerLazyTools = () => {
    if (!state.registered && state.catalog.totalTools) {
      state.registered = true
      for (const definition of [makeSearchTool(state), makeActivateTool(state, cfg, applyFilter)]) {
        try {
          const release = sctx.tools.register(definition)
          if (typeof release === 'function') state.releasers.push(release)
          log('register-ok', { agentId, name: definition.name })
        } catch (error) {
          // A plugin hot-reload of an older build can leave its agent-scoped
          // registrations behind. Take the still-registered entry over by
          // pointing its mutable fields at the new implementation, so the
          // stable tool names keep working until the next full app restart.
          const existing = (() => {
            try {
              return sctx.tools.get?.(definition.name, agent)
            } catch {
              return undefined
            }
          })()
          let adopted = false
          if (existing && existing !== definition && Object.isExtensible(existing)) {
            try {
              for (const key of Object.keys(definition)) existing[key] = definition[key]
              adopted = existing.execute === definition.execute
            } catch {
              adopted = false
            }
          }
          if (adopted) {
            log('register-adopted', { agentId, name: definition.name })
          } else {
            warn(error)
            log('register-failed', { agentId, name: definition.name, ...describeError(error) })
          }
        }
      }
    }
    if (!state.directoryRegistered && state.catalog.totalTools && cfg.directory.enabled) {
      state.directoryRegistered = true
      const prompt = sctx.systemPrompt ?? (typeof sctx.get === 'function' ? sctx.get('systemPrompt') : undefined)
      try {
        const release = prompt?.section({
          name: 'tool-lazy-hub:directory',
          order: 120,
          // Empty while nothing is hidden: the model sees an ordinary tool surface.
          text: () => renderDirectory(state, cfg.directory, { hiddenGroups: workspacePreferences(rt, cfg, workspace).hiddenGroups }),
        })
        if (typeof release === 'function') state.releasers.push(release)
        log('section-ok', { agentId })
      } catch (error) {
        warn(error)
        log('section-failed', { agentId, ...describeError(error) })
      }
    }
  }

  /**
   * Deny-list gate. Only groups present in the user's hiddenGroups preference are
   * withheld; everything else — including tools registered later — is visible.
   * A group explicitly activated with tool_activate is shown for this session only
   * and is removed from `unload` without touching the saved preference.
   */
  const applyFilter = () => {
    const active = state.catalog
    if (!active.totalTools) return
    const hiddenGroups = workspacePreferences(rt, cfg, workspace).hiddenGroups
    state.loadGroups.clear()
    state.unload.clear()
    for (const group of active.groups) {
      const hidden = hiddenGroups.includes(group.key) && !cfg.pins.includes(group.key)
      const loaded = !hidden || state.activatedGroups.has(group.key)
      if (loaded) {
        state.loadGroups.add(group.key)
        if (hidden) continue
      } else {
        state.unload.add(group.key)
      }
    }
    for (const toolName of state.scopedNames) {
      const key = active.tools[toolName]?.key
      if (key) state.loadGroups.add(key)
    }
    const core = CORE_PROBE.map((tool) => resolveToolName(active, tool)).filter(Boolean)
    if (!core.length) {
      state.loadedCount = state.globalNames.size + state.scopedNames.length
      state.denyCount = 0
      log('skip-no-core', { agentId, total: active.totalTools, visible: state.loadedCount })
      return
    }
    const deny = []
    for (const group of active.groups) {
      if (!state.unload.has(group.key)) continue
      for (const toolName of group.tools) {
        if (!state.globalNames.has(toolName) || state.extraTools.has(toolName)) continue
        deny.push(toolName)
      }
    }
    state.loadedCount = state.globalNames.size - deny.length + state.scopedNames.length
    state.denyCount = deny.length
    log('deny', {
      agentId,
      unloadGroups: [...state.unload],
      names: deny.length,
      visible: state.loadedCount,
    })
    try {
      if (!deny.length) {
        lift('all-visible')
      } else if (!cfg.dryRun) {
        restrictWith({ deny: deny.sort() }, 'deny')
      }
    } catch (error) {
      warn(error)
      log('restrict-failed', { agentId, via: 'deny', ...describeError(error) })
    }
  }

  const releasePreStep = sctx.on?.('agent/pre-step', async (payload, next) => {
    if (payload?.agent && payload.agent !== agent) return next()
    try {
      refreshGate()
      // The preferences file may also be edited by hand between turns. Keep
      // other workspaces' entries intact while refreshing this controller.
      const fresh = loadPreferences(cfg)
      if (preferencesSignature(fresh) !== preferencesSignature(rt.prefs)) {
        rt.prefs = fresh
        workspacePreferences(rt, cfg, workspace, { migrate: true })
        applyFilter()
      }
    } catch (error) {
      warn(error)
      log('retry-failed', { agentId, ...describeError(error) })
    }
    return next()
  })
  if (typeof releasePreStep === 'function') state.releasers.push(releasePreStep)

  const releaseDisposed = sctx.on?.('agent/disposed', () => {
    try {
      controller.dispose()
    } catch (error) {
      warn(error)
    }
  })
  if (typeof releaseDisposed === 'function') state.releasers.push(releaseDisposed)

  try {
    refreshGate()
  } catch (error) {
    warn(error)
    log('gate-failed', { agentId, ...describeError(error) })
  }
  return controller
}

/* ------------------------------ host HTTP API ------------------------------ */

async function readJsonBody(req) {
  let raw = ''
  for await (const chunk of req) {
    raw += Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk)
    if (raw.length > 1_000_000) throw new Error('request body too large')
  }
  if (!raw.trim()) return {}
  return JSON.parse(raw)
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  })
  res.end(body)
}

function snapshotOf(rt, cfg, controller, previewCatalog = null, scope = null) {
  const workspace = scope ? scope.workspace : (controller?.workspace ?? null)
  const prefs = workspace ? [...(rt.prefs.workspaces[workspace.key]?.hiddenGroups ?? [])] : []
  const state = controller?.state
  const applied = Boolean(state?.registered && (state.catalog?.totalTools ?? 0) > 0)
  // The first turn may not have created this session's agent yet. When there is
  // no applied controller (no agent, or it is still mounting), expose the
  // global catalog as a preview so the toolbar can already save choices;
  // attachAgent() applies them as soon as the session exists and is mounted.
  const catalog = applied ? state.catalog : (previewCatalog ?? state?.catalog)
  const totalTools = catalog?.totalTools ?? 0
  const ready = applied || Boolean(catalog && totalTools > 0)
  const groups = ready
    ? catalog.groups.map((group) => ({
        key: group.key,
        label: group.label,
        toolCount: group.tools.length,
        tools: group.tools.slice(0, 40),
        tokens: Math.ceil(group.chars / 2.9),
        hidden: prefs.includes(group.key),
        activeHidden: applied
          ? state.unload.has(group.key)
          : prefs.includes(group.key) && !cfg.pins.includes(group.key) && !NEVER_DENY.has(group.key),
        activated: applied ? state.activatedGroups.has(group.key) : false,
        pinned: cfg.pins.includes(group.key),
        locked: NEVER_DENY.has(group.key),
      }))
    : []
  const hiddenGroups = ready ? prefs.filter((key) => groups.some((group) => group.key === key)) : prefs
  const hiddenTools = groups.filter((group) => group.hidden).reduce((sum, group) => sum + group.toolCount, 0)
  return {
    ok: true,
    ready,
    preview: Boolean(ready && !applied),
    sessionId: controller?.agentId ?? null,
    workspace: workspace ? { key: workspace.key, name: workspace.name, path: workspace.path } : null,
    groups,
    coreGroups: [...NEVER_DENY],
    pinnedGroups: cfg.pins,
    hiddenGroups,
    hiddenCount: hiddenGroups.length,
    hiddenTools,
    totalTools,
    visibleTools: applied ? state.loadedCount : Math.max(0, totalTools - hiddenTools),
    activatedGroups: ready ? groups.filter((group) => group.hidden && group.activated).map((group) => group.key) : [],
  }
}

function controllerFor(ctx, cfg, rt, sessionId, create = true) {
  if (!sessionId) return null
  let controller = rt.agents.get(sessionId) ?? null
  if (!controller && create) {
    const agent = ctx.agents?.get?.(sessionId)
    if (agent) controller = attachAgent(ctx, agent, cfg, rt)
  }
  return controller
}

/**
 * Global tools are available even when a just-opened session has no agent yet.
 * They are enough to choose groups before the first message; session-scoped
 * registrations are deliberately left to the real controller once it attaches.
 */
function previewCatalogFor(ctx, cfg, sessionId) {
  if (!sessionId) return null
  if (cfg.agentIdPrefix && !String(sessionId).startsWith(cfg.agentIdPrefix)) return null
  const agent = ctx.agents?.get?.(sessionId) ?? null
  if (agent && !wantsAgent(agent, cfg)) return null
  try {
    const globalDefs = { ...definitionsOf(ctx) }
    delete globalDefs.tool_search
    delete globalDefs.tool_activate
    return catalogFromMaps(globalDefs, {}).catalog
  } catch (error) {
    warn(error)
    return null
  }
}

function appliedState(controller) {
  const state = controller?.state
  return state?.registered && (state.catalog?.totalTools ?? 0) > 0 ? state : null
}

async function handleApi(ctx, cfg, rt, req, res) {
  let url
  let action
  try {
    url = new URL(req.url || '/', 'http://localhost')
    action = url.pathname.slice(API_PREFIX.length).replace(/\/+$/, '')
    let sessionId = url.searchParams.get('sessionId') || ''
    let body = {}
    if (req.method === 'POST') {
      body = await readJsonBody(req)
      if (typeof body.sessionId === 'string' && body.sessionId) sessionId = body.sessionId
    }
    if (action === 'state') {
      if (req.method !== 'GET' && req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
      const controller = controllerFor(ctx, cfg, rt, sessionId)
      const scope = workspaceForSession(ctx, cfg, rt, sessionId, { migrate: true })
      const preview = appliedState(controller) ? null : previewCatalogFor(ctx, cfg, sessionId)
      return sendJson(res, 200, snapshotOf(rt, cfg, controller, preview, scope))
    }
    if (action === 'toggle') {
      if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'method not allowed' })
      const group = typeof body.group === 'string' ? body.group : ''
      const enable = body.enable
      if (!group || typeof enable !== 'boolean') return sendJson(res, 400, { ok: false, error: '需要 group 和布尔值 enable' })
      const controller = controllerFor(ctx, cfg, rt, sessionId)
      const scope = workspaceForSession(ctx, cfg, rt, sessionId, { migrate: true })
      const live = appliedState(controller)
      const preview = live ? null : previewCatalogFor(ctx, cfg, sessionId)
      const known = live ? live.catalog.byKey?.[group] : (preview ?? controller?.state?.catalog)?.byKey?.[group]
      if (enable) {
        // Turning a group back on for this workspace. A future group kept in
        // preferences can be restored even while its plugin is not installed.
        if (!known && !scope.hiddenGroups.includes(group)) return sendJson(res, 404, { ok: false, error: '未知的能力组' })
      } else {
        if (!known) return sendJson(res, 409, { ok: false, error: '该会话的工具清单尚未就绪' })
        if (NEVER_DENY.has(group)) return sendJson(res, 403, { ok: false, error: '核心工具组不能关闭' })
        if (cfg.pins.includes(group)) return sendJson(res, 409, { ok: false, error: '该组在配置里固定加载，不能在这里关闭' })
      }
      const workspace = scope.workspace
      if (!workspace) return sendJson(res, 409, { ok: false, error: '尚未识别当前会话的工作区，无法保存设置' })
      const previous = [...scope.hiddenGroups]
      const next = new Set(previous)
      if (enable) {
        next.delete(group)
      } else {
        next.add(group)
      }
      const hiddenGroups = [...next].sort()
      const workspaces = { ...rt.prefs.workspaces }
      if (hiddenGroups.length) {
        workspaces[workspace.key] = { path: workspace.path, hiddenGroups, updatedAt: new Date().toISOString() }
      } else {
        delete workspaces[workspace.key]
      }
      const nextPrefs = { version: 2, workspaces, legacyHiddenGroups: rt.prefs.legacyHiddenGroups }
      if (!savePreferences(nextPrefs)) {
        return sendJson(res, 500, { ok: false, error: '无法写入偏好设置' })
      }
      rt.prefs = nextPrefs
      // All live sessions in this workspace share its saved choices, including
      // sibling sessions that are already mounted. Other workspaces stay put.
      const affected = [...rt.agents.values()].filter((item) => item.workspace?.key === workspace.key)
      if (enable) for (const item of affected) item.state?.activatedGroups.delete(group)
      log('prefs-toggle', { group, enable, hiddenGroups, sessionId, workspace: workspace.path })
      try {
        for (const item of affected) if (appliedState(item)) item.applyFilter()
      } catch (error) {
        warn(error)
        log('toggle-apply-failed', { sessionId, workspace: workspace.path, ...describeError(error) })
      }
      return sendJson(res, 200, { ...snapshotOf(rt, cfg, controller, preview, scope), toggled: group, enabled: enable })
    }
    return sendJson(res, 404, { ok: false, error: 'unknown action' })
  } catch (error) {
    warn(error)
    log('api-failed', { action: action ?? '?', ...describeError(error) })
    try {
      return sendJson(res, 500, { ok: false, error: String(error?.message ?? error) })
    } catch {
      /* response already closed */
    }
  }
}

function textOutput(text) {
  return { schema: { type: 'object' }, render: () => [{ type: 'text', text }] }
}

const QUERY_SPLIT = /[\s,，、;；。.!！?？/|·+>]+/

/**
 * Split a model-written query into tokens: the whole phrase plus every word in it.
 *
 * Matching the whole phrase only was the P0 miss ("taptap 状态 环境" found nothing while
 * "taptap" found everything), because no tool schema contains a phrase with spaces in it.
 */
function queryTokens(query) {
  const raw = String(query ?? '').toLowerCase().trim()
  if (!raw) return []
  const tokens = new Set([raw])
  for (const part of raw.split(QUERY_SPLIT)) {
    const token = part.trim()
    if (token.length > 1) tokens.add(token)
  }
  return [...tokens].sort((a, b) => b.length - a.length)
}

/** Two-character CJK shingles, so a run-on "浏览器截图" still reaches 截图. */
function shingles(text) {
  const out = []
  for (let index = 0; index < text.length - 1; index += 1) out.push(text.slice(index, index + 2))
  return out
}

function scoreTokens(haystack, tokens) {
  let score = 0
  for (const token of tokens) if (haystack.includes(token)) score += token.length
  return score
}

function searchHits(state, query, limit) {
  const tokens = queryTokens(query)
  const loaded = state.loadGroups
  const scanned = Object.values(state.catalog.tools).map((tool) => {
    const group = state.catalog.byKey[tool.key]
    return {
      tool,
      haystack: `${tool.name} ${tool.desc} ${tool.key} ${group?.label ?? ''}`.toLowerCase(),
      loaded: loaded.has(tool.key) || state.extraTools.has(tool.name),
    }
  })
  const collect = (scoreOf) => {
    const hits = []
    for (const row of scanned) {
      const score = scoreOf(row.haystack)
      if (!score) continue
      hits.push({ name: row.tool.name, key: row.tool.key, desc: row.tool.desc, score, loaded: row.loaded })
    }
    return hits
  }

  let hits = tokens.length ? collect((haystack) => scoreTokens(haystack, tokens)) : []
  // Only a run-on, all-CJK query gets the shingle pass. Feeding an ASCII mix through it
  // matched nonsense ("pdf 读取" hit addFavorite through the shingle "df"), so the
  // fallback is fenced to the case it was written for.
  const raw = String(query ?? '').trim()
  if (!hits.length && raw.length > 2 && /^[\u4e00-\u9fa5]+$/.test(raw)) {
    const parts = shingles(raw.toLowerCase())
    hits = collect((haystack) => parts.filter((part) => haystack.includes(part)).length)
  }
  hits.sort(
    (a, b) => b.score - a.score || Number(a.loaded) - Number(b.loaded) || a.name.localeCompare(b.name),
  )
  return hits.slice(0, limit)
}

/** Empty query: the capability-group overview the tool description promises. */
function groupOverview(state, limit) {
  const groups = state.catalog.groups.slice(0, limit)
  const lines = groups.map(
    (group) =>
      `- ${group.key}（${group.tools.length} 个${state.unload.has(group.key) ? '｜未加载' : ''}）· ${group.label}` +
      `${group.tools.length ? ` · ${group.tools.slice(0, 2).join('/')}` : ''}`,
  )
  return {
    ok: true,
    groups: groups.length,
    text: `${lines.join('\n')}\n加载整组：tool_activate({"activate":["组名"]})；查具体工具：tool_search({"query":"关键词"})。`,
  }
}

function makeSearchTool(state) {
  return {
    name: 'tool_search',
    description:
      'Search tools that are not visible in this session. Matches tool name, description and capability group. ' +
      'Use it when you need a capability you cannot see, e.g. "pdf", "浏览器截图", "定时任务". ' +
      'Then call tool_activate with the group id or exact tool names to load them.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Keyword, Chinese or English. Empty returns the largest groups.' },
        limit: { type: 'number', description: 'Max matches (default 8, max 20).' },
      },
      required: ['query'],
      additionalProperties: false,
    },
    output: {
      schema: { type: 'object' },
      render: (_args, value) => [{ type: 'text', text: String(value?.text ?? 'tool_search: no result') }],
    },
    async execute(args) {
      const limit = Math.max(1, Math.min(20, Number(args?.limit) || 8))
      const query = String(args?.query ?? '').trim()
      if (!query) return groupOverview(state, limit)
      const hits = searchHits(state, query, limit)
      if (!hits.length) {
        return {
          ok: false,
          hits: 0,
          text: `没有匹配「${query}」的工具。可调用 tool_search({"query":""}) 查看全部能力组。`,
        }
      }
      const lines = hits.map(
        (hit) => `- ${hit.name}［${hit.loaded ? '已加载' : hit.key}］${hit.desc}`,
      )
      const unloadedGroups = [...new Set(hits.filter((h) => !h.loaded).map((h) => h.key))]
      const hint = unloadedGroups.length
        ? `\n可用 tool_activate({"activate":${JSON.stringify(unloadedGroups)}}) 加载整组。`
        : ''
      return { ok: true, hits: hits.length, text: lines.join('\n') + hint }
    },
  }
}

function resolveSpecs(state, specs) {
  const groups = new Set()
  const tools = new Set()
  const unknown = []
  for (const raw of specs ?? []) {
    const spec = String(raw ?? '').trim()
    if (!spec) continue
    if (state.catalog.byKey[spec]) groups.add(spec)
    else if (state.catalog.tools[spec]) tools.add(spec)
    else unknown.push(spec)
  }
  return { groups, tools, unknown }
}

function makeActivateTool(state, cfg, applyFilter) {
  return {
    name: 'tool_activate',
    description:
      'Load capability groups or individual tools into this session so they become callable from the next turn. ' +
      'Accepts group ids from tool_search (e.g. "ops", "browser", "mcp:github") or exact tool names. ' +
      'Loading is additive within the session; use it only when the task really needs that capability.',
    parameters: {
      type: 'object',
      properties: {
        activate: {
          type: 'array',
          items: { type: 'string' },
          description: 'Group ids and/or exact tool names to enable.',
        },
      },
      required: ['activate'],
      additionalProperties: false,
    },
    output: {
      schema: { type: 'object' },
      render: (_args, value) => [{ type: 'text', text: String(value?.text ?? 'tool_activate: no result') }],
    },
    async execute(args) {
      const { groups, tools, unknown } = resolveSpecs(state, args?.activate)
      const addedGroups = []
      const addedTools = []
      for (const key of groups) {
        if (!state.unload.has(key)) continue
        // Session-only activation: visible now, but the saved default stays off.
        state.activatedGroups.add(key)
        state.unload.delete(key)
        addedGroups.push(key)
      }
      for (const tool of tools) {
        if (state.extraTools.has(tool)) continue
        state.extraTools.add(tool)
        addedTools.push(tool)
      }
      if (!addedGroups.length && !addedTools.length) {
        const note = unknown.length ? `（无法识别：${unknown.join(', ')}）` : ''
        return { ok: false, text: `没有新增可加载的能力${note}` }
      }
      applyFilter()
      const parts = []
      if (addedGroups.length) parts.push(`能力组已加载：${addedGroups.join(', ')}`)
      if (addedTools.length) parts.push(`工具已加载：${addedTools.join(', ')}`)
      if (unknown.length) parts.push(`无法识别（先用 tool_search 查）：${unknown.join(', ')}`)
      return {
        ok: true,
        groups: addedGroups,
        tools: addedTools,
        text: `${parts.join('；')}。下一轮开始可直接调用（dryRun=${cfg.dryRun}）。`,
      }
    },
  }
}
