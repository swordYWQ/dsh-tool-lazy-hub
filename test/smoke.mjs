// Manual-hide lazy loading: regression suite against a faithful fake Host.
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, normalize, resolve, sep } from 'node:path'

const home = mkdtempSync(join(tmpdir(), 'lazy-hub-'))
process.env.HOME = home
process.env.USERPROFILE = home
const { apply } = await import('../lib/index.js')
const PREF = join(home, '.dsh', 'tool-lazy-hub', 'preferences.json')

const def = (name, description = '') => ({ name, description, parameters: { type: 'object', properties: {} } })

function makeHost(initialTools) {
  let baseTools = [...initialTools]
  const top = new Map()
  const registrations = []
  const restrictions = []
  const senders = []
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
  function createAgent(id, cwd) {
    return addAgent(id, cwd)
  }
  return { host, addAgent: createAgent, addSession }
}

const TAP = 'mcp:taptap'
const GAME_DIR = resolve(tmpdir(), 'lazy-hub-workspace-fixture', 'space-ranger')
const MEDIA_DIR = resolve(tmpdir(), 'lazy-hub-workspace-fixture', 'media-studio')
const workspaceKey = (dir) => (process.platform === 'win32' ? normalize(resolve(dir)).toLowerCase() : normalize(resolve(dir)))
function savedWorkspace(dir) {
  return JSON.parse(readFileSync(PREF, 'utf8')).workspaces?.[workspaceKey(dir)]
}
const TOOLS = [
  def('ops_bash', 'run a shell command'),
  def('read', 'read a file'),
  def('write', 'write a file'),
  def('web_search', 'search the web'),
  def('dsh_browser_open', 'open a browser page'),
  def('game_studio_playtest', 'play a game'),
  def('generate_image', 'generate an image'),
  def('mcp__taptap__check_environment', 'check the taptap environment'),
  def('mcp__taptap__search_game', 'search the taptap game catalog'),
  def('mcp__other__ping', 'ping another mcp server'),
]
const TAP_TOOLS = ['mcp__taptap__check_environment', 'mcp__taptap__search_game']
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
let passed = 0
function ok(name) { passed++; console.log(`  ok ${passed} - ${name}`) }

// ── 1. Default: nothing hidden, tools stay loadable, no prompt overhead ──────
{
  rmSync(PREF, { force: true })
  const { host, addAgent } = makeHost(TOOLS)
  const agent = addAgent('session-a', GAME_DIR)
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
  assert.equal(state.workspace.name, 'space-ranger')
  assert.equal(state.workspace.path, GAME_DIR)
  assert.ok(state.groups.some((g) => g.key === TAP && g.hidden === false && g.activeHidden === false))
  assert.ok(state.groups.some((g) => g.key === 'game-studio'))
  assert.ok(state.groups.some((g) => g.key === 'browser'))
  const [section] = host.sectionsOf(agent)
  assert.equal(section.text(), '', 'no lazy-loading prompt when nothing is hidden')
  assert.ok(host.registrationCalls.includes('tool_search'))
  assert.ok(host.registrationCalls.includes('tool_activate'))
  assert.equal(existsSync(PREF), false, 'reading defaults never writes a preference file')
  host.dispose()
  ok('default: all plugin tools stay visible, search/activate available, directory empty')
}

