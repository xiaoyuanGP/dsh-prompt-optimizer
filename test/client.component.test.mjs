import assert from 'node:assert/strict'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { test } from 'node:test'

function createMiniReact() {
  let current = null

  const sameDeps = (a, b) => {
    if (!a || !b || a.length !== b.length) return false
    for (let i = 0; i < a.length; i += 1) if (!Object.is(a[i], b[i])) return false
    return true
  }

  const registerEffect = (fn, deps) => {
    const inst = current
    const index = inst.hookIndex++
    let slot = inst.hooks[index]
    if (!slot) slot = inst.hooks[index] = { kind: 'effect', deps: undefined, cleanup: undefined }
    if (!deps || !sameDeps(slot.deps, deps)) {
      slot.deps = deps
      inst.pendingEffects.push({ index, fn })
    }
  }

  const React = {
    createElement(type, props, ...children) {
      return { type, props: props ?? {}, children: children.flat(Infinity) }
    },
    useState(initial) {
      const inst = current
      const index = inst.hookIndex++
      let slot = inst.hooks[index]
      if (!slot) {
        const value = typeof initial === 'function' ? initial() : initial
        slot = inst.hooks[index] = { kind: 'state', value }
        slot.setter = (action) => {
          const next = typeof action === 'function' ? action(slot.value) : action
          if (!Object.is(slot.value, next)) {
            slot.value = next
            inst.dirty = true
          }
        }
      }
      return [slot.value, slot.setter]
    },
    useRef(initial) {
      const inst = current
      const index = inst.hookIndex++
      let slot = inst.hooks[index]
      if (!slot) slot = inst.hooks[index] = { kind: 'ref', ref: { current: initial } }
      return slot.ref
    },
    useCallback(fn, deps) {
      const inst = current
      const index = inst.hookIndex++
      let slot = inst.hooks[index]
      if (!slot || !sameDeps(slot.deps, deps)) {
        slot = inst.hooks[index] = { kind: 'callback', fn, deps }
      }
      return slot.fn
    },
    useEffect(fn, deps) {
      registerEffect(fn, deps)
    },
    useLayoutEffect(fn, deps) {
      registerEffect(fn, deps)
    },
  }

  function createRenderer(Component, initialProps) {
    const inst = { hooks: [], hookIndex: 0, dirty: false, pendingEffects: [] }
    let props = initialProps
    let tree = null

    function render() {
      let guard = 0
      do {
        inst.dirty = false
        inst.hookIndex = 0
        inst.pendingEffects = []
        current = inst
        tree = Component(props)
        const queue = inst.pendingEffects
        inst.pendingEffects = []
        for (const item of queue) {
          const slot = inst.hooks[item.index]
          if (slot && typeof slot.cleanup === 'function') {
            const cleanup = slot.cleanup
            slot.cleanup = undefined
            cleanup()
          }
          const output = item.fn()
          if (slot && typeof output === 'function') slot.cleanup = output
        }
        if (++guard > 20) throw new Error('render loop did not settle')
      } while (inst.dirty)
      return tree
    }

    function unmount() {
      for (const slot of inst.hooks) {
        if (slot && slot.kind === 'effect' && typeof slot.cleanup === 'function') {
          const cleanup = slot.cleanup
          slot.cleanup = undefined
          cleanup()
        }
      }
    }

    return {
      render,
      unmount,
      get tree() {
        return tree
      },
      setProps(next) {
        props = next
      },
    }
  }

  return { React, createRenderer }
}

function textOf(node) {
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (!node || typeof node !== 'object') return ''
  if (node.__portal) return textOf(node.node)
  return (node.children ?? []).map(textOf).join('')
}

function find(node, predicate) {
  if (!node || typeof node !== 'object') return null
  if (Array.isArray(node)) {
    for (const item of node) {
      const hit = find(item, predicate)
      if (hit) return hit
    }
    return null
  }
  if (node.__portal) return find(node.node, predicate)
  if (predicate(node)) return node
  for (const child of node.children ?? []) {
    const hit = find(child, predicate)
    if (hit) return hit
  }
  return null
}

function findPortal(node) {
  if (!node || typeof node !== 'object') return null
  if (node.__portal) return node
  for (const child of node.children ?? []) {
    const hit = findPortal(child)
    if (hit) return hit
  }
  return null
}

async function flushRenderer(renderer) {
  await new Promise((resolve) => setImmediate(resolve))
  renderer.render()
  await new Promise((resolve) => setImmediate(resolve))
  renderer.render()
}

function setupGlobals() {
  let registration
  const styles = new Map()
  const body = {}
  globalThis.window = {
    __ModuleLoader__: {
      load(value) {
        registration = value
      },
    },
    innerWidth: 1280,
    innerHeight: 800,
    addEventListener() {},
    removeEventListener() {},
  }
  globalThis.document = {
    body,
    head: {
      appendChild(element) {
        styles.set(element.id, element)
      },
    },
    getElementById(id) {
      return styles.get(id) ?? null
    },
    createElement(tag) {
      return {
        tag,
        id: '',
        textContent: '',
        attrs: {},
        setAttribute(name, value) {
          this.attrs[name] = value
        },
      }
    },
    addEventListener() {},
    removeEventListener() {},
  }
  globalThis.Node = class Node {}
  return {
    getRegistration: () => registration,
    body,
    cleanup() {
      delete globalThis.window
      delete globalThis.document
      delete globalThis.Node
    },
  }
}

