// Manual-hide lazy loading: regression suite against a faithful fake Host.
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, existsSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, normalize, resolve, sep } from 'node:path'

const home = mkdtempSync(join(tmpdir(), 'lazy-hub-'))
process.env.HOME = home
process.env.USERPROFILE = home
const { apply } = await import('../lib/index.js')
const { groupOf } = await import('../lib/catalog.js')
const PREF = join(home, '.dsh', 'tool-lazy-hub', 'preferences.json')

const def = (name, description = '') => ({ name, description, parameters: { type: 'object', properties: {} } })

function makeHost(initialTools) {
  let baseTools = [...initialTools]
  const top = new Map()
  const restrictions = []
  const routes = new Map()
  const cleanups = []
  const agents = []
  const sessions = new Map()
  const registrationsByAgent = new Map()
  const restrictionsByAgent = new Map()
  const sectionsByAgent = new Map()
  const handlersByAgent = new Map()
  let lastAgentId = null
  let registrationCalls = []

  const ctx = {
    on(event, handler) {
      if (!top.has(event)) top.set(event, [])
      top.get(event).push(handler)
      return () => {
        const list = top.get(event)
        const index = list?.indexOf(handler) ?? -1
        if (index >= 0) list.splice(index, 1)
      }
    },
    effect(fn, label) {
      const disposer = fn()
      if (typeof disposer === 'function') cleanups.push(disposer)
      return disposer ?? (() => {})
    },
    webServer: {
      register(route) {
        routes.set(route.path, route)
        return () => routes.delete(route.path)
      },
    },
    agents: {
      list: () => agents.slice(),
      get: (id) => agents.find((a) => a.id === id),
    },
    sessions: {
      get: (id) => sessions.get(id),
      list: () => [...sessions.values()],
    },
    tools: {
      getAll(scope) {
        if (!scope) return [...baseTools]
        const denied = new Set((restrictionsByAgent.get(scope.id) ?? []).flatMap((r) => r.filter.deny ?? []))
        return [
          ...baseTools.filter((d) => !denied.has(d.name)),
          ...(registrationsByAgent.get(scope.id)?.values() ?? []),
        ]
      },
    },
  }

  function addSession(id, cwd) {
    const header = cwd === undefined ? {} : { cwd }
    const session = { id, header }
    sessions.set(id, session)
    return session
  }

  function addAgent(id, cwd) {
    if (!sessions.has(id)) addSession(id, cwd)
    else if (cwd !== undefined) sessions.get(id).header.cwd = cwd
    const eventHandlers = new Map()
    const sections = []
    const ownRegistrations = new Map()
    const ownRestrictions = []
    const agent = { id, session: sessions.get(id) }
    registrationsByAgent.set(id, ownRegistrations)
    restrictionsByAgent.set(id, ownRestrictions)
    lastAgentId = id
    sectionsByAgent.set(id, sections)
    handlersByAgent.set(id, eventHandlers)
    const sctx = {
      on(event, handler) {
        if (!eventHandlers.has(event)) eventHandlers.set(event, [])
        eventHandlers.get(event).push(handler)
        return () => {
          const list = eventHandlers.get(event)
          const index = list?.indexOf(handler) ?? -1
          if (index >= 0) list.splice(index, 1)
        }
      },
      systemPrompt: {
        section(entry) {
          sections.push(entry)
          return () => {
            const index = sections.indexOf(entry)
            if (index >= 0) sections.splice(index, 1)
          }
        },
      },
      tools: {
        register(definition) {
          if (ownRegistrations.has(definition.name)) {
            throw new Error(`tool "${definition.name}" is already registered in this scope`)
          }
          registrationCalls.push(definition.name)
          ownRegistrations.set(definition.name, definition)
          return () => {
            if (ownRegistrations.get(definition.name) === definition) ownRegistrations.delete(definition.name)
          }
        },
        restrict(filter) {
          const record = {
            agentId: id,
            filter: { deny: [...(filter.deny ?? [])], allow: filter.allow ? [...filter.allow] : undefined },
          }
          restrictions.push(record)
          ownRestrictions.push(record)
          let active = true
          return () => {
            if (!active) return
            active = false
            const index = restrictions.indexOf(record)
            if (index >= 0) restrictions.splice(index, 1)
            const ownIndex = ownRestrictions.indexOf(record)
            if (ownIndex >= 0) ownRestrictions.splice(ownIndex, 1)
          }
        },
      },
    }
    agent.ctx = sctx
    agents.push(agent)
    return agent
  }
  const host = {
    ctx,
    agents,
    registrationCalls,
    restrictions,
    routes,
    get registered() {
      return registrationsByAgent.get(lastAgentId) ?? new Map()
    },
    async call(name, args, agentId = lastAgentId) {
      const tool = registrationsByAgent.get(agentId)?.get(name)
      assert.ok(tool, `tool ${name} was not registered`)
      return tool.execute(args)
    },
    sectionsOf: (agent) => sectionsByAgent.get(agent.id),
    get tools() { return baseTools },
    setTools(next) { baseTools = next },
    emit(event, payload) { for (const h of top.get(event) ?? []) h(payload) },
    emitAgent(agent, event, payload) { for (const h of handlersByAgent.get(agent.id)?.get(event) ?? []) return h(payload) },
    async api(action, { method = 'GET', query = {}, body } = {}) {
      const route = routes.get(`/dsh-tool-lazy-hub/api/${action}`)
      assert.ok(route, `missing route for ${action}`)
      const search = new URLSearchParams(query).toString()
      const url = `/dsh-tool-lazy-hub/api/${action}${search ? `?${search}` : ''}`
      const req = {
        method,
        url,
        async *[Symbol.asyncIterator]() {
          if (body !== undefined) yield Buffer.from(JSON.stringify(body))
        },
      }
      let status = 0
      let text = ''
      const res = {
        writeHead(code) { status = code },
        end(chunk) { text = String(chunk ?? '') },
      }
      await route.handler(req, res)
      return { status, ...JSON.parse(text) }
    },
    dispose() {
      for (const fn of cleanups.splice(0).reverse()) {
        try { fn() } catch {}
      }
    },
  }
  return { host, addAgent, addSession }
}