// ── 2. Zero tools at creation: lazy gate must wake up when tools arrive ──────
{
  const { host, addAgent } = makeHost([])
  const agent = addAgent('session-late', GAME_DIR)
  apply(host.ctx, {})
  assert.deepEqual(host.registrationCalls, [], 'nothing registered before tools exist')
  let state = await host.api('state', { query: { sessionId: agent.id } })
  assert.equal(state.ready, false)
  host.setTools(TOOLS)
  // The global tools can appear slightly before the agent's gate finishes
  // registering. The toolbar can already preview them without applying a
  // restriction to an unmounted controller.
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

// ── 2b. Blank new session: choose groups before its agent exists ─────────────
{
  rmSync(PREF, { force: true })
  // Opening "New Session" can mount the composer before agent/created arrives.
  // The toolbar must still list groups and accept choices at that moment.
  const { host, addAgent, addSession } = makeHost(TOOLS)
  apply(host.ctx, {})
  assert.equal(host.agents.length, 0, 'the new session has no live agent yet')
  addSession('session-blank', GAME_DIR)
  const pending = await host.api('state', { query: { sessionId: 'session-blank' } })
  assert.equal(pending.status, 200)
  assert.equal(pending.ready, true, 'global catalog is available before the first message')
  assert.equal(pending.preview, true)
  assert.equal(pending.totalTools, TOOLS.length)
  assert.equal(pending.visibleTools, TOOLS.length)
  assert.equal(pending.workspace.name, 'space-ranger')
  assert.equal(pending.workspace.path, GAME_DIR)
  assert.ok(pending.groups.some((g) => g.key === TAP && g.hidden === false))
  assert.equal(existsSync(PREF), false, 'reading the preview does not write preferences')

  const off = await host.api('toggle', { method: 'POST', body: { sessionId: 'session-blank', group: TAP, enable: false } })
  assert.equal(off.status, 200)
  assert.equal(off.ok, true)
  assert.equal(off.preview, true)
  assert.deepEqual(off.hiddenGroups, [TAP])
  assert.equal(off.groups.find((g) => g.key === TAP).hidden, true)
  assert.equal(off.groups.find((g) => g.key === TAP).activeHidden, true)
  assert.equal(off.visibleTools, TOOLS.length - TAP_TOOLS.length)
  assert.deepEqual(savedWorkspace(GAME_DIR).hiddenGroups, [TAP])

  // Enabling from a fresh preview works before any agent exists as well.
  const on = await host.api('toggle', { method: 'POST', body: { sessionId: 'session-blank', group: TAP, enable: true } })
  assert.equal(on.status, 200)
  assert.equal(on.preview, true)
  assert.deepEqual(on.hiddenGroups, [])
  assert.equal(on.groups.find((g) => g.key === TAP).hidden, false)
  assert.equal(savedWorkspace(GAME_DIR), undefined, 'enabling every group removes this workspace override')
  const offAgain = await host.api('toggle', { method: 'POST', body: { sessionId: 'session-blank', group: TAP, enable: false } })
  assert.equal(offAgain.status, 200)
  assert.deepEqual(offAgain.hiddenGroups, [TAP])

  // Once the session actually starts, the saved choice is already in force.
  const agent = addAgent('session-blank', GAME_DIR)
  const live = await host.api('state', { query: { sessionId: agent.id } })
  assert.equal(live.preview, false)
  assert.equal(live.ready, true)
  assert.equal(live.sessionId, 'session-blank')
  assert.equal(live.groups.find((g) => g.key === TAP).activeHidden, true)
  assert.equal(live.visibleTools, TOOLS.length - TAP_TOOLS.length)
  assert.deepEqual(restrictionsFrom(host), [TAP_TOOLS])

  // A session whose workspace cannot be identified is preview-only: the host
  // must neither save a guessed directory nor corrupt the real workspace entry.
  const orphanState = await host.api('state', { query: { sessionId: 'session-without-workspace' } })
  assert.equal(orphanState.ready, true)
  assert.equal(orphanState.preview, true)
  assert.equal(orphanState.workspace, null)
  const orphanToggle = await host.api('toggle', {
    method: 'POST',
    body: { sessionId: 'session-without-workspace', group: 'game-studio', enable: false },
  })
  assert.equal(orphanToggle.status, 409)
  assert.match(orphanToggle.error, /工作区/)
  assert.deepEqual(savedWorkspace(GAME_DIR).hiddenGroups, [TAP])

  // With no tools mounted at all there is nothing to toggle yet.
  const empty = makeHost([])
  apply(empty.host.ctx, {})
  const none = await empty.host.api('state', { query: { sessionId: 'session-empty' } })
  assert.equal(none.ready, false)
  assert.deepEqual(none.groups, [])
  const refused = await empty.host.api('toggle', {
    method: 'POST',
    body: { sessionId: 'session-empty', group: TAP, enable: false },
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
  ok('blank session: toolbar can list and persist a choice before the first message, then apply it')
}

// ── 3. Manual hide → search → lazy activate → re-enable & persistence ───────
{
  rmSync(PREF, { force: true })
  const { host, addAgent } = makeHost(TOOLS)
  const agent = addAgent('session-b', GAME_DIR)
  apply(host.ctx, {})
  const off = await host.api('toggle', { method: 'POST', body: { sessionId: agent.id, group: TAP, enable: false } })
  assert.equal(off.status, 200)
  assert.equal(off.ok, true)
  assert.deepEqual(off.hiddenGroups, [TAP])
  assert.equal(off.groups.find((g) => g.key === TAP).hidden, true)
  assert.equal(off.groups.find((g) => g.key === TAP).activeHidden, true)
  assert.equal(off.visibleTools, TOOLS.length - TAP_TOOLS.length)
  assert.deepEqual(restrictionsFrom(host), [TAP_TOOLS])
  assert.ok(existsSync(PREF))
  assert.deepEqual(savedWorkspace(GAME_DIR).hiddenGroups, [TAP])
  assert.equal(JSON.parse(readFileSync(PREF, 'utf8')).version, 2)
  const directory = host.sectionsOf(agent)[0].text()
  assert.match(directory, /工具按需加载/)
  assert.match(directory, /mcp:taptap/)
  const search = await host.call('tool_search', { query: 'taptap', limit: 8 })
  assert.equal(search.ok, true)
  assert.match(search.text, /mcp__taptap__check_environment［mcp:taptap］/)
  assert.doesNotMatch(search.text, /已加载/)
  assert.match(search.text, /tool_activate/)

  const one = await host.call('tool_activate', { activate: ['mcp__taptap__check_environment'] })
  assert.equal(one.ok, true)
  assert.deepEqual(restrictionsFrom(host), [['mcp__taptap__search_game']], 'only the chosen tool is shown')
  const afterOne = await host.call('tool_search', { query: 'taptap', limit: 8 })
  assert.match(afterOne.text, /mcp__taptap__check_environment［已加载］/)
  assert.match(afterOne.text, /mcp__taptap__search_game［mcp:taptap］/)
  let now = await host.api('state', { query: { sessionId: agent.id } })
  assert.equal(now.groups.find((g) => g.key === TAP).hidden, true, 'saved default stays off')
  assert.equal(now.groups.find((g) => g.key === TAP).activated, false)

  const group = await host.call('tool_activate', { activate: [TAP] })
  assert.equal(group.ok, true)
  assert.deepEqual(restrictionsFrom(host), [])
  now = await host.api('state', { query: { sessionId: agent.id } })
  assert.equal(now.groups.find((g) => g.key === TAP).hidden, true, 'still off for new sessions')
  assert.equal(now.groups.find((g) => g.key === TAP).activated, true)
  assert.equal(now.visibleTools, TOOLS.length)
  assert.equal(host.sectionsOf(agent)[0].text(), '', 'directory disappears once everything is shown')
  assert.deepEqual(savedWorkspace(GAME_DIR).hiddenGroups, [TAP], 'session activation never rewrites defaults')
  host.dispose()

  // New session in the same workspace / new plugin runtime reads saved defaults.
  const second = makeHost(TOOLS)
  const agent2 = second.addAgent('session-new', GAME_DIR)
  apply(second.host.ctx, {})
  assert.deepEqual(restrictionsFrom(second.host), [TAP_TOOLS])
  const s2 = await second.host.api('state', { query: { sessionId: agent2.id } })
  assert.equal(s2.groups.find((g) => g.key === TAP).activated, false)
  assert.equal(s2.visibleTools, TOOLS.length - TAP_TOOLS.length)

  const invalid = await second.host.api('toggle', { method: 'POST', body: { sessionId: agent2.id, group: TAP, enable: 'off' } })
  assert.equal(invalid.status, 400)
  const core = await second.host.api('toggle', { method: 'POST', body: { sessionId: agent2.id, group: 'ops', enable: false } })
  assert.equal(core.status, 403)
  const unknown = await second.host.api('toggle', { method: 'POST', body: { sessionId: agent2.id, group: 'nope', enable: false } })
  assert.equal(unknown.status, 409)

  const on = await second.host.api('toggle', { method: 'POST', body: { sessionId: agent2.id, group: TAP, enable: true } })
  assert.equal(on.status, 200)
  assert.deepEqual(on.hiddenGroups, [])
  assert.deepEqual(restrictionsFrom(second.host), [])
  assert.equal(on.visibleTools, TOOLS.length)
  assert.equal(second.host.sectionsOf(agent2)[0].text(), '')
  assert.equal(savedWorkspace(GAME_DIR), undefined, 'enabling every group removes this workspace override')
  second.host.dispose()
  ok('manual hide: persisted per workspace, same-workspace sessions inherit, searchable/activatable, reversible')
}

// ── 4. Legacy auto-hide config keys are ignored ──────────────────────────────
{
  rmSync(PREF, { force: true })
  const { host, addAgent } = makeHost(TOOLS)
  const agent = addAgent('session-legacy', GAME_DIR)
  apply(host.ctx, { denyMcp: true, denyGroups: ['game-studio', 'remote', 'desktop', 'ssh', 'blender'] })
  assert.deepEqual(restrictionsFrom(host), [], 'old auto-hide settings no longer hide anything')
  const state = await host.api('state', { query: { sessionId: agent.id } })
  assert.equal(state.visibleTools, TOOLS.length)
  host.dispose()
  ok('legacy denyMcp / denyGroups config is ignored')
}

// ── 5. Choices are isolated per workspace, including already-live siblings ───
{
  rmSync(PREF, { force: true })
  const { host, addAgent, addSession } = makeHost(TOOLS)
  const game = addAgent('session-game', GAME_DIR)
  const media = addAgent('session-media', MEDIA_DIR)
  apply(host.ctx, {})

  let gameState = await host.api('state', { query: { sessionId: game.id } })
  let mediaState = await host.api('state', { query: { sessionId: media.id } })
  assert.equal(gameState.workspace.name, 'space-ranger')
  assert.equal(gameState.workspace.path, GAME_DIR)
  assert.equal(mediaState.workspace.name, 'media-studio')
  assert.equal(mediaState.workspace.path, MEDIA_DIR)
  assert.notEqual(gameState.workspace.key, mediaState.workspace.key)
  assert.deepEqual(restrictionsFrom(host, game.id), [])
  assert.deepEqual(restrictionsFrom(host, media.id), [])

  // Hiding Game Studio for the game workspace does not touch the media session.
  const offGame = await host.api('toggle', {
    method: 'POST',
    body: { sessionId: game.id, group: 'game-studio', enable: false },
  })
  assert.equal(offGame.status, 200)
  assert.equal(offGame.workspace.name, 'space-ranger')
  assert.deepEqual(offGame.hiddenGroups, ['game-studio'])
  assert.equal(offGame.visibleTools, TOOLS.length - 1)
  assert.deepEqual(restrictionsFrom(host, game.id), [['game_studio_playtest']])
  assert.deepEqual(restrictionsFrom(host, media.id), [])
  assert.deepEqual(savedWorkspace(GAME_DIR).hiddenGroups, ['game-studio'])
  assert.equal(savedWorkspace(MEDIA_DIR), undefined)
  mediaState = await host.api('state', { query: { sessionId: media.id } })
  assert.deepEqual(mediaState.hiddenGroups, [])
  assert.equal(mediaState.visibleTools, TOOLS.length)

  // A different choice in the media workspace is stored under its own key.
  const offMedia = await host.api('toggle', {
    method: 'POST',
    body: { sessionId: media.id, group: TAP, enable: false },
  })
  assert.equal(offMedia.status, 200)
  assert.equal(offMedia.workspace.name, 'media-studio')
  assert.deepEqual(offMedia.hiddenGroups, [TAP])
  assert.deepEqual(restrictionsFrom(host, media.id), [TAP_TOOLS])
  assert.deepEqual(restrictionsFrom(host, game.id), [['game_studio_playtest']])
  assert.deepEqual(savedWorkspace(GAME_DIR).hiddenGroups, ['game-studio'])
  assert.deepEqual(savedWorkspace(MEDIA_DIR).hiddenGroups, [TAP])
  gameState = await host.api('state', { query: { sessionId: game.id } })
  assert.deepEqual(gameState.hiddenGroups, ['game-studio'])
  assert.equal(gameState.groups.find((g) => g.key === TAP).hidden, false)
  assert.equal(gameState.workspace.path, GAME_DIR)

  // A second live session for the game workspace inherits the game choices,
  // even when its cwd has a trailing separator, and mounts immediately.
  const gameDirVariant = `${GAME_DIR}${sep}`
  addSession('session-game-2', gameDirVariant)
  const game2 = addAgent('session-game-2', gameDirVariant)
  host.emit('agent/created', { agent: game2 })
  assert.deepEqual(restrictionsFrom(host, game2.id), [['game_studio_playtest']])
  const g2State = await host.api('state', { query: { sessionId: game2.id } })
  assert.equal(g2State.workspace.key, workspaceKey(GAME_DIR))
  assert.deepEqual(g2State.hiddenGroups, ['game-studio'])
  assert.equal(g2State.groups.find((g) => g.key === TAP).hidden, false)

  // Temporary activation is still per session. Activating one game session
  // must not release its sibling or change either workspace's saved defaults.
  const activatedGame = await host.call('tool_activate', { activate: ['game-studio'] }, game2.id)
  assert.equal(activatedGame.ok, true)
  assert.deepEqual(restrictionsFrom(host, game2.id), [])
  assert.deepEqual(restrictionsFrom(host, game.id), [['game_studio_playtest']])
  const activatedMedia = await host.call('tool_activate', { activate: [TAP] }, media.id)
  assert.equal(activatedMedia.ok, true)
  assert.deepEqual(restrictionsFrom(host, media.id), [])
  assert.deepEqual(savedWorkspace(GAME_DIR).hiddenGroups, ['game-studio'])
  assert.deepEqual(savedWorkspace(MEDIA_DIR).hiddenGroups, [TAP])

  // Clearing game-studio for the game workspace updates both game sessions
  // and leaves the media workspace's choice and temporary activation intact.
  const onGame = await host.api('toggle', {
    method: 'POST',
    body: { sessionId: game.id, group: 'game-studio', enable: true },
  })
  assert.equal(onGame.status, 200)
  assert.deepEqual(onGame.hiddenGroups, [])
  assert.equal(onGame.visibleTools, TOOLS.length)
  assert.deepEqual(restrictionsFrom(host, game.id), [])
  assert.deepEqual(restrictionsFrom(host, game2.id), [])
  assert.equal(savedWorkspace(GAME_DIR), undefined)
  assert.deepEqual(savedWorkspace(MEDIA_DIR).hiddenGroups, [TAP])
  mediaState = await host.api('state', { query: { sessionId: media.id } })
  assert.deepEqual(mediaState.hiddenGroups, [TAP])
  assert.equal(mediaState.groups.find((g) => g.key === TAP).activated, true)
  assert.equal(mediaState.visibleTools, TOOLS.length)
  assert.deepEqual(restrictionsFrom(host, media.id), [])

  // Another fresh media session inherits only its own workspace's choice.
  const media2 = addAgent('session-media-2', MEDIA_DIR)
  host.emit('agent/created', { agent: media2 })
  assert.deepEqual(restrictionsFrom(host, media2.id), [TAP_TOOLS])
  const m2State = await host.api('state', { query: { sessionId: media2.id } })
  assert.deepEqual(m2State.hiddenGroups, [TAP])
  assert.equal(m2State.groups.find((g) => g.key === 'game-studio').hidden, false)
  host.dispose()
  ok('workspaces: independent saved groups, same-workspace inheritance, and session-only temporary activation')
}

// ── 5b. Version 1 global choices migrate once, sanitized and without leaking ──
{
  rmSync(PREF, { force: true })
  mkdirSync(join(home, '.dsh', 'tool-lazy-hub'), { recursive: true })
  writeFileSync(PREF, JSON.stringify({ hiddenGroups: ['game-studio', 'future-group', 'ops', 'browser'] }))
  const { host, addAgent } = makeHost(TOOLS)
  const agent = addAgent('session-file', GAME_DIR)
  apply(host.ctx, { pins: ['browser'] })
  assert.deepEqual(restrictionsFrom(host, agent.id), [['game_studio_playtest']])
  const state = await host.api('state', { query: { sessionId: agent.id } })
  assert.deepEqual(state.hiddenGroups, ['game-studio'])
  const migrated = JSON.parse(readFileSync(PREF, 'utf8'))
  assert.equal(migrated.version, 2)
  assert.equal('hiddenGroups' in migrated, false)
  assert.deepEqual(Object.keys(migrated.workspaces), [workspaceKey(GAME_DIR)])
  assert.deepEqual(savedWorkspace(GAME_DIR).hiddenGroups, ['future-group', 'game-studio'])

  // Once claimed by the first real workspace, the legacy list must not leak to
  // a session in a different workspace, and its entry remains independent.
  const other = addAgent('session-other', MEDIA_DIR)
  host.emit('agent/created', { agent: other })
  assert.deepEqual(restrictionsFrom(host, other.id), [])
  const otherState = await host.api('state', { query: { sessionId: other.id } })
  assert.equal(otherState.workspace.name, 'media-studio')
  assert.deepEqual(otherState.hiddenGroups, [])
  assert.equal(otherState.visibleTools, TOOLS.length)
  assert.deepEqual(Object.keys(JSON.parse(readFileSync(PREF, 'utf8')).workspaces), [workspaceKey(GAME_DIR)])
  host.dispose()

  // A restart reads v2 only: opening the other workspace first sees no legacy choice.
  const restarted = makeHost(TOOLS)
  const media = restarted.addAgent('session-after-restart', MEDIA_DIR)
  apply(restarted.host.ctx, { pins: ['browser'] })
  assert.deepEqual(restrictionsFrom(restarted.host, media.id), [])
  const after = await restarted.host.api('state', { query: { sessionId: media.id } })
  assert.deepEqual(after.hiddenGroups, [])
  assert.equal(after.visibleTools, TOOLS.length)
  restarted.host.dispose()
  ok('preferences v1: migrated to the first identified workspace once; sanitized choices never leak to other workspaces')
}

// ── 6. Plugin unload releases everything registered in agent scopes ──────────
{
  rmSync(PREF, { force: true })
  const { host, addAgent } = makeHost(TOOLS)
  const agent = addAgent('session-reload', GAME_DIR)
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
