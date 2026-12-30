import test from 'node:test'
import assert from 'node:assert/strict'
import { createStore } from './src/store.js'

function note(id, n = 1) {
  return { id, title: '题目 ' + n, updated: n, pinned: false, archived: false,
    doc: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: '第' + n + '行' }] }] } }
}
const tick = () => new Promise(resolve => setTimeout(resolve, 0))

function mock(notes = []) {
  const data = new Map(notes.map(n => ['note.' + n.id, structuredClone(n)]))
  const listeners = new Set()
  const state = {
    data, writes: 0, reads: 0, peak: 0, fail: false,
    async keys() { return [...data.keys()] },
    async get(key) {
      state.peak = Math.max(state.peak, ++state.reads)
      await tick()
      state.reads--
      return structuredClone(data.get(key) ?? null)
    },
    async set(key, value) {
      state.writes++
      await tick()
      if (state.fail) throw new Error('quota')
      data.set(key, structuredClone(value))
      for (const listener of listeners) listener({ key })
      await tick()
    },
    onDidChange(fn) {
      listeners.add(fn)
      return { dispose: () => listeners.delete(fn) }
    }
  }
  return state
}

test('concurrency-limited load ignores unrelated keys and writes nothing', async () => {
  const storage = mock(Array.from({ length: 11 }, (_, i) => note('a' + i, i)))
  storage.data.set('state', { other: true })
  const store = createStore(storage)
  const notes = await store.load()
  assert.equal(notes.length, 11)
  assert.equal(notes[0].updated, 10)
  assert.equal(storage.peak, 4)
  assert.equal(storage.writes, 0)
})

test('bursts, edits during writes and per-note snapshots survive reload', async () => {
  const storage = mock()
  const external = []
  const store = createStore(storage, n => external.push(n))
  const saves = Array.from({ length: 20 }, (_, i) => store.save(note('a', i)))
  await tick()
  saves.push(store.save(note('a', 29)))
  const current = note('b', 30)
  saves.push(store.save(current))
  current.doc.content[0].content[0].text = '未提交修改'
  await store.flush()
  await Promise.all(saves)
  assert.deepEqual(await createStore(storage).load(), [note('b', 30), note('a', 29)])
  assert.ok(storage.writes <= 3)
  assert.deepEqual(external, [])
})

test('transient failure can be retried without touching other notes', async () => {
  const storage = mock([note('a'), note('b')])
  const store = createStore(storage)
  await store.load()
  storage.fail = true
  await assert.rejects(store.save(note('a', 2)), /quota/)
  await assert.rejects(store.flush(), /quota/)
  assert.deepEqual(storage.data.get('note.a'), note('a'))
  storage.fail = false
  await store.flush()
  assert.deepEqual(storage.data.get('note.a'), note('a', 2))
  assert.deepEqual(storage.data.get('note.b'), note('b'))
})

test('external changes require acceptance, including same-time revisions', async () => {
  const storage = mock([note('a')])
  const external = []
  const store = createStore(storage, n => external.push(n))
  await store.load()
  const remote = { ...note('a'), title: '其他窗口' }
  await storage.set('note.a', remote)
  await tick()
  assert.deepEqual(external, [remote])
  await assert.rejects(store.save(note('a', 2)), { code: 'conflict', current: remote })
  assert.deepEqual(storage.data.get('note.a'), remote)
  store.accept(remote)
  await store.save(note('a', 3))
  await tick()
  assert.deepEqual(external, [remote])
  store.dispose()
  await storage.set('note.a', note('a', 4))
  await tick()
  assert.deepEqual(external, [remote])
})

test('missing and malformed data are never silently replaced', async () => {
  const storage = mock([note('a')])
  const store = createStore(storage)
  await store.load()
  storage.data.delete('note.a')
  await assert.rejects(store.save(note('a', 2)), { code: 'conflict', current: null })
  storage.data.set('note.a', { broken: true })
  await assert.rejects(store.flush(), /格式/)
  await assert.rejects(createStore(storage).load(), /格式/)
  assert.equal(storage.writes, 0)
})