const DEMO = 'mcp:demo'
const DEMO_TOOLS = ['mcp__demo__create', 'mcp__demo__lookup']
const ACME = 'ns:acme'
const ACME_TOOLS = ['acme_export', 'acme_open']
const WORK_A = resolve(tmpdir(), 'lazy-hub-workspace-fixture', 'alpha-workspace')
const WORK_B = resolve(tmpdir(), 'lazy-hub-workspace-fixture', 'beta-workspace')
const workspaceKey = (dir) => (process.platform === 'win32' ? normalize(resolve(dir)).toLowerCase() : normalize(resolve(dir)))
function savedWorkspace(dir) {
  return JSON.parse(readFileSync(PREF, 'utf8')).workspaces?.[workspaceKey(dir)]
}
const TOOLS = [
  def('ops_bash', 'run a shell command'),
  def('read', 'read a file'),
  def('write', 'write a file'),
  def('edit', 'edit a file'),
  def('glob', 'list matching files'),
  def('skill', 'load a reusable skill'),
  def('web_search', 'search the web'),
  def('acme_open', 'open an item in the acme service'),
  def('acme_export', 'export an acme report'),
  def('mcp__demo__lookup', 'look up a demo record'),
  def('mcp__demo__create', 'create a demo record'),
  def('mcp__other__ping', 'ping another MCP server'),
]
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
let passed = 0
function ok(name) { passed++; console.log(`  ok ${passed} - ${name}`) }

