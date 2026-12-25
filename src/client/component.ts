import { DONE_TOAST_MS, MAX_DRAFT_CHARS } from '../shared/protocol.ts'
import { createIcons } from './icons.ts'
import type {
  CallRpc,
  InputActionsLike,
  InputHook,
  InputStateLike,
  PortalFunction,
  ReactLike,
  ReactNode,
  SlotProps,
} from './types.ts'

const PANEL_ID = 'dsh-prompt-optimizer-panel'
const IDLE: UIState = { kind: 'idle' }

type UIState =
  | { kind: 'idle' }
  | { kind: 'running' }
  | { kind: 'review'; prompt: string; originDraft: string; originRev: unknown; seq: number }
  | { kind: 'error'; message: string }
  | { kind: 'done'; seq: number }

interface PanelPosition {
  left: number
  top: number
}

interface ComponentDeps {
  callRpc: CallRpc
  portalIntoBody: PortalFunction
}

function readNoInput(): undefined {
  return undefined
}

export function createPromptOptimizer(React: ReactLike, deps: ComponentDeps) {
  const h = React.createElement
  const { useCallback, useEffect, useLayoutEffect, useRef, useState } = React
  const { SparkleIcon, CheckIcon, CloseIcon } = createIcons(React)
  const { callRpc, portalIntoBody } = deps

  return function PromptOptimizer(props: SlotProps): ReactNode {
    const { sessionId, useInput, inputActions } = props
    const readInput = typeof useInput === 'function' ? useInput : readNoInput
    const input = readInput((state) => state)

    const inputRef = useRef<InputStateLike | undefined>(input)
    inputRef.current = input
    const actionsRef = useRef<InputActionsLike | undefined>(inputActions)
    actionsRef.current = inputActions
    const aliveRef = useRef(true)
    const requestRef = useRef(0)
    const abortRef = useRef<AbortController | null>(null)
    const wrapperRef = useRef<HTMLElement | null>(null)
    const buttonRef = useRef<HTMLButtonElement | null>(null)
    const panelRef = useRef<HTMLElement | null>(null)
    const [state, setState] = useState<UIState>(IDLE)
    const [panelPos, setPanelPos] = useState<PanelPosition | null>(null)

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
      (refocus?: boolean) => {
        setState((prev) =>
          prev.kind === 'review' || prev.kind === 'error' || prev.kind === 'done' ? IDLE : prev
        )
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
        .then(() =>
          callRpc('optimize', { sessionId, draft }, controller ? controller.signal : undefined)
        )
        .then((result) => {
          if (!aliveRef.current || requestRef.current !== seq) return
          if (abortRef.current === controller) abortRef.current = null
          const res = result as
            | { ok?: unknown; error?: { message?: unknown }; value?: { prompt?: unknown } }
            | null
            | undefined
          if (!res || res.ok !== true) {
            const message =
              res && res.error && typeof res.error.message === 'string'
                ? res.error.message
                : '优化失败，请稍后重试'
            setState({ kind: 'error', message })
            return
          }
          const prompt =
            res.value && typeof res.value.prompt === 'string' ? res.value.prompt.trim() : ''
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
          const hasReferences =
            Array.isArray(latest.occurrences) && latest.occurrences.length > 0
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

    const panelOpen =
      state.kind === 'review' || state.kind === 'error' || state.kind === 'done'

    // Keep the portaled panel clamped inside the viewport, flipping above when needed.
    useLayoutEffect(() => {
      if (!panelOpen) {
        setPanelPos(null)
        return undefined
      }
      const update = (): void => {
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
        setPanelPos((prev) =>
          prev && prev.left === next.left && prev.top === next.top ? prev : next
        )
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
      const onPointerDown = (event: PointerEvent): void => {
        const target = event.target
        if (!(target instanceof Node)) return
        if (wrapperRef.current && wrapperRef.current.contains(target)) return
        if (panelRef.current && panelRef.current.contains(target)) return
        setState((prev) =>
          prev.kind === 'review' || prev.kind === 'error' || prev.kind === 'done' ? IDLE : prev
        )
      }
      const onKeyDown = (event: KeyboardEvent): void => {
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

    let panel: ReactNode = null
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
        h(
          'div',
          { className: 'dsh-po-head' },
          h('span', { className: 'dsh-po-title' }, '优化未完成'),
          closeButton
        ),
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
      const notices: string[] = []
      if (changed) notices.push('输入框内容在优化期间有变化，替换会覆盖当前输入。')
      if (input.phase !== 'plain') notices.push('输入框正在提交消息，请等待发送完成后再替换。')
      if (hasReferences) notices.push('替换后会移除输入框中的引用或指令片段。')
      const notice =
        notices.length > 0 ? notices.join(' ') : '确认后将用优化结果替换输入框内容。'
      const replaceDisabled = input.phase !== 'plain'
      const replaceTitle = replaceDisabled
        ? '输入框正在提交消息，请稍后再替换'
        : '替换输入框中的提示词'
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
        h(
          'div',
          { className: 'dsh-po-head' },
          h('span', { className: 'dsh-po-title' }, '优化后的提示词'),
          closeButton
        ),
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
        busy
          ? h('span', { className: 'dsh-po-spin', 'aria-hidden': 'true' })
          : h(SparkleIcon, null),
        h('span', { className: 'dsh-po-btn-text' }, '优化')
      ),
      panel ? portalIntoBody(panel) : null
    )
  }
}
