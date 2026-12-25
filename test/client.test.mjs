import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { test } from 'node:test'

test('client module registers the composer button slot and injects styles', async () => {
  let registration
  const styles = new Map()
  const appended = []

  globalThis.window = {
    __ModuleLoader__: {
      load(value) {
        registration = value
      },
    },
  }
  globalThis.document = {
    body: {},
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
    head: {
      appendChild(element) {
        styles.set(element.id, element)
        appended.push(element)
      },
    },
  }

  const modulePath = path.resolve(import.meta.dirname, '..', 'client.js')
  await import(`${pathToFileURL(modulePath).href}?t=${Date.now()}`)
  assert.equal(registration?.id, 'dsh-prompt-optimizer')

  const react = {
    createElement() {},
    useCallback(fn) {
      return fn
    },
    useEffect() {},
    useLayoutEffect() {},
    useRef(value) {
      return { current: value }
    },
    useState(value) {
      return [value, () => {}]
    },
  }
  const reactDom = { createPortal(node, container) { return { node, container } } }
  const required = []
  const plugin = registration.factory((specifier) => {
    required.push(specifier)
    if (specifier === 'react') return react
    if (specifier === 'react-dom') return reactDom
    throw new Error(`unexpected require: ${specifier}`)
  })
  assert.deepEqual(required, ['react'])
  assert.deepEqual(plugin.inject, ['slots'])

  const calls = []
  let slotName
  let slotEntry
  const ctx = {
    get(name) {
      if (name !== 'connection') return undefined
      return {
        rpc: {
          call(...args) {
            calls.push(args)
            return { ok: true, value: { prompt: 'x' } }
          },
        },
      }
    },
    slots: {
      inject(name, callback) {
        slotName = name
        callback()
      },
      register(entry, component) {
        slotEntry = entry
        assert.equal(typeof component, 'function')
        return () => {}
      },
    },
  }

  plugin.apply(ctx)
  assert.equal(slotName, 'conversation.input.right')
  assert.deepEqual(slotEntry, {
    name: 'conversation.input.right',
    id: 'prompt-optimizer',
    order: 100,
    label: '提示词优化',
  })
  assert.equal(appended.length, 1)
  assert.equal(appended[0].id, 'dsh-prompt-optimizer-style')
  assert.match(appended[0].textContent, /\.dsh-po-btn/)
  const expectedCss = fs.readFileSync(
    path.resolve(import.meta.dirname, 'fixtures', 'client-styles.txt'),
    'utf8'
  )
  assert.equal(appended[0].textContent, expectedCss)

  plugin.apply(ctx)
  assert.equal(appended.length, 1)
  assert.equal(calls.length, 0)

  delete globalThis.window
  delete globalThis.document
})