// ── 1. Default: nothing hidden, tools stay loadable, no prompt overhead ──────
{
  rmSync(PREF, { force: true })
  const { host, addAgent } = makeHost(TOOLS)
  const agent = addAgent('session-a', WORK_A)
  apply(host.ctx, {})

  assert.deepEqual(restrictionsFrom(host), [])
  assert.ok(host.routes.has('/dsh-tool-lazy-hub/api/state'))
  const state = await host.api('state', { query: { sessionId: agent.id } })
  assert.equal(state.status, 200)
  assert.equal(state.ok, true)
  assert.equal(state.ready, true)
  assert.deepEqual(state.hiddenGroups, [])
  assert.equal(state.hiddenCount, 0)
  assert.equal(state.totalTools, TOOLS.length)
  assert.equal(state.visibleTools, TOOLS.length)
  assert.equal(state.workspace.name, 'alpha-workspace')
  assert.equal(state.workspace.path, WORK_A)
  assert.deepEqual(
    state.groups.map((group) => group.key).sort(),
    [ACME, 'core', DEMO, 'mcp:other', 'ops', 'web'].sort(),
  )
  assert.ok(state.groups.some((g) => g.key === DEMO && g.hidden === false && g.activeHidden === false))
  assert.equal(state.groups.find((g) => g.key === ACME).label, '命名空间 acme')
  assert.equal(state.groups.find((g) => g.key === DEMO).label, 'MCP 服务器 demo')
  assert.equal(state.groups.find((g) => g.key === 'core').locked, true)
  assert.equal(state.groups.find((g) => g.key === 'core').label, '其他')
  assert.deepEqual(state.groups.find((g) => g.key === 'core').tools, ['edit', 'glob', 'read', 'skill', 'write'])
  assert.equal(state.groups.find((g) => g.key === 'ops').label, '文件与命令高级工具（PDF/DOCX/表格/批量读）')
  assert.equal(state.groups.find((g) => g.key === 'ops').locked, true)
  assert.equal(state.groups.find((g) => g.key === 'web').label, '联网搜索与抓取')
  assert.deepEqual(state.groups.find((g) => g.key === ACME).tools, ACME_TOOLS)
  assert.deepEqual(state.groups.find((g) => g.key === DEMO).tools, DEMO_TOOLS)
  const [section] = host.sectionsOf(agent)
  assert.equal(section.text(), '', 'no lazy-loading prompt when nothing is hidden')
  assert.ok(host.registrationCalls.includes('tool_search'))
  assert.ok(host.registrationCalls.includes('tool_activate'))
  assert.equal(existsSync(PREF), false, 'reading defaults never writes a preference file')
  host.dispose()
  ok('default: all tools stay visible, search/activate available, directory empty')
}

// ── 1b. Groups are derived from the installed tool set, not a fixed list ─────
{
  const { host, addAgent } = makeHost([
    def('read', 'read a file'),
    def('beta_scan', 'scan a beta item'),
    def('mcp__gamma__list', 'list gamma items'),
    def('soloprobe', 'a single-name tool from an unlisted plugin'),
  ])
  const agent = addAgent('session-dynamic', WORK_A)
  rmSync(PREF, { force: true })
  apply(host.ctx, {})
  let state = await host.api('state', { query: { sessionId: agent.id } })
  assert.deepEqual(state.groups.map((group) => group.key).sort(), ['core', 'mcp:gamma', 'ns:beta', 'tool:soloprobe'])
  assert.ok(!state.groups.some((group) => group.key === DEMO || group.key === ACME))
  assert.deepEqual(state.groups.find((group) => group.key === 'mcp:gamma').tools, ['mcp__gamma__list'])
  assert.equal(state.groups.find((group) => group.key === 'tool:soloprobe').label, '独立工具 soloprobe')
  assert.equal(state.groups.find((group) => group.key === 'tool:soloprobe').locked, false)
  assert.equal(groupOf('any_new_tool'), 'ns:any')
  assert.equal(groupOf('soloprobe'), 'tool:soloprobe')
  assert.equal(groupOf('dsh_browser_open'), 'browser')

  // The standalone group is a real switch, so an unknown single-name tool is
  // not silently trapped in the always-on core group.
  const off = await host.api('toggle', {
    method: 'POST',
    body: { sessionId: agent.id, group: 'tool:soloprobe', enable: false },
  })
  assert.equal(off.status, 200)
  assert.deepEqual(off.hiddenGroups, ['tool:soloprobe'])
  assert.equal(off.visibleTools, 3)
  assert.deepEqual(restrictionsFrom(host), [['soloprobe']])
  state = await host.api('state', { query: { sessionId: agent.id } })
  assert.equal(state.groups.find((group) => group.key === 'tool:soloprobe').hidden, true)
  const on = await host.api('toggle', {
    method: 'POST',
    body: { sessionId: agent.id, group: 'tool:soloprobe', enable: true },
  })
  assert.equal(on.status, 200)
  assert.deepEqual(on.hiddenGroups, [])
  assert.deepEqual(restrictionsFrom(host), [])
  host.dispose()
  rmSync(PREF, { force: true })
  ok('groups follow installed tools; unknown namespaces and single-name tools stay groupable')
}

