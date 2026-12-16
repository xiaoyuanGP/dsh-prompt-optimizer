/**
 * dsh-prompt-optimizer — Client half.
 *
 * Adds a compact "优化" button to the conversation composer's right slot
 * (`conversation.input.right`, session scope). It sends the current draft and
 * session id to the Host half, which optimizes it with the model selected for
 * that conversation. Results replace the draft only when the draft is still
 * unchanged; otherwise a preview popover asks for confirmation.
 *
 * The popover portals to document.body and is positioned from the button rect
 * because the docked composer clips fixed overlays kept inside it.
 */
window.__ModuleLoader__.load({
  id: 'dsh-prompt-optimizer',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useCallback, useEffect, useLayoutEffect, useRef, useState } = React

    const STYLE_ID = 'dsh-prompt-optimizer-style'
    const PANEL_ID = 'dsh-prompt-optimizer-panel'
    const MAX_DRAFT_CHARS = 8000
    const RPC_PREFIX = '/prompt-optimizer'
    const DONE_TOAST_MS = 2800
    const IDLE = { kind: 'idle' }

    let createPortal = null
    let portalResolved = false
    const portalIntoBody = (node) => {
      if (typeof document === 'undefined' || !document.body) return node
      if (!portalResolved) {
        portalResolved = true
        try {
          const reactDom = require('react-dom')
          createPortal = typeof reactDom?.createPortal === 'function' ? reactDom.createPortal : null
        } catch {
          createPortal = null
        }
      }
      return createPortal === null ? node : createPortal(node, document.body)
    }

    // HTTP fallback used only when the Connection service does not expose rpc.call.
    let callRpc = async (endpoint, payload, signal) => {
      const rpcId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
      const response = await fetch(`${RPC_PREFIX}/${endpoint}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ type: 'client-request', rpcId, method: endpoint, payload }),
        signal,
      })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      const body = await response.json()
      if (body?.type !== 'server-response' || body.rpcId !== rpcId) throw new Error('宿主响应与请求不匹配')
      return body.result
    }

    const CSS_TEXT = `
.dsh-po {
  position: relative;
  display: inline-flex;
  align-items: center;
  flex: none;
}
.dsh-po-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  height: 28px;
  padding: 0 10px 0 8px;
  box-sizing: border-box;
  border: 0;
  border-radius: 999px;
  background: var(--dsw-specific-selector, rgba(127, 127, 127, 0.14));
  color: var(--dsw-alias-label-primary, CanvasText);
  font-family: inherit;
  font-size: 13px;
  font-weight: 500;
  line-height: 20px;
  white-space: nowrap;
  cursor: pointer;
  user-select: none;
  transition: background-color 120ms ease, opacity 120ms ease;
}
.dsh-po-btn:hover:not(:disabled) {
  background: var(--dsw-alias-interactive-bg-hover-solid, rgba(127, 127, 127, 0.24));
}
.dsh-po-btn:active:not(:disabled) {
  background: var(--dsw-alias-interactive-bg-hover-solid, rgba(127, 127, 127, 0.28));
}
.dsh-po-btn:disabled {
  opacity: 0.45;
  cursor: default;
}
.dsh-po-btn:focus-visible {
  outline: 2px solid var(--dsw-alias-button-info-fill, #4d6bfe);
  outline-offset: 2px;
}
.dsh-po-btn-text {
  display: inline-block;
}
.dsh-po-icon {
  display: block;
  flex: none;
}
.dsh-po-spin {
  display: block;
  flex: none;
  width: 12px;
  height: 12px;
  box-sizing: border-box;
  border-radius: 50%;
  border: 1.5px solid currentColor;
  border-top-color: transparent;
  animation: dsh-po-rotate 0.8s linear infinite;
}
@keyframes dsh-po-rotate {
  to { transform: rotate(360deg); }
}
.dsh-po-panel {
  position: fixed;
  z-index: 1100;
  box-sizing: border-box;
  width: min(340px, calc(100vw - 16px));
  max-height: calc(100dvh - 16px);
  overflow-y: auto;
  padding: 12px;
  border: 0;
  border-radius: var(--dsw-radius-lg, 12px);
  background: var(--dsw-specific-menu, Canvas);
  backdrop-filter: var(--dsw-menu-backdrop-filter);
  --dsw-elevation-stroke-color: var(--dsw-alias-border-l1, rgba(127, 127, 127, 0.22));
  box-shadow: var(--dsw-elevation-prominent, 0 12px 32px rgba(0, 0, 0, 0.18));
  color: var(--dsw-alias-label-primary, CanvasText);
  font-size: 12px;
  line-height: 18px;
  text-align: left;
  cursor: default;
}
.dsh-po-toast {
  display: flex;
  align-items: center;
  gap: 6px;
  width: auto;
  max-width: min(320px, calc(100vw - 16px));
  padding: 8px 12px;
}
.dsh-po-toast-text {
  color: var(--dsw-alias-label-secondary, CanvasText);
  white-space: nowrap;
}
.dsh-po-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 6px;
}
.dsh-po-title {
  font-size: 13px;
  font-weight: 600;
  line-height: 20px;
  color: var(--dsw-alias-label-primary, CanvasText);
}
.dsh-po-close {
  display: grid;
  place-items: center;
  flex: none;
  width: 24px;
  height: 24px;
  padding: 0;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: var(--dsw-alias-label-secondary, CanvasText);
  cursor: pointer;
}
.dsh-po-close:hover {
  background: var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, 0.12));
  color: var(--dsw-alias-label-primary, CanvasText);
}
.dsh-po-close:focus-visible,
.dsh-po-action:focus-visible,
.dsh-po-preview:focus-visible {
  outline: 2px solid var(--dsw-alias-button-info-fill, #4d6bfe);
  outline-offset: 2px;
}
.dsh-po-hint {
  margin: 0 0 8px;
  color: var(--dsw-alias-label-secondary, CanvasText);
  overflow-wrap: anywhere;
}
.dsh-po-preview {
  max-height: 176px;
  overflow-y: auto;
  overscroll-behavior: contain;
  margin: 0 0 10px;
  padding: 8px 10px;
  box-sizing: border-box;
  border-radius: var(--dsw-radius-sm, 8px);
  background: var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, 0.10));
  color: var(--dsw-alias-label-primary, CanvasText);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  word-break: break-word;
}
.dsh-po-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}
.dsh-po-action {
  height: 28px;
  padding: 0 12px;
  box-sizing: border-box;
  border: 0;
  border-radius: 999px;
  font-family: inherit;
  font-size: 12px;
  font-weight: 500;
  line-height: 20px;
  white-space: nowrap;
  cursor: pointer;
  transition: background-color 120ms ease, opacity 120ms ease;
}
.dsh-po-action--primary {
  background: var(--dsw-alias-button-info-fill, #4d6bfe);
  color: var(--dsw-alias-label-on-color, #ffffff);
}
.dsh-po-action--primary:hover:not(:disabled) {
  background: var(--dsw-alias-button-info-hover, #3c59e6);
}
.dsh-po-action--ghost {
  background: transparent;
  color: var(--dsw-alias-label-secondary, CanvasText);
}
.dsh-po-action--ghost:hover:not(:disabled) {
  background: var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, 0.12));
  color: var(--dsw-alias-label-primary, CanvasText);
}
.dsh-po-action:disabled {
  opacity: 0.45;
  cursor: default;
}
@media (prefers-reduced-motion: reduce) {
  .dsh-po-spin {
    animation-duration: 2.4s;
  }
  .dsh-po-btn,
  .dsh-po-action {
    transition: none;
  }
}
`

    function ensureStyles() {
      if (typeof document === 'undefined') return
      let style = document.getElementById(STYLE_ID)
      if (!style) {
        style = document.createElement('style')
        style.id = STYLE_ID
        style.setAttribute('data-dsh-prompt-optimizer', '')
        document.head.appendChild(style)
      }
      if (style.textContent !== CSS_TEXT) style.textContent = CSS_TEXT
    }

    function readNoInput() {
      return undefined
    }

    function SparkleIcon() {
      return h(
        'svg',
        {
          className: 'dsh-po-icon',
          viewBox: '0 0 16 16',
          width: 14,
          height: 14,
          fill: 'none',
          'aria-hidden': 'true',
          focusable: 'false',
        },
        h('path', {
          d: 'M6.5 1.6l1.15 3.25L10.9 6 7.65 7.15 6.5 10.4 5.35 7.15 2.1 6l3.25-1.15L6.5 1.6z',
          fill: 'currentColor',
        }),
        h('path', {
          d: 'M12 9.4l.65 1.85 1.85.65-1.85.65L12 14.4l-.65-1.85-1.85-.65 1.85-.65L12 9.4z',
          fill: 'currentColor',
          opacity: '0.75',
        })
      )
    }

    function CheckIcon() {
      return h(
        'svg',
        {
          className: 'dsh-po-icon',
          viewBox: '0 0 16 16',
          width: 14,
          height: 14,
          fill: 'none',
          'aria-hidden': 'true',
          focusable: 'false',
        },
        h('path', {
          d: 'M3 8.4l3.1 3.1L13 4.6',
          stroke: 'currentColor',
          strokeWidth: 1.8,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
        })
      )
    }

    function CloseIcon() {
      return h(
        'svg',
        {
          viewBox: '0 0 16 16',
          width: 12,
          height: 12,
          fill: 'none',
          'aria-hidden': 'true',
          focusable: 'false',
        },
        h('path', {
          d: 'M3.5 3.5l9 9M12.5 3.5l-9 9',
          stroke: 'currentColor',
          strokeWidth: 1.6,
          strokeLinecap: 'round',
        })
      )
    }

    function PromptOptimizer(props) {
      const { sessionId, useInput, inputActions } = props
      const readInput = typeof useInput === 'function' ? useInput : readNoInput
      const input = readInput((state) => state)

      const inputRef = useRef(input)
      inputRef.current = input
      const actionsRef = useRef(inputActions)
      actionsRef.current = inputActions
      const aliveRef = useRef(true)
      const requestRef = useRef(0)
      const abortRef = useRef(null)
      const wrapperRef = useRef(null)
      const buttonRef = useRef(null)
      const panelRef = useRef(null)
      const [state, setState] = useState(IDLE)
      const [panelPos, setPanelPos] = useState(null)

      useEffect(() => {
        aliveRef.current = true
        return () => {
          aliveRef.current = false
          requestRef.current += 1
          if (abortRef.current) {
            abortRef.current.abort()
            abortRef.current = null
          }
        }
      }, [])

      // A new session in the same mounted slot invalidates any in-flight request.
      useEffect(() => {
        requestRef.current += 1
        if (abortRef.current) {
          abortRef.current.abort()
          abortRef.current = null
        }
        setState(IDLE)
        setPanelPos(null)
      }, [sessionId])

      const focusButton = useCallback(() => {
        const button = buttonRef.current
        if (!button || typeof button.focus !== 'function') return
        try {
          button.focus({ preventScroll: true })
        } catch {
          button.focus()
        }
      }, [])

      const dismiss = useCallback(
        (refocus) => {
          setState((prev) => (prev.kind === 'review' || prev.kind === 'error' || prev.kind === 'done' ? IDLE : prev))
          if (refocus) focusButton()
        },
        [focusButton]
      )

      const handleOptimize = useCallback(() => {
        const current = inputRef.current
        const actions = actionsRef.current
        if (!sessionId || !current || !actions) return
        if (current.phase !== 'plain') return
        const raw = typeof current.draft === 'string' ? current.draft : ''
        const draft = raw.trim()
        if (!draft || draft.length > MAX_DRAFT_CHARS) return
        const seq = requestRef.current + 1
        requestRef.current = seq
        if (abortRef.current) abortRef.current.abort()
        const controller = typeof AbortController === 'function' ? new AbortController() : null
        abortRef.current = controller
        setPanelPos(null)
        setState({ kind: 'running' })
        focusButton()
        Promise.resolve()
          .then(() => callRpc('optimize', { sessionId, draft }, controller ? controller.signal : undefined))
          .then((result) => {
            if (!aliveRef.current || requestRef.current !== seq) return
            if (abortRef.current === controller) abortRef.current = null
            if (!result || result.ok !== true) {
              const message =
                result && result.error && typeof result.error.message === 'string'
                  ? result.error.message
                  : '优化失败，请稍后重试'
              setState({ kind: 'error', message })
              return
            }
            const prompt = result.value && typeof result.value.prompt === 'string' ? result.value.prompt.trim() : ''
            if (!prompt) {
              setState({ kind: 'error', message: '模型没有返回可用的优化结果，请重试' })
              return
            }
            const latest = inputRef.current
            const latestActions = actionsRef.current
            if (!latest || !latestActions) {
              setState({ kind: 'error', message: '当前会话已关闭' })
              return
            }
            const unchanged = latest.draft === raw && latest.draftRev === current.draftRev
            const hasReferences = Array.isArray(latest.occurrences) && latest.occurrences.length > 0
            if (unchanged && latest.phase === 'plain' && !hasReferences) {
              try {
                latestActions.setDraft(prompt)
              } catch {
                setState({ kind: 'error', message: '替换输入框内容失败，请重试' })
                return
              }
              setState({ kind: 'done', seq })
              return
            }
            setState({
              kind: 'review',
              prompt,
              originDraft: raw,
              originRev: current.draftRev,
              seq,
            })
          })
          .catch(() => {
            if (!aliveRef.current || requestRef.current !== seq) return
            if (abortRef.current === controller) abortRef.current = null
            setState({ kind: 'error', message: '优化请求失败，请检查连接后重试' })
          })
      }, [sessionId, focusButton])

      const applyReview = useCallback(() => {
        if (state.kind !== 'review') return
        const latest = inputRef.current
        const actions = actionsRef.current
        if (!latest || !actions) {
          setState({ kind: 'error', message: '当前会话已关闭' })
          return
        }
        if (latest.phase !== 'plain') {
          setState((prev) => (prev.kind === 'review' ? { ...prev, blocked: true } : prev))
          return
        }
        try {
          actions.setDraft(state.prompt)
        } catch {
          setState({ kind: 'error', message: '替换输入框内容失败，请重试' })
          return
        }
        setState({ kind: 'done', seq: state.seq })
        focusButton()
      }, [state, focusButton])

      const draft = input && typeof input.draft === 'string' ? input.draft : ''
      const trimmed = draft.trim()
      const tooLong = trimmed.length > MAX_DRAFT_CHARS
      const busy = state.kind === 'running'
      const phaseReady = !!input && input.phase === 'plain'
      const disabled = busy || !trimmed || tooLong || !phaseReady
      let buttonTitle = '用当前会话已选的主智能体模型优化提示词'
      if (busy) buttonTitle = '正在优化提示词…'
      else if (!trimmed) buttonTitle = '先输入提示词，再点击优化'
      else if (!phaseReady) buttonTitle = '输入框正在提交消息，暂不可优化'
      else if (tooLong) buttonTitle = `提示词过长，请控制在 ${MAX_DRAFT_CHARS} 字符以内`

      const panelOpen = state.kind === 'review' || state.kind === 'error' || state.kind === 'done'

      // Keep the portaled panel clamped inside the viewport, flipping above when needed.
      useLayoutEffect(() => {
        if (!panelOpen) {
          setPanelPos(null)
          return undefined
        }
        const update = () => {
          const anchor = wrapperRef.current
          const panel = panelRef.current
          if (!anchor || !panel) return
          const rect = anchor.getBoundingClientRect()
          const width = panel.offsetWidth
          const height = panel.offsetHeight
          const margin = 8
          const gap = 8
          const viewportW = window.innerWidth
          const viewportH = window.innerHeight
          let left = rect.right - width
          left = Math.max(margin, Math.min(left, Math.max(margin, viewportW - width - margin)))
          let top = rect.bottom + gap
          if (top + height > viewportH - margin) {
            const above = rect.top - height - gap
            top = above >= margin ? above : Math.max(margin, viewportH - height - margin)
          }
          const next = { left: Math.round(left), top: Math.round(top) }
          setPanelPos((prev) => (prev && prev.left === next.left && prev.top === next.top ? prev : next))
        }
        update()
        window.addEventListener('resize', update)
        window.addEventListener('scroll', update, true)
        return () => {
          window.removeEventListener('resize', update)
          window.removeEventListener('scroll', update, true)
        }
      }, [panelOpen, state, input?.draft, input?.phase, input?.occurrences?.length])

      // Outside click / Escape closes transient panels; the request keeps running and
      // its result is presented again when it completes.
      useEffect(() => {
        if (!panelOpen) return undefined
        const onPointerDown = (event) => {
          const target = event.target
          if (!(target instanceof Node)) return
          if (wrapperRef.current && wrapperRef.current.contains(target)) return
          if (panelRef.current && panelRef.current.contains(target)) return
          setState((prev) => (prev.kind === 'review' || prev.kind === 'error' || prev.kind === 'done' ? IDLE : prev))
        }
        const onKeyDown = (event) => {
          if (event.key !== 'Escape') return
          setState((prev) => {
            if (prev.kind === 'review' || prev.kind === 'error' || prev.kind === 'done') return IDLE
            return prev
          })
          focusButton()
        }
        document.addEventListener('pointerdown', onPointerDown, true)
        document.addEventListener('keydown', onKeyDown)
        return () => {
          document.removeEventListener('pointerdown', onPointerDown, true)
          document.removeEventListener('keydown', onKeyDown)
        }
      }, [panelOpen, focusButton])

      // Auto-dismiss the success toast; only the toast created by this result is closed.
      useEffect(() => {
        if (state.kind !== 'done') return undefined
        const seq = state.seq
        const timer = setTimeout(() => {
          setState((prev) => (prev.kind === 'done' && prev.seq === seq ? IDLE : prev))
        }, DONE_TOAST_MS)
        return () => clearTimeout(timer)
      }, [state])

      if (!sessionId || !input || !inputActions) return null

      const panelStyle = {
        left: panelPos ? `${panelPos.left}px` : '0px',
        top: panelPos ? `${panelPos.top}px` : '0px',
        visibility: panelPos ? 'visible' : 'hidden',
      }

      const closeButton = h(
        'button',
        {
          type: 'button',
          className: 'dsh-po-close',
          'aria-label': '关闭',
          title: '关闭',
          onClick: () => dismiss(true),
        },
        h(CloseIcon, null)
      )

      let panel = null
      if (state.kind === 'done') {
        panel = h(
          'div',
          {
            ref: panelRef,
            id: PANEL_ID,
            className: 'dsh-po-panel dsh-po-toast',
            role: 'status',
            'aria-live': 'polite',
            style: panelStyle,
          },
          h(CheckIcon, null),
          h('span', { className: 'dsh-po-toast-text' }, '已替换为优化后的提示词')
        )
      } else if (state.kind === 'error') {
        const retryDisabled = disabled
        let retryTitle
        if (busy) retryTitle = '正在优化提示词'
        else if (!trimmed) retryTitle = '请先输入提示词'
        else if (!phaseReady) retryTitle = '输入框正在提交消息，请稍后重试'
        else if (tooLong) retryTitle = `提示词过长，请控制在 ${MAX_DRAFT_CHARS} 字符以内`
        panel = h(
          'div',
          {
            ref: panelRef,
            id: PANEL_ID,
            className: 'dsh-po-panel',
            role: 'alert',
            style: panelStyle,
          },
          h('div', { className: 'dsh-po-head' }, h('span', { className: 'dsh-po-title' }, '优化未完成'), closeButton),
          h('p', { className: 'dsh-po-hint' }, state.message),
          h(
            'div',
            { className: 'dsh-po-actions' },
            h(
              'button',
              {
                type: 'button',
                className: 'dsh-po-action dsh-po-action--ghost',
                onClick: () => dismiss(true),
              },
              '关闭'
            ),
            h(
              'button',
              {
                type: 'button',
                className: 'dsh-po-action dsh-po-action--primary',
                onClick: handleOptimize,
                disabled: retryDisabled,
                title: retryTitle,
              },
              '重试'
            )
          )
        )
      } else if (state.kind === 'review') {
        const changed = draft !== state.originDraft || input.draftRev !== state.originRev
        const hasReferences = Array.isArray(input.occurrences) && input.occurrences.length > 0
        const notices = []
        if (changed) notices.push('输入框内容在优化期间有变化，替换会覆盖当前输入。')
        if (input.phase !== 'plain') notices.push('输入框正在提交消息，请等待发送完成后再替换。')
        if (hasReferences) notices.push('替换后会移除输入框中的引用或指令片段。')
        const notice = notices.length > 0 ? notices.join(' ') : '确认后将用优化结果替换输入框内容。'
        const replaceDisabled = input.phase !== 'plain'
        const replaceTitle = replaceDisabled ? '输入框正在提交消息，请稍后再替换' : '替换输入框中的提示词'
        panel = h(
          'div',
          {
            ref: panelRef,
            id: PANEL_ID,
            className: 'dsh-po-panel',
            role: 'dialog',
            'aria-label': '优化后的提示词',
            style: panelStyle,
          },
          h('div', { className: 'dsh-po-head' }, h('span', { className: 'dsh-po-title' }, '优化后的提示词'), closeButton),
          h('p', { className: 'dsh-po-hint' }, notice),
          h(
            'div',
            {
              className: 'dsh-po-preview',
              tabIndex: 0,
              role: 'region',
              'aria-label': '优化结果预览',
              dir: 'auto',
            },
            state.prompt
          ),
          h(
            'div',
            { className: 'dsh-po-actions' },
            h(
              'button',
              {
                type: 'button',
                className: 'dsh-po-action dsh-po-action--ghost',
                onClick: () => dismiss(true),
              },
              '取消'
            ),
            h(
              'button',
              {
                type: 'button',
                className: 'dsh-po-action dsh-po-action--primary',
                onClick: applyReview,
                disabled: replaceDisabled,
                title: replaceTitle,
              },
              '替换输入框'
            )
          )
        )
      }

      return h(
        'span',
        { className: 'dsh-po', ref: wrapperRef },
        h(
          'button',
          {
            ref: buttonRef,
            type: 'button',
            className: 'dsh-po-btn',
            onClick: handleOptimize,
            disabled,
            title: buttonTitle,
            'aria-label': busy ? '正在优化提示词' : '优化提示词',
            'aria-busy': busy ? 'true' : undefined,
            'aria-haspopup': 'dialog',
            'aria-expanded': panelOpen ? 'true' : 'false',
            'aria-controls': panelOpen ? PANEL_ID : undefined,
            'data-state': state.kind,
          },
          busy ? h('span', { className: 'dsh-po-spin', 'aria-hidden': 'true' }) : h(SparkleIcon, null),
          h('span', { className: 'dsh-po-btn-text' }, '优化')
        ),
        panel ? portalIntoBody(panel) : null
      )
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        ensureStyles()
        const connection = ctx.get('connection')
        if (connection && connection.rpc && typeof connection.rpc.call === 'function') {
          callRpc = (endpoint, payload, signal) => connection.rpc.call(RPC_PREFIX, endpoint, payload, signal)
        }
        ctx.slots.inject('conversation.input.right', () =>
          ctx.slots.register(
            {
              name: 'conversation.input.right',
              id: 'prompt-optimizer',
              order: 100,
              label: '提示词优化',
            },
            PromptOptimizer
          )
        )
      },
    }
  },
})