async function setupPlugin() {
  const mini = createMiniReact()
  const globals = setupGlobals()
  const modulePath = path.resolve(import.meta.dirname, '..', 'client.js')
  await import(`${pathToFileURL(modulePath).href}?component=${Date.now()}-${Math.random()}`)
  const registration = globals.getRegistration()
  assert.equal(registration?.id, 'dsh-prompt-optimizer')
  const reactDom = {
    createPortal(node, container) {
      return { __portal: true, node, container }
    },
  }
  const plugin = registration.factory((specifier) => {
    if (specifier === 'react') return mini.React
    if (specifier === 'react-dom') return reactDom
    throw new Error(`unexpected require: ${specifier}`)
  })
  return { ...mini, plugin, globals }
}

test('client button calls the selected connection RPC and replaces an unchanged plain draft', async () => {
  const { plugin, createRenderer, globals } = await setupPlugin()
  const calls = []
  const input = { draft: '写周报', draftRev: 1, phase: 'plain', occurrences: [] }
  const actions = {
    drafts: [],
    setDraft(text) {
      this.drafts.push(text)
    },
  }
  const connection = {
    rpc: {
      call(channel, endpoint, payload, signal) {
        assert.equal(this, connection.rpc)
        calls.push({ channel, endpoint, payload, signal })
        return Promise.resolve({ ok: true, value: { prompt: '请写一份本周工作周报' } })
      },
    },
  }
  let Component
  const ctx = {
    get(name) {
      return name === 'connection' ? connection : undefined
    },
    slots: {
      inject(name, callback) {
        this.name = name
        callback()
      },
      register(entry, component) {
        this.entry = entry
        Component = component
        return () => {}
      },
    },
  }
  plugin.apply(ctx)
  const renderer = createRenderer(Component, {
    sessionId: 'session-1',
    useInput: (selector) => selector(input),
    inputActions: actions,
  })
  try {
    renderer.render()
    const button = find(
      renderer.tree,
      (node) => node.type === 'button' && node.props.className === 'dsh-po-btn'
    )
    assert.ok(button)
    assert.equal(button.props.disabled, false)
    assert.equal(button.props.title, '用当前会话已选的主智能体模型优化提示词')
    assert.equal(button.props['data-state'], 'idle')

    button.props.onClick()
    await flushRenderer(renderer)

    assert.equal(calls.length, 1)
    assert.equal(calls[0].channel, '/prompt-optimizer')
    assert.equal(calls[0].endpoint, 'optimize')
    assert.deepEqual(calls[0].payload, { sessionId: 'session-1', draft: '写周报' })
    assert.ok(calls[0].signal instanceof AbortSignal)
    assert.deepEqual(actions.drafts, ['请写一份本周工作周报'])

    const portal = findPortal(renderer.tree)
    assert.ok(portal)
    assert.equal(portal.container, globals.body)
    assert.match(textOf(renderer.tree), /已替换为优化后的提示词/)
    const doneButton = find(
      renderer.tree,
      (node) => node.type === 'button' && node.props.className === 'dsh-po-btn'
    )
    assert.equal(doneButton.props['data-state'], 'done')
    assert.equal(doneButton.props['aria-expanded'], 'true')
  } finally {
    renderer.unmount()
    globals.cleanup()
  }
})

test('client review panel does not overwrite a draft that changed while optimizing', async () => {
  const { plugin, createRenderer, globals } = await setupPlugin()
  let resolveRpc
  const calls = []
  let input = { draft: '原提示词', draftRev: 1, phase: 'plain', occurrences: [] }
  const actions = {
    drafts: [],
    setDraft(text) {
      this.drafts.push(text)
    },
  }
  const connection = {
    rpc: {
      call(channel, endpoint, payload, signal) {
        calls.push({ channel, endpoint, payload, signal })
        return new Promise((resolve) => {
          resolveRpc = resolve
        })
      },
    },
  }
  let Component
  const ctx = {
    get(name) {
      return name === 'connection' ? connection : undefined
    },
    slots: {
      inject(name, callback) {
        callback()
      },
      register(entry, component) {
        Component = component
        return () => {}
      },
    },
  }
  plugin.apply(ctx)
  const renderer = createRenderer(Component, {
    sessionId: 'session-1',
    useInput: (selector) => selector(input),
    inputActions: actions,
  })
  try {
    renderer.render()
    const button = find(
      renderer.tree,
      (node) => node.type === 'button' && node.props.className === 'dsh-po-btn'
    )
    button.props.onClick()
    await new Promise((resolve) => setImmediate(resolve))
    assert.equal(calls.length, 1)
    renderer.render()
    const runningButton = find(
      renderer.tree,
      (node) => node.type === 'button' && node.props.className === 'dsh-po-btn'
    )
    assert.equal(runningButton.props['data-state'], 'running')
    assert.equal(runningButton.props['aria-busy'], 'true')

    input = { draft: '用户又改了提示词', draftRev: 2, phase: 'plain', occurrences: [] }
    renderer.render()
    resolveRpc({ ok: true, value: { prompt: '优化结果' } })
    await flushRenderer(renderer)

    assert.deepEqual(actions.drafts, [])
    const dialog = find(renderer.tree, (node) => node.props.role === 'dialog')
    assert.ok(dialog)
    assert.match(textOf(dialog), /输入框内容在优化期间有变化/)
    assert.match(textOf(dialog), /优化结果/)
    const replace = find(
      dialog,
      (node) => node.type === 'button' && textOf(node) === '替换输入框'
    )
    assert.ok(replace)
    assert.equal(replace.props.disabled, false)
    replace.props.onClick()
    renderer.render()
    assert.deepEqual(actions.drafts, ['优化结果'])
  } finally {
    renderer.unmount()
    globals.cleanup()
  }
})