// ── 2. Zero tools at creation: lazy gate must wake up when tools arrive ──────
{
  const { host, addAgent } = makeHost([])
  const agent = addAgent('session-late', WORK_A)
  apply(host.ctx, {})
  assert.deepEqual(host.registrationCalls, [], 'nothing registered before tools exist')
  let state = await host.api('state', { query: { sessionId: agent.id } })
  assert.equal(state.ready, false)
  host.setTools(TOOLS)
  // The toolbar can already preview the global catalog before the agent's gate
  // has mounted its own registrations.
  state = await host.api('state', { query: { sessionId: agent.id } })
  assert.equal(state.ready, true)
  assert.equal(state.preview, true)
  assert.equal(state.totalTools, TOOLS.length)
  assert.deepEqual(restrictionsFrom(host), [])
  host.emit('tools/change', {})
  await sleep(520)
  state = await host.api('state', { query: { sessionId: agent.id } })
  assert.equal(state.ready, true)
  assert.equal(state.totalTools, TOOLS.length)
  assert.equal(state.visibleTools, TOOLS.length)
  assert.equal(host.registrationCalls.filter((n) => n === 'tool_search').length, 1)
  assert.equal(host.sectionsOf(agent).length, 1)
  assert.deepEqual(restrictionsFrom(host), [])
  host.dispose()
  await sleep(50)
  ok('late tools: gate waits for the catalog and registers exactly once')
}

