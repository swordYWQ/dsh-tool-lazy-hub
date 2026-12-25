/**
 * dsh-tool-lazy-hub — client half.
 *
 * One small button in the composer's send toolbar. It opens a portal popover
 * listing capability groups (plugin/tool families) for the current workspace;
 * turning a group off means "do not load these tools by default there", saved
 * by the host plugin. Nothing is hidden until the user does so. The host
 * resolves the workspace from DSH session metadata and remains the single
 * source of truth.
 */
window.__ModuleLoader__.load({
  id: '@local/dsh-tool-lazy-hub',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useState, useEffect, useRef, useCallback } = React
    const { createPortal } = require('react-dom')

    const API = '/dsh-tool-lazy-hub/api/'
    const FONT = 'inherit'

    const css = {
      button: {
        display: 'inline-flex',
        alignItems: 'center',
        gap: 6,
        height: 26,
        padding: '0 10px',
        border: '1px solid var(--dsw-alias-border-l2, rgba(128,128,128,.28))',
        borderRadius: 999,
        background: 'transparent',
        color: 'var(--dsw-alias-label-secondary, #6b7280)',
        fontSize: 12,
        lineHeight: '18px',
        fontFamily: FONT,
        whiteSpace: 'nowrap',
        cursor: 'pointer',
        transition: 'background .15s ease, border-color .15s ease, color .15s ease',
      },
      panel: {
        position: 'fixed',
        zIndex: 10000,
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
        // Match the official floating panels: the menu surface token is a
        // translucent material and only becomes readable with its backdrop blur.
        background: 'var(--dsw-specific-menu, var(--dsw-alias-bg-base, #ffffff))',
        backdropFilter: 'var(--dsw-menu-backdrop-filter, blur(24px))',
        WebkitBackdropFilter: 'var(--dsw-menu-backdrop-filter, blur(24px))',
        color: 'var(--dsw-alias-label-primary, #1f2329)',
        border: '1px solid var(--dsw-alias-border-l2, rgba(128,128,128,.25))',
        borderRadius: 'var(--dsw-radius-panel, 14px)',
        boxShadow: 'var(--dsw-elevation-panel, 0 12px 32px rgba(0,0,0,.18))',
        fontFamily: FONT,
        textAlign: 'left',
        boxSizing: 'border-box',
      },
      header: {
        padding: '14px 16px 10px',
        borderBottom: '1px solid var(--dsw-alias-border-l1, rgba(128,128,128,.14))',
      },
      titleRow: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
      title: { fontSize: 14, fontWeight: 600, lineHeight: '20px', color: 'var(--dsw-alias-label-primary, #1f2329)' },
      subtitle: {
        marginTop: 6,
        fontSize: 12,
        lineHeight: '18px',
        color: 'var(--dsw-alias-label-secondary, #6b7280)',
      },
      scope: {
        display: 'flex',
        alignItems: 'center',
        gap: 4,
        marginTop: 6,
        minWidth: 0,
        fontSize: 12,
        lineHeight: '18px',
      },
      scopeLabel: { flex: 'none', color: 'var(--dsw-alias-label-secondary, #6b7280)' },
      scopeName: {
        minWidth: 0,
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap',
        fontWeight: 500,
        color: 'var(--dsw-alias-label-primary, #1f2329)',
      },
      scopeWarning: {
        margin: '8px 8px 0',
        padding: '7px 9px',
        borderRadius: 8,
        fontSize: 12,
        lineHeight: '18px',
        color: 'var(--dsw-alias-state-warning-primary, #9a6700)',
        background: 'var(--dsw-alias-interactive-bg-hover, rgba(128,128,128,.10))',
      },
      link: {
        padding: 0,
        border: 'none',
        background: 'transparent',
        color: 'var(--dsw-alias-state-business-primary, #3370ff)',
        fontSize: 12,
        lineHeight: '18px',
        cursor: 'pointer',
        fontFamily: FONT,
      },
      list: { overflowY: 'auto', padding: '6px 8px 8px', flex: 1, minHeight: 0 },
      row: { padding: '6px 6px', borderRadius: 10 },
      rowMain: { display: 'flex', alignItems: 'flex-start', gap: 12 },
      rowText: { flex: 1, minWidth: 0 },
      labelLine: { display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 6, minHeight: 22 },
      label: { fontSize: 13, fontWeight: 500, lineHeight: '20px', color: 'var(--dsw-alias-label-primary, #1f2329)' },
      badge: {
        display: 'inline-block',
        padding: '0 6px',
        height: 18,
        lineHeight: '18px',
        borderRadius: 999,
        border: '1px solid var(--dsw-alias-border-l2, rgba(128,128,128,.25))',
        fontSize: 11,
        color: 'var(--dsw-alias-label-secondary, #6b7280)',
        whiteSpace: 'nowrap',
      },
      badgeAccent: {
        display: 'inline-block',
        padding: '0 6px',
        height: 18,
        lineHeight: '18px',
        borderRadius: 999,
        fontSize: 11,
        color: 'var(--dsw-alias-state-business-primary, #3370ff)',
        background: 'var(--dsw-alias-interactive-bg-hover, rgba(128,128,128,.12))',
        whiteSpace: 'nowrap',
      },
      meta: {
        marginTop: 2,
        fontSize: 11,
        lineHeight: '16px',
        color: 'var(--dsw-alias-label-caption, var(--dsw-alias-label-tertiary, #8a8f98))',
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap',
      },
      toolsToggle: {
        marginTop: 3,
        padding: 0,
        border: 'none',
        background: 'transparent',
        color: 'var(--dsw-alias-label-tertiary, #8a8f98)',
        fontSize: 11,
        lineHeight: '16px',
        cursor: 'pointer',
        fontFamily: FONT,
      },
      toolNames: {
        marginTop: 6,
        display: 'flex',
        flexWrap: 'wrap',
        gap: 4,
        maxHeight: 116,
        overflowY: 'auto',
      },
      toolName: {
        fontSize: 11,
        lineHeight: '18px',
        padding: '0 5px',
        borderRadius: 5,
        color: 'var(--dsw-alias-label-secondary, #6b7280)',
        background: 'var(--dsw-alias-interactive-bg-hover, rgba(128,128,128,.10))',
        maxWidth: '100%',
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap',
      },
      footer: {
        padding: '9px 16px 11px',
        borderTop: '1px solid var(--dsw-alias-border-l1, rgba(128,128,128,.14))',
        fontSize: 11,
        lineHeight: '17px',
        color: 'var(--dsw-alias-label-tertiary, #8a8f98)',
      },
      error: {
        margin: '0 8px 8px',
        padding: '7px 9px',
        borderRadius: 8,
        fontSize: 12,
        lineHeight: '18px',
        color: 'var(--dsw-alias-state-error-primary, #d93025)',
        background: 'var(--dsw-alias-interactive-bg-hover, rgba(128,128,128,.10))',
        wordBreak: 'break-word',
      },
      empty: {
        padding: '22px 14px',
        textAlign: 'center',
        fontSize: 12,
        lineHeight: '19px',
        color: 'var(--dsw-alias-label-tertiary, #8a8f98)',
      },
    }

    function SlidersIcon() {
      return h(
        'svg',
        { width: 14, height: 14, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', 'aria-hidden': true },
        h('line', { x1: 4, y1: 6, x2: 20, y2: 6 }),
        h('circle', { cx: 9, cy: 6, r: 2.2, fill: 'var(--dsw-specific-menu, #ffffff)' }),
        h('line', { x1: 4, y1: 12, x2: 20, y2: 12 }),
        h('circle', { cx: 15, cy: 12, r: 2.2, fill: 'var(--dsw-specific-menu, #ffffff)' }),
        h('line', { x1: 4, y1: 18, x2: 20, y2: 18 }),
        h('circle', { cx: 8, cy: 18, r: 2.2, fill: 'var(--dsw-specific-menu, #ffffff)' }),
      )
    }

    function Toggle(props) {
      const { checked, disabled, busy, label, onToggle } = props
      return h(
        'button',
        {
          type: 'button',
          role: 'switch',
          'aria-checked': checked ? 'true' : 'false',
          'aria-label': label,
          'aria-busy': busy ? 'true' : undefined,
          title: label,
          disabled: disabled || busy,
          onClick: onToggle,
          style: {
            flex: 'none',
            position: 'relative',
            width: 36,
            height: 20,
            marginTop: 1,
            padding: 2,
            border: 'none',
            borderRadius: 999,
            cursor: disabled || busy ? 'not-allowed' : 'pointer',
            opacity: disabled ? 0.5 : 1,
            background: checked
              ? 'var(--dsw-alias-state-business-primary, #3370ff)'
              : 'var(--dsw-alias-border-l3, rgba(128,128,128,.45))',
            transition: 'background .16s ease, opacity .16s ease',
            boxSizing: 'border-box',
          },
        },
        h('span', {
          'aria-hidden': true,
          style: {
            display: 'block',
            width: 16,
            height: 16,
            borderRadius: '50%',
            background: '#ffffff',
            boxShadow: '0 1px 2px rgba(0,0,0,.25)',
            transform: checked ? 'translateX(16px)' : 'translateX(0)',
            transition: 'transform .16s ease',
          },
        }),
      )
    }

    function GroupRow(props) {
      const { group, busy, expanded, canToggle, onExpand, onToggle } = props
      const locked = Boolean(group.locked || group.pinned)
      const checked = locked || !group.hidden
      const badges = []
      if (group.locked) badges.push(h('span', { key: 'locked', style: css.badge }, '核心 · 始终开启'))
      else if (group.pinned) badges.push(h('span', { key: 'pinned', style: css.badge }, '固定加载'))
      if (group.hidden && group.activated) badges.push(h('span', { key: 'activated', style: css.badgeAccent }, '仅本会话已激活'))
      else if (group.hidden && group.activeHidden) badges.push(h('span', { key: 'off', style: css.badge }, '本工作区关闭'))
      else if (!group.hidden && !locked) badges.push(h('span', { key: 'on', style: css.badge }, '本工作区加载'))

      const labelText = locked
        ? `${group.label}：核心工具组，始终开启`
        : group.pinned
          ? `${group.label}：已在配置里固定加载`
          : !canToggle
            ? `无法修改 ${group.label}：尚未识别当前工作区`
            : group.hidden && group.activated
              ? `开启 ${group.label} 的工作区默认加载（同时结束本会话的临时激活）`
              : group.hidden
                ? `开启 ${group.label} 的工作区默认加载`
                : `关闭 ${group.label}（本工作区默认不加载）`

      return h(
        'div',
        { style: css.row },
        h(
          'div',
          { style: css.rowMain },
          h(
            'div',
            { style: css.rowText },
            h(
              'div',
              { style: css.labelLine },
              h('span', { style: css.label }, group.label),
              badges,
            ),
            h(
              'div',
              { style: css.meta, title: `${group.key} · ${group.toolCount} 个工具 · 约 ${group.tokens} tokens` },
              `${group.key} · ${group.toolCount} 个工具 · ≈${group.tokens} tokens`,
            ),
            group.toolCount > 0
              ? h(
                  'button',
                  {
                    type: 'button',
                    style: css.toolsToggle,
                    'aria-expanded': expanded ? 'true' : 'false',
                    onClick: onExpand,
                  },
                  expanded ? '收起工具 ▴' : `查看 ${group.toolCount} 个工具 ▾`,
                )
              : null,
            expanded
              ? h(
                  'div',
                  { style: css.toolNames },
                  (group.tools || []).map((name) => h('span', { key: name, style: css.toolName, title: name }, name)),
                  group.toolCount > (group.tools || []).length
                    ? h('span', { style: css.toolName }, `… 另有 ${group.toolCount - group.tools.length} 个`)
                    : null,
                )
              : null,
          ),
          h(Toggle, {
            checked,
            disabled: locked || !canToggle,
            busy,
            label: labelText,
            onToggle: () => onToggle(group.key, !checked),
          }),
        ),
      )
    }

    function ToolDock(props) {
      const sessionId = String(props.sessionId || '')
      const [open, setOpen] = useState(false)
      const [snap, setSnap] = useState(null)
      const [error, setError] = useState('')
      const [loading, setLoading] = useState(false)
      const [pendingKey, setPendingKey] = useState('')
      const [expandedKey, setExpandedKey] = useState('')
      const [pos, setPos] = useState(null)
      const btnRef = useRef(null)
      const panelRef = useRef(null)
      const seqRef = useRef(0)
      const openRef = useRef(false)
      openRef.current = open

      const load = useCallback(async () => {
        if (!sessionId) return
        const seq = ++seqRef.current
        setLoading(true)
        try {
          const res = await fetch(`${API}state?sessionId=${encodeURIComponent(sessionId)}`, {
            method: 'GET',
            credentials: 'same-origin',
            cache: 'no-store',
          })
          const data = await res.json().catch(() => ({}))
          if (seq !== seqRef.current) return
          if (!res.ok || data.ok === false) throw new Error(data.error || `请求失败（HTTP ${res.status}）`)
          setSnap(data)
          setError('')
        } catch (err) {
          if (seq !== seqRef.current) return
          setError(String((err && err.message) || err || '读取工具清单失败'))
        } finally {
          if (seq === seqRef.current) setLoading(false)
        }
      }, [sessionId])

      const toggle = useCallback(
        async (group, enable) => {
          if (!sessionId || pendingKey) return
          setPendingKey(group)
          setError('')
          try {
            const res = await fetch(`${API}toggle`, {
              method: 'POST',
              credentials: 'same-origin',
              cache: 'no-store',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ sessionId, group, enable }),
            })
            const data = await res.json().catch(() => ({}))
            if (!res.ok || data.ok === false) throw new Error(data.error || `保存失败（HTTP ${res.status}）`)
            seqRef.current += 1
            setSnap(data)
            setError('')
            setLoading(false)
          } catch (err) {
            setError(String((err && err.message) || err || '保存失败'))
            load()
          } finally {
            setPendingKey('')
          }
        },
        [sessionId, pendingKey, load],
      )

      // A different session gets its own snapshot, so close and start fresh.
      useEffect(() => {
        setOpen(false)
        setSnap(null)
        setExpandedKey('')
        setError('')
        setLoading(false)
      }, [sessionId])

      const updatePos = useCallback(() => {
        const el = btnRef.current
        if (!el || typeof window === 'undefined') return
        const rect = el.getBoundingClientRect()
        const width = Math.min(392, Math.max(260, window.innerWidth - 24))
        const right = Math.max(12, Math.min(window.innerWidth - width - 12, window.innerWidth - rect.right))
        setPos({
          right: Math.round(right),
          bottom: Math.round(Math.max(12, window.innerHeight - rect.top + 8)),
          width: Math.round(width),
          maxHeight: Math.round(Math.max(220, Math.min(540, rect.top - 24))),
        })
      }, [])

      // While open: position, outside click / Escape, latest snapshot polling.
      useEffect(() => {
        if (!open) return undefined
        updatePos()
        load()
        const timer = setInterval(() => {
          if (openRef.current) load()
        }, 3500)
        const onDown = (event) => {
          const target = event.target
          if (panelRef.current && target instanceof Node && panelRef.current.contains(target)) return
          if (btnRef.current && target instanceof Node && btnRef.current.contains(target)) return
          setOpen(false)
        }
        const onKey = (event) => {
          if (event.key === 'Escape') {
            setOpen(false)
            btnRef.current?.focus?.()
          }
        }
        document.addEventListener('mousedown', onDown, true)
        document.addEventListener('keydown', onKey)
        window.addEventListener('resize', updatePos)
        window.addEventListener('scroll', updatePos, true)
        return () => {
          clearInterval(timer)
          document.removeEventListener('mousedown', onDown, true)
          document.removeEventListener('keydown', onKey)
          window.removeEventListener('resize', updatePos)
          window.removeEventListener('scroll', updatePos, true)
        }
      }, [open, load, updatePos])

      const hiddenCount = Number(snap?.hiddenCount) || 0
      const groups = snap?.groups || []
      const ready = Boolean(snap?.ready)
      const workspace = snap?.workspace || null
      const canSave = Boolean(workspace)
      const activeAccent = hiddenCount > 0
      const buttonTitle = workspace
        ? `选择工作区「${workspace.name}」默认启用或隐藏哪些工具组`
        : '选择当前工作区启用或隐藏哪些工具组'

      const button = h(
        'button',
        {
          ref: btnRef,
          type: 'button',
          'aria-haspopup': 'dialog',
          'aria-expanded': open ? 'true' : 'false',
          'aria-label': activeAccent
            ? `工具开关，本工作区已隐藏 ${hiddenCount} 组工具`
            : '工具开关，选择当前工作区启用或隐藏哪些工具组',
          title: buttonTitle,
          disabled: !sessionId,
          onClick: () => {
            if (!open) setExpandedKey('')
            setOpen((value) => !value)
          },
          style: {
            ...css.button,
            color: activeAccent ? 'var(--dsw-alias-state-business-primary, #3370ff)' : css.button.color,
            borderColor: activeAccent
              ? 'var(--dsw-alias-state-business-primary, #3370ff)'
              : css.button.border,
            background: open ? 'var(--dsw-alias-interactive-bg-hover, rgba(128,128,128,.12))' : 'transparent',
            opacity: sessionId ? 1 : 0.5,
          },
        },
        h(SlidersIcon),
        h('span', null, hiddenCount > 0 ? `工具开关 · 已关 ${hiddenCount} 组` : '工具开关'),
      )

      const body = []
      if (error) {
        body.push(h('div', { key: 'error', role: 'alert', style: css.error }, error))
      }
      if (!snap && loading) {
        body.push(h('div', { key: 'loading', style: css.empty }, '正在读取工具清单…'))
      } else if (!snap && !loading && error) {
        body.push(
          h(
            'div',
            { key: 'retry', style: css.empty },
            '暂时无法连接工具加载器。',
            h('br'),
            h('button', { type: 'button', style: { ...css.link, marginTop: 6 }, onClick: () => load() }, '重试'),
          ),
        )
      } else if (snap && !ready) {
        body.push(
          h(
            'div',
            { key: 'not-ready', style: css.empty },
            '正在读取本会话的工具清单…',
            h('br'),
            '工具挂载完成后会自动显示。',
          ),
        )
      } else if (ready && !groups.length) {
        body.push(h('div', { key: 'none', style: css.empty }, '当前会话没有可管理的工具组。'))
      } else {
        if (!canSave) {
          body.push(
            h(
              'div',
              { key: 'scope-missing', role: 'alert', style: css.scopeWarning },
              '尚未识别当前会话的工作区，暂时不能保存选择。',
            ),
          )
        }
        body.push(
          h(
            'div',
            { key: 'list', style: css.list, role: 'group', 'aria-label': '工具组开关' },
            groups.map((group) =>
              h(GroupRow, {
                key: group.key,
                group,
                busy: pendingKey === group.key,
                expanded: expandedKey === group.key,
                canToggle: canSave,
                onExpand: () => setExpandedKey((value) => (value === group.key ? '' : group.key)),
                onToggle: toggle,
              }),
            ),
          ),
        )
      }

      const popover =
        open && pos
          ? createPortal(
              h(
                'div',
                {
                  ref: panelRef,
                  role: 'dialog',
                  'aria-label': '工具开关：选择当前工作区默认加载哪些工具组',
                  'aria-modal': 'false',
                  style: { ...css.panel, right: pos.right, bottom: pos.bottom, width: pos.width, maxHeight: pos.maxHeight },
                },
                h(
                  'div',
                  { style: css.header },
                  h(
                    'div',
                    { style: css.titleRow },
                    h('div', { style: css.title }, '工具按需加载'),
                    h(
                      'button',
                      {
                        type: 'button',
                        style: { ...css.link, opacity: loading ? 0.55 : 1, cursor: loading ? 'default' : 'pointer' },
                        disabled: loading,
                        onClick: () => load(),
                      },
                      loading ? '刷新中…' : '刷新',
                    ),
                  ),
                  h(
                    'div',
                    { style: css.subtitle },
                    ready
                      ? snap.preview
                        ? `${canSave ? '已先保存到当前工作区，开始对话时生效' : '尚未识别工作区，当前仅为预览'} · 预览 ${snap.visibleTools}/${snap.totalTools} 个工具 · 已关 ${hiddenCount} 组`
                        : `本会话可见 ${snap.visibleTools}/${snap.totalTools} 个工具 · 本工作区已关闭 ${hiddenCount} 组`
                      : '连接工具加载器中…',
                  ),
                  workspace
                    ? h(
                        'div',
                        { style: css.scope, title: workspace.path },
                        h('span', { style: css.scopeLabel }, '保存范围：'),
                        h('span', { style: css.scopeName }, `工作区「${workspace.name}」`),
                      )
                    : null,
                ),
                body,
                h(
                  'div',
                  { style: css.footer },
                  '设置按工作区分别保存在本机，同一工作区的其他会话会沿用，不会影响其他工作区。关闭的组仍可由模型搜索并按需激活；临时激活仅对当前会话生效。核心工具组始终开启。',
                ),
              ),
              document.body,
            )
          : null

      return h(
        React.Fragment,
        null,
        h(
          'div',
          { style: { display: 'inline-flex', alignItems: 'center', flex: 'none', minWidth: 0 } },
          button,
        ),
        popover,
      )
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        ctx.slots.inject('conversation.input.left', () =>
          ctx.slots.register(
            {
              name: 'conversation.input.left',
              id: 'tool-lazy-hub',
              order: 10,
              label: '工具开关',
            },
            ToolDock,
          ),
        )
      },
    }
  },
})
