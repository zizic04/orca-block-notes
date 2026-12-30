// One JSON value per note. Never replace an entire notebook after editing a page.
const prefix = 'note.'

function checkNote(note, id) {
  if (!id || typeof id !== 'string' || note?.id !== id ||
      typeof note.title !== 'string' || note.doc?.type !== 'doc' ||
      !Number.isFinite(note.updated)) {
    throw new Error('无法识别笔记格式，已保留原数据')
  }
}

export function createStore(storage, onChange = () => {}) {
  const states = new Map()
  let closed = false

  function stateFor(id) {
    if (!states.has(id)) {
      states.set(id, { base: null, pending: null, running: null, version: 0, changed: false })
    }
    return states.get(id)
  }

  async function read(id) {
    const value = await storage.get(prefix + id)
    if (value != null) checkNote(value, id)
    return value ?? null
  }

  // A new revision is adopted only when the caller accepts it, never just
  // because we received a notification while the user was typing.
  function accept(note) {
    checkNote(note, note?.id)
    const state = stateFor(note.id)
    state.version++
    state.base = JSON.stringify(note)
    state.pending = null
  }

  async function load() {
    const keys = (await storage.keys()).filter(key => key.startsWith(prefix))
    const notes = []
    let next = 0
    async function fetchNext() {
      while (next < keys.length) {
        const id = keys[next++].slice(prefix.length)
        const note = await read(id)
        if (note) {
          accept(note)
          notes.push(note)
        }
      }
    }
    await Promise.all(Array.from({ length: Math.min(keys.length, 4) }, fetchNext))
    return notes.sort((a, b) => b.updated - a.updated)
  }

  async function refresh(id, state) {
    const version = ++state.version
    const note = await read(id)
    if (closed || state.version !== version || !note || state.base === JSON.stringify(note)) return
    onChange(note)
  }

  function changed({ key }) {
    if (closed || !key.startsWith(prefix)) return
    const id = key.slice(prefix.length)
    const state = stateFor(id)
    if (state.running) state.changed = true
    // A failed notification read does not advance the base. Saving still checks it.
    else void refresh(id, state).catch(() => {})
  }

  const subscription = storage.onDidChange?.(changed)

  async function drain(id, state) {
    try {
      while (state.pending) {
        // StorageApi has no compare-and-set. Check before every write, and
        // coalesce keystrokes received during the read into the newest snapshot.
        const current = await read(id)
        const existing = current && JSON.stringify(current)
        const next = state.pending
        if (!next) return
        if (existing !== next) {
          if (existing !== state.base) {
            throw Object.assign(new Error('笔记在其他窗口有改动，已停止覆盖'), { code: 'conflict', current })
          }
          await storage.set(prefix + id, JSON.parse(next))
        }
        state.base = next
        if (state.pending === next) state.pending = null
      }
    } finally {
      state.running = null
      if (state.changed) {
        state.changed = false
        changed({ key: prefix + id })
      }
    }
  }

  function commit(id, state) {
    if (state.running) return state.running
    state.version++
    state.running = drain(id, state)
    return state.running
  }

  function save(note) {
    try {
      checkNote(note, note?.id)
      const state = stateFor(note.id)
      state.pending = JSON.stringify(note)
      return commit(note.id, state)
    } catch (error) {
      return Promise.reject(error)
    }
  }

  async function flush() {
    const writes = []
    for (const [id, state] of states) {
      if (state.pending || state.running) writes.push(commit(id, state))
    }
    const failed = (await Promise.allSettled(writes)).find(write => write.status === 'rejected')
    if (failed) throw failed.reason
  }

  function dispose() {
    closed = true
    subscription?.dispose()
  }

  return { load, save, flush, accept, dispose }
}