// ── 3. New session: choose groups before its agent exists ──────────────────
{
  rmSync(PREF, { force: true })
  const { host, addAgent, addSession } = makeHost(TOOLS)
  apply(host.ctx, {})
  assert.equal(host.agents.length, 0, 'the new session has no live agent yet')
  addSession('session-blank', WORK_A)
  const pending = await host.api('state', { query: { sessionId: 'session-blank' } })
  assert.equal(pending.status, 200)
  assert.equal(pending.ready, true, 'global catalog is available before the first message')
  assert.equal(pending.preview, true)
  assert.equal(pending.totalTools, TOOLS.length)
  assert.equal(pending.visibleTools, TOOLS.length)
  assert.equal(pending.workspace.name, 'alpha-workspace')
  assert.equal(pending.workspace.path, WORK_A)
  assert.ok(pending.groups.some((g) => g.key === DEMO && g.hidden === false))
  assert.equal(existsSync(PREF), false, 'reading the preview does not write preferences')

  const off = await host.api('toggle', { method: 'POST', body: { sessionId: 'session-blank', group: DEMO, enable: false } })
  assert.equal(off.status, 200)
  assert.equal(off.ok, true)
  assert.equal(off.preview, true)
  assert.deepEqual(off.hiddenGroups, [DEMO])
  assert.equal(off.groups.find((g) => g.key === DEMO).hidden, true)
  assert.equal(off.groups.find((g) => g.key === DEMO).activeHidden, true)
  assert.equal(off.visibleTools, TOOLS.length - DEMO_TOOLS.length)
  assert.deepEqual(savedWorkspace(WORK_A).hiddenGroups, [DEMO])

  // Enabling from a preview works before any agent exists as well.
  const on = await host.api('toggle', { method: 'POST', body: { sessionId: 'session-blank', group: DEMO, enable: true } })
  assert.equal(on.status, 200)
  assert.equal(on.preview, true)
  assert.deepEqual(on.hiddenGroups, [])
  assert.equal(on.groups.find((g) => g.key === DEMO).hidden, false)
  assert.equal(savedWorkspace(WORK_A), undefined, 'enabling every group removes this workspace override')
  const offAgain = await host.api('toggle', { method: 'POST', body: { sessionId: 'session-blank', group: DEMO, enable: false } })
  assert.equal(offAgain.status, 200)
  assert.deepEqual(offAgain.hiddenGroups, [DEMO])

  // Once the session actually starts, the saved choice is already in force.
  const agent = addAgent('session-blank', WORK_A)
  const live = await host.api('state', { query: { sessionId: agent.id } })
  assert.equal(live.preview, false)
  assert.equal(live.ready, true)
  assert.equal(live.sessionId, 'session-blank')
  assert.equal(live.groups.find((g) => g.key === DEMO).activeHidden, true)
  assert.equal(live.visibleTools, TOOLS.length - DEMO_TOOLS.length)
  assert.deepEqual(restrictionsFrom(host), [DEMO_TOOLS])

  // A session whose workspace cannot be identified is preview-only: the host
  // must neither save a guessed directory nor corrupt the real workspace entry.
  const orphanState = await host.api('state', { query: { sessionId: 'session-without-workspace' } })
  assert.equal(orphanState.ready, true)
  assert.equal(orphanState.preview, true)
  assert.equal(orphanState.workspace, null)
  const orphanToggle = await host.api('toggle', {
    method: 'POST',
    body: { sessionId: 'session-without-workspace', group: ACME, enable: false },
  })
  assert.equal(orphanToggle.status, 409)
  assert.match(orphanToggle.error, /工作区/)
  assert.deepEqual(savedWorkspace(WORK_A).hiddenGroups, [DEMO])

  // With no tools mounted at all there is nothing to toggle yet.
  const empty = makeHost([])
  apply(empty.host.ctx, {})
  const none = await empty.host.api('state', { query: { sessionId: 'session-empty' } })
  assert.equal(none.ready, false)
  assert.deepEqual(none.groups, [])
  const refused = await empty.host.api('toggle', {
    method: 'POST',
    body: { sessionId: 'session-empty', group: DEMO, enable: false },
  })
  assert.equal(refused.status, 409)
  empty.host.dispose()

  // Preview belongs to managed session agents and never counts the plugin's
  // own discovery tools.
  const extra = makeHost([...TOOLS, def('tool_search'), def('tool_activate')])
  apply(extra.host.ctx, {})
  const foreign = await extra.host.api('state', { query: { sessionId: 'background-worker' } })
  assert.equal(foreign.ready, false)
  assert.deepEqual(foreign.groups, [])
  const preview = await extra.host.api('state', { query: { sessionId: 'session-meta' } })
  assert.equal(preview.ready, true)
  assert.equal(preview.totalTools, TOOLS.length, 'discovery tools are not grouped as loadable capabilities')
  assert.ok(preview.groups.every((g) => !g.tools.includes('tool_search') && !g.tools.includes('tool_activate')))
  extra.host.dispose()
  host.dispose()
  await sleep(50)
  ok('new session: toolbar can list and persist a choice before the first message, then apply it')
}

