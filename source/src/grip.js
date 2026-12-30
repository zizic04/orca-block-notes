import { closeHistory } from '@tiptap/pm/history'
import { Selection, TextSelection } from '@tiptap/pm/state'
import './grip.css'

// A slot is the gap BEFORE a block in the original document, or the final gap.
// One transaction preserves marks, nested lists, tables and the undo boundary.
function moveBlock(view, offsets, index, slot) {
  if (slot === index || slot === index + 1) return
  const { doc, selection, tr } = view.state
  const block = doc.child(index)
  const from = offsets[index]
  const end = from + block.nodeSize
  const to = offsets[slot] - (slot > index ? block.nodeSize : 0)
  tr.delete(from, end).insert(to, block)
  if (selection instanceof TextSelection && selection.from > from && selection.to < end) {
    tr.setSelection(TextSelection.create(tr.doc, selection.anchor + to - from, selection.head + to - from))
  } else {
    tr.setSelection(Selection.near(tr.doc.resolve(to + (block.isLeaf ? 0 : 1))))
  }
  view.dispatch(closeHistory(tr))
  view.dispatch(closeHistory(view.state.tr))
  view.focus()
}

export function attachGrip({ editor, surface, scroller, onPlus, onMenu, icon }) {
  const tools = document.createElement('div')
  tools.className = 'bn-grip'
  tools.contentEditable = 'false'
  const line = document.createElement('div')
  line.className = 'bn-grip-line'
  line.setAttribute('aria-hidden', 'true')
  line.hidden = tools.hidden = true
  surface.append(tools, line)
  const events = new AbortController()
  const listen = (target, type, fn, capture = false) =>
    target.addEventListener(type, fn, { signal: events.signal, capture })
  let doc, offsets = [], index = 0, hoverY = null, drag = null, frame = 0, ignoreClick = false

  function button(name, label, title, fn) {
    const el = document.createElement('button')
    el.type = 'button'
    el.title = title
    el.setAttribute('aria-label', label)
    el.innerHTML = icon(name)
    tools.append(el)
    listen(el, 'pointerdown', event => event.preventDefault())
    listen(el, 'click', event => {
      event.stopPropagation()
      if (event.detail && ignoreClick) return
      if (doc === editor.state.doc && !editor.view.composing) fn(index, el.getBoundingClientRect())
    })
    return el
  }
  button('plus', '添加块', '在下方添加块', onPlus)
  const grip = button('grip', '块操作', '拖动排序，点击打开块操作', onMenu)
  listen(tools, 'pointerdown', () => { ignoreClick = false }, true)

  function rect(i) {
    return editor.view.nodeDOM(offsets[i]).getBoundingClientRect()
  }
  function search(y, forDrop) {
    let lo = 0, hi = doc.childCount
    while (lo < hi) {
      const i = (lo + hi) >> 1
      const b = rect(i)
      const middle = forDrop ? (b.top + b.bottom) / 2 : b.bottom
      if (y < middle) hi = i
      else lo = i + 1
    }
    if (forDrop) return lo
    if (lo === doc.childCount) return lo - 1
    if (lo && y < (rect(lo - 1).bottom + rect(lo).top) / 2) return lo - 1
    return lo
  }

  function schedule() {
    if (!frame && !events.signal.aborted) frame = requestAnimationFrame(render)
  }
  function render() {
    frame = 0
    if (editor.isDestroyed) return
    const state = editor.state
    if (doc !== state.doc) {
      doc = state.doc
      offsets = []
      doc.forEach((_, pos) => offsets.push(pos))
      offsets.push(doc.content.size)
    }
    tools.hidden = !editor.isEditable || !doc.childCount || !surface.getClientRects().length
    if (tools.hidden) return
    if (drag?.active) {
      const box = scroller.getBoundingClientRect()
      const edge = Math.min(40, box.height / 5)
      const delta = Math.min(0, drag.y - box.top - edge) + Math.max(0, drag.y - box.bottom + edge)
      if (delta) {
        const old = scroller.scrollTop
        scroller.scrollTop += Math.sign(delta) * Math.min(15, Math.ceil(Math.abs(delta) / 3))
        if (scroller.scrollTop !== old) schedule()
      }
      const gap = search(drag.y, true)
      const above = gap ? rect(gap - 1).bottom : rect(0).top - 3
      const below = gap < doc.childCount ? rect(gap).top : above + 4
      line.hidden = gap === index || gap === index + 1
      line.style.top = (above + below) / 2 - surface.getBoundingClientRect().top + 'px'
    } else if (!drag) {
      index = hoverY == null ? Math.min(doc.childCount - 1, state.selection.$from.index(0)) : search(hoverY, false)
    }
    const b = rect(index)
    const top = b.top - surface.getBoundingClientRect().top
    const lineHeight = parseFloat(getComputedStyle(editor.view.nodeDOM(offsets[index])).lineHeight) || 24
    tools.style.top = Math.round(top + (Math.min(lineHeight, b.height) - tools.offsetHeight) / 2) + 'px'
  }

  listen(scroller, 'pointermove', event => {
    if (drag || event.buttons || event.pointerType === 'touch' || tools.contains(event.target)) return
    const b = surface.getBoundingClientRect()
    hoverY = event.clientY < b.top - 6 || event.clientY > b.bottom + 6 ? null : event.clientY
    schedule()
  })
  listen(scroller, 'pointerleave', () => { hoverY = null; schedule() })
  listen(scroller, 'scroll', schedule)

  function cancel() {
    if (!drag) return
    const { id, active } = drag
    drag = null
    if (grip.hasPointerCapture(id)) grip.releasePointerCapture(id)
    if (active) ignoreClick = true
    line.hidden = true
    surface.classList.remove('bn-moving')
    hoverY = null
    schedule()
  }
  listen(grip, 'pointerdown', event => {
    if (event.button !== 0 || !event.isPrimary || drag || doc !== editor.state.doc || editor.view.composing) return
    grip.setPointerCapture(event.pointerId)
    drag = { id: event.pointerId, startY: event.clientY, y: event.clientY, active: false }
  })
  listen(grip, 'pointermove', event => {
    if (event.pointerId !== drag?.id) return
    drag.y = event.clientY
    if (!drag.active && Math.abs(drag.y - drag.startY) >= 4) {
      drag.active = true
      surface.classList.add('bn-moving')
    }
    if (drag.active) schedule()
  })
  listen(grip, 'pointerup', event => {
    if (event.pointerId !== drag?.id) return
    if (!drag.active && Math.abs(event.clientY - drag.startY) < 4) { cancel(); return }
    ignoreClick = true
    const slot = search(event.clientY, true)
    cancel()
    if (doc === editor.state.doc && editor.isEditable && !editor.view.composing) moveBlock(editor.view, offsets, index, slot)
  })
  listen(grip, 'lostpointercapture', cancel)
  listen(grip, 'pointercancel', cancel)
  listen(window, 'blur', cancel)
  listen(window, 'keydown', event => {
    if (drag && event.key === 'Escape') {
      event.preventDefault()
      event.stopImmediatePropagation()
      ignoreClick = true
      cancel()
    }
  }, true)
  function sync({ transaction }) {
    if (!transaction.docChanged && !transaction.selectionSet) return
    if (transaction.docChanged) cancel()
    hoverY = null
    schedule()
  }
  editor.on('transaction', sync)
  editor.on('update', schedule)
  const observer = new ResizeObserver(schedule)
  observer.observe(surface)
  observer.observe(scroller)
  function dispose() {
    cancel()
    events.abort()
    observer.disconnect()
    cancelAnimationFrame(frame)
    editor.off('transaction', sync)
    editor.off('update', schedule)
    editor.off('destroy', dispose)
    tools.remove()
    line.remove()
  }
  editor.on('destroy', dispose)
  schedule()
  return dispose
}