// ── 4. Manual hide → search → lazy activate → re-enable & persistence ───────
{
  rmSync(PREF, { force: true })
  const { host, addAgent } = makeHost(TOOLS)
  const agent = addAgent('session-b', WORK_A)
  apply(host.ctx, {})
  const off = await host.api('toggle', { method: 'POST', body: { sessionId: agent.id, group: DEMO, enable: false } })
  assert.equal(off.status, 200)
  assert.equal(off.ok, true)
  assert.deepEqual(off.hiddenGroups, [DEMO])
  assert.equal(off.groups.find((g) => g.key === DEMO).hidden, true)
  assert.equal(off.groups.find((g) => g.key === DEMO).activeHidden, true)
  assert.equal(off.visibleTools, TOOLS.length - DEMO_TOOLS.length)
  assert.deepEqual(restrictionsFrom(host), [DEMO_TOOLS])
  assert.ok(existsSync(PREF))
  assert.deepEqual(savedWorkspace(WORK_A).hiddenGroups, [DEMO])
  assert.equal(JSON.parse(readFileSync(PREF, 'utf8')).version, 2)
  const directory = host.sectionsOf(agent)[0].text()
  assert.match(directory, /工具按需加载/)
  assert.match(directory, /mcp:demo/)
  const search = await host.call('tool_search', { query: 'demo', limit: 8 })
  assert.equal(search.ok, true)
  assert.match(search.text, /mcp__demo__lookup［mcp:demo］/)
  assert.match(search.text, /mcp__demo__create［mcp:demo］/)
  assert.doesNotMatch(search.text, /已加载/)
  assert.match(search.text, /tool_activate/)

  const one = await host.call('tool_activate', { activate: ['mcp__demo__lookup'] })
  assert.equal(one.ok, true)
  assert.deepEqual(restrictionsFrom(host), [['mcp__demo__create']], 'only the chosen tool is shown')
  const afterOne = await host.call('tool_search', { query: 'demo', limit: 8 })
  assert.match(afterOne.text, /mcp__demo__lookup［已加载］/)
  assert.match(afterOne.text, /mcp__demo__create［mcp:demo］/)
  let now = await host.api('state', { query: { sessionId: agent.id } })
  assert.equal(now.groups.find((g) => g.key === DEMO).hidden, true, 'saved default stays off')
  assert.equal(now.groups.find((g) => g.key === DEMO).activated, false)

  const group = await host.call('tool_activate', { activate: [DEMO] })
  assert.equal(group.ok, true)
  assert.deepEqual(restrictionsFrom(host), [])
  now = await host.api('state', { query: { sessionId: agent.id } })
  assert.equal(now.groups.find((g) => g.key === DEMO).hidden, true, 'still off for new sessions')
  assert.equal(now.groups.find((g) => g.key === DEMO).activated, true)
  assert.equal(now.visibleTools, TOOLS.length)
  assert.equal(host.sectionsOf(agent)[0].text(), '', 'directory disappears once everything is shown')
  assert.deepEqual(savedWorkspace(WORK_A).hiddenGroups, [DEMO], 'session activation never rewrites defaults')
  host.dispose()

  // New session in the same workspace / new plugin runtime reads saved defaults.
  const second = makeHost(TOOLS)
  const agent2 = second.addAgent('session-new', WORK_A)
  apply(second.host.ctx, {})
  assert.deepEqual(restrictionsFrom(second.host), [DEMO_TOOLS])
  const s2 = await second.host.api('state', { query: { sessionId: agent2.id } })
  assert.equal(s2.groups.find((g) => g.key === DEMO).activated, false)
  assert.equal(s2.visibleTools, TOOLS.length - DEMO_TOOLS.length)

  const invalid = await second.host.api('toggle', { method: 'POST', body: { sessionId: agent2.id, group: DEMO, enable: 'off' } })
  assert.equal(invalid.status, 400)
  const core = await second.host.api('toggle', { method: 'POST', body: { sessionId: agent2.id, group: 'core', enable: false } })
  assert.equal(core.status, 403)
  const unknown = await second.host.api('toggle', { method: 'POST', body: { sessionId: agent2.id, group: 'nope', enable: false } })
  assert.equal(unknown.status, 409)

  const on = await second.host.api('toggle', { method: 'POST', body: { sessionId: agent2.id, group: DEMO, enable: true } })
  assert.equal(on.status, 200)
  assert.deepEqual(on.hiddenGroups, [])
  assert.deepEqual(restrictionsFrom(second.host), [])
  assert.equal(on.visibleTools, TOOLS.length)
  assert.equal(second.host.sectionsOf(agent2)[0].text(), '')
  assert.equal(savedWorkspace(WORK_A), undefined, 'enabling every group removes this workspace override')
  second.host.dispose()
  ok('manual hide: persisted per workspace, same-workspace sessions inherit, searchable/activatable, reversible')
}

// ── 5. Pinned groups stay loaded; custom floored tools stay in core ─────────
{
  rmSync(PREF, { force: true })
  const { host, addAgent } = makeHost([...TOOLS, def('zeta_extra', 'a custom essential tool')])
  const agent = addAgent('session-pins', WORK_A)
  apply(host.ctx, { pins: ['web'], safetyFloor: ['ops_bash', 'read', 'write', 'edit', 'glob', 'skill', 'zeta_extra'] })
  const state = await host.api('state', { query: { sessionId: agent.id } })
  assert.equal(state.groups.find((g) => g.key === 'web').pinned, true)
  assert.ok(state.groups.find((g) => g.key === 'core').tools.includes('zeta_extra'))
  assert.ok(!state.groups.some((group) => group.key === 'ns:zeta'))
  const pinned = await host.api('toggle', { method: 'POST', body: { sessionId: agent.id, group: 'web', enable: false } })
  assert.equal(pinned.status, 409)
  assert.match(pinned.error, /固定加载/)
  assert.deepEqual(restrictionsFrom(host), [])
  host.dispose()
  ok('pins cannot be switched off; a custom safetyFloor tool is always in the locked core group')
}

// ── 6. Choices are isolated per workspace, including already-live siblings ──
{
  rmSync(PREF, { force: true })
  const { host, addAgent, addSession } = makeHost(TOOLS)
  const alpha = addAgent('session-alpha', WORK_A)
  const beta = addAgent('session-beta', WORK_B)
  apply(host.ctx, {})

  let alphaState = await host.api('state', { query: { sessionId: alpha.id } })
  let betaState = await host.api('state', { query: { sessionId: beta.id } })
  assert.equal(alphaState.workspace.name, 'alpha-workspace')
  assert.equal(alphaState.workspace.path, WORK_A)
  assert.equal(betaState.workspace.name, 'beta-workspace')
  assert.equal(betaState.workspace.path, WORK_B)
  assert.notEqual(alphaState.workspace.key, betaState.workspace.key)
  assert.deepEqual(restrictionsFrom(host, alpha.id), [])
  assert.deepEqual(restrictionsFrom(host, beta.id), [])

  // Hiding the acme namespace for the alpha workspace does not touch beta.
  const offAlpha = await host.api('toggle', {
    method: 'POST',
    body: { sessionId: alpha.id, group: ACME, enable: false },
  })
  assert.equal(offAlpha.status, 200)
  assert.equal(offAlpha.workspace.name, 'alpha-workspace')
  assert.deepEqual(offAlpha.hiddenGroups, [ACME])
  assert.equal(offAlpha.visibleTools, TOOLS.length - ACME_TOOLS.length)
  assert.deepEqual(restrictionsFrom(host, alpha.id), [ACME_TOOLS])
  assert.deepEqual(restrictionsFrom(host, beta.id), [])
  assert.deepEqual(savedWorkspace(WORK_A).hiddenGroups, [ACME])
  assert.equal(savedWorkspace(WORK_B), undefined)
  betaState = await host.api('state', { query: { sessionId: beta.id } })
  assert.deepEqual(betaState.hiddenGroups, [])
  assert.equal(betaState.visibleTools, TOOLS.length)

  // A different choice in the beta workspace is stored under its own key.
  const offBeta = await host.api('toggle', {
    method: 'POST',
    body: { sessionId: beta.id, group: DEMO, enable: false },
  })
  assert.equal(offBeta.status, 200)
  assert.equal(offBeta.workspace.name, 'beta-workspace')
  assert.deepEqual(offBeta.hiddenGroups, [DEMO])
  assert.deepEqual(restrictionsFrom(host, beta.id), [DEMO_TOOLS])
  assert.deepEqual(restrictionsFrom(host, alpha.id), [ACME_TOOLS])
  assert.deepEqual(savedWorkspace(WORK_A).hiddenGroups, [ACME])
  assert.deepEqual(savedWorkspace(WORK_B).hiddenGroups, [DEMO])
  alphaState = await host.api('state', { query: { sessionId: alpha.id } })
  assert.deepEqual(alphaState.hiddenGroups, [ACME])
  assert.equal(alphaState.groups.find((g) => g.key === DEMO).hidden, false)
  assert.equal(alphaState.workspace.path, WORK_A)

  // A second live session for the alpha workspace inherits its choices, even
  // when its cwd has a trailing separator, and mounts immediately.
  const alphaDirVariant = `${WORK_A}${sep}`
  addSession('session-alpha-2', alphaDirVariant)
  const alpha2 = addAgent('session-alpha-2', alphaDirVariant)
  host.emit('agent/created', { agent: alpha2 })
  assert.deepEqual(restrictionsFrom(host, alpha2.id), [ACME_TOOLS])
  const a2State = await host.api('state', { query: { sessionId: alpha2.id } })
  assert.equal(a2State.workspace.key, workspaceKey(WORK_A))
  assert.deepEqual(a2State.hiddenGroups, [ACME])
  assert.equal(a2State.groups.find((g) => g.key === DEMO).hidden, false)

  // Temporary activation is per session. Activating one alpha session must not
  // release its sibling or change either workspace's saved defaults.
  const activatedAlpha = await host.call('tool_activate', { activate: [ACME] }, alpha2.id)
  assert.equal(activatedAlpha.ok, true)
  assert.deepEqual(restrictionsFrom(host, alpha2.id), [])
  assert.deepEqual(restrictionsFrom(host, alpha.id), [ACME_TOOLS])
  const activatedBeta = await host.call('tool_activate', { activate: [DEMO] }, beta.id)
  assert.equal(activatedBeta.ok, true)
  assert.deepEqual(restrictionsFrom(host, beta.id), [])
  assert.deepEqual(savedWorkspace(WORK_A).hiddenGroups, [ACME])
  assert.deepEqual(savedWorkspace(WORK_B).hiddenGroups, [DEMO])

  // Clearing the acme group for the alpha workspace updates both alpha
  // sessions and leaves the beta workspace's choice and activation intact.
  const onAlpha = await host.api('toggle', {
    method: 'POST',
    body: { sessionId: alpha.id, group: ACME, enable: true },
  })
  assert.equal(onAlpha.status, 200)
  assert.deepEqual(onAlpha.hiddenGroups, [])
  assert.equal(onAlpha.visibleTools, TOOLS.length)
  assert.deepEqual(restrictionsFrom(host, alpha.id), [])
  assert.deepEqual(restrictionsFrom(host, alpha2.id), [])
  assert.equal(savedWorkspace(WORK_A), undefined)
  assert.deepEqual(savedWorkspace(WORK_B).hiddenGroups, [DEMO])
  betaState = await host.api('state', { query: { sessionId: beta.id } })
  assert.deepEqual(betaState.hiddenGroups, [DEMO])
  assert.equal(betaState.groups.find((g) => g.key === DEMO).activated, true)
  assert.equal(betaState.visibleTools, TOOLS.length)
  assert.deepEqual(restrictionsFrom(host, beta.id), [])

  // Another fresh beta session inherits only its own workspace's choice.
  const beta2 = addAgent('session-beta-2', WORK_B)
  host.emit('agent/created', { agent: beta2 })
  assert.deepEqual(restrictionsFrom(host, beta2.id), [DEMO_TOOLS])
  const b2State = await host.api('state', { query: { sessionId: beta2.id } })
  assert.deepEqual(b2State.hiddenGroups, [DEMO])
  assert.equal(b2State.groups.find((g) => g.key === ACME).hidden, false)
  host.dispose()
  ok('workspaces: independent saved groups, same-workspace inheritance, and session-only activation')
}

// ── 7. Plugin unload releases everything registered in agent scopes ─────────
{
  rmSync(PREF, { force: true })
  const { host, addAgent } = makeHost(TOOLS)
  const agent = addAgent('session-reload', WORK_A)
  apply(host.ctx, {})
  assert.ok(host.registered.has('tool_search'))
  assert.ok(host.registered.has('tool_activate'))
  assert.equal(host.sectionsOf(agent).length, 1)
  host.dispose()
  assert.deepEqual([...host.registered.keys()], [], 'meta tools are unregistered on plugin unload')
  assert.equal(host.sectionsOf(agent).length, 0, 'directory section is released')
  assert.deepEqual(restrictionsFrom(host), [])

  // A second plugin instance on the same live agent registers cleanly again.
  apply(host.ctx, {})
  assert.ok(host.registered.has('tool_search'))
  assert.ok(host.registered.has('tool_activate'))
  assert.equal(host.sectionsOf(agent).length, 1)
  host.dispose()
  ok('lifecycle: unload unregisters agent-scoped tools, section, listeners and restriction')
}

rmSync(home, { recursive: true, force: true })
console.log(`\n${passed} checks passed`)

function restrictionsFrom(host, agentId = null) {
  const records = agentId === null ? host.restrictions : host.restrictions.filter((r) => r.agentId === agentId)
  const counts = new Map()
  for (const record of records) counts.set(record.agentId, (counts.get(record.agentId) ?? 0) + 1)
  assert.ok([...counts.values()].every((count) => count <= 1), 'only one live restriction per agent')
  return records.map((r) => [...r.filter.deny].sort())
}
