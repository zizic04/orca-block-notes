import { Extension, Node } from '@tiptap/core'
import { Plugin, Selection } from '@tiptap/pm/state'
import { notify } from './ui.js'

const PHOTO_BYTES = 125 * 1024
const DOC_BYTES = 550 * 1024
const allowed = /^image\/(png|jpeg|webp)$/i
const sizeOf = data => new TextEncoder().encode(JSON.stringify(data)).length
const tooBig = '这篇笔记加入图片后会超过 550 KB，请缩小图片或分篇保存。'

// Only a bounded local raster may ever become an img src, including after reimport.
function validPhoto(value) {
  if (typeof value !== 'string' || value.length > PHOTO_BYTES * 4 / 3 + 32) return false
  const match = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/i.exec(value)
  if (!match || match[2].length % 4) return false
  const data = match[2]
  const bytes = data.length * 3 / 4 - (data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0)
  if (bytes > PHOTO_BYTES || bytes < 12) return false
  const magic = atob(data.slice(0, 16))
  switch (match[1].toLowerCase()) {
    case 'png': return magic.startsWith('\x89PNG\r\n\x1a\n')
    case 'jpeg': return magic.startsWith('\xff\xd8\xff')
    case 'webp': return magic.startsWith('RIFF') && magic.endsWith('WEBP')
  }
  return false
}

async function compress(file) {
  if (!allowed.test(file.type)) throw new Error('支持粘贴或拖入 PNG、JPEG、WebP 图片。')
  if (file.size > 24 * 1024 * 1024) throw new Error('请先把原图缩小到 24 MB 以内。')
  const bitmap = await createImageBitmap(file)
  try {
    const canvas = document.createElement('canvas')
    const ctx = canvas.getContext('2d')
    if (!ctx || !bitmap.width || !bitmap.height) throw new Error('图片读取失败，请换一张图片。')
    let scale = Math.min(1, 1440 / Math.max(bitmap.width, bitmap.height))
    for (let i = 0; i < 6; i++) {
      canvas.width = Math.max(1, Math.round(bitmap.width * scale))
      canvas.height = Math.max(1, Math.round(bitmap.height * scale))
      ctx.imageSmoothingQuality = 'high'
      ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
      const data = canvas.toDataURL('image/webp', i === 0 ? .86 : .76)
      if (validPhoto(data)) return data
      scale *= .76
    }
    throw new Error('图片压缩后仍超过 125 KB，请换一张较小的图片。')
  } finally {
    bitmap.close()
  }
}

export async function insertPhoto(editor, file, pos) {
  try {
    const { doc, selection } = editor.state
    const src = await compress(file)
    if (editor.isDestroyed || !editor.isEditable || editor.state.doc !== doc) {
      throw new Error('压缩期间正文已变化，请在目标位置重新插入图片。')
    }
    const photo = editor.schema.nodes.image.create({ src, alt: '图片' })
    const tr = editor.state.tr
    tr.replaceRangeWith(pos ?? selection.from, pos ?? selection.to, photo)
    if (!tr.docChanged) throw new Error('请在正文空行中插入图片。')
    const end = tr.mapping.map(pos ?? selection.to, 1)
    if (tr.doc.lastChild?.type === photo.type) tr.insert(tr.doc.content.size, editor.schema.nodes.paragraph.create())
    tr.setSelection(Selection.near(tr.doc.resolve(end), 1))
    if (sizeOf(tr.doc.toJSON()) > DOC_BYTES) throw new Error(tooBig)
    editor.view.dispatch(tr.scrollIntoView())
    editor.view.focus()
    return true
  } catch (error) {
    notify(error instanceof DOMException ? '无法解码图片，请使用有效的 PNG、JPEG 或 WebP。' :
      error.message || '图片插入失败，请重试。', true)
    return false
  }
}

function label(token) {
  return '【' + (/^data:/i.test(token.href) ? '图片过大或格式无效' : '外部图片') +
    (token.text ? ' · ' + token.text.slice(0, 100) : '') + '】'
}

// Handle mixed text/photo paragraphs before the default inline parser. A
// block photo cannot be a child of a paragraph, heading or inline mark.
const photoParagraphs = Extension.create({
  name: 'photoParagraphs',
  priority: 1100,
  markdownTokenName: 'paragraph',
  // Tiptap dispatches both import and export to the first paragraph token handler.
  renderMarkdown(node, h, context) {
    if (node.content?.length) return h.renderChildren(node.content)
    const prev = context?.previousNode
    return prev?.type === 'paragraph' && !prev.content?.length ? '&nbsp;' : ''
  },
  parseMarkdown(token, h) {
    if (!token.tokens?.some(t => t.type === 'image')) return null
    const blocks = []
    let inline = []
    function flush() {
      if (inline.length) blocks.push(h.createNode('paragraph', {}, h.parseInline(inline)))
      inline = []
    }
    for (const t of token.tokens) {
      if (t.type !== 'image' || !validPhoto(t.href)) inline.push(t)
      else {
        flush()
        blocks.push(h.createNode('image', { src: t.href, alt: t.text || '图片' }))
      }
    }
    flush()
    return blocks
  }
})

export const InlinePhoto = Node.create({
  name: 'image',
  group: 'block',
  atom: true,
  selectable: true,
  addExtensions: () => [photoParagraphs],
  addAttributes: () => ({ src: { default: '' }, alt: { default: '图片' } }),
  parseHTML: () => [{ tag: 'img[src]', getAttrs: el => validPhoto(el.getAttribute('src')) ? {} : false }],
  renderHTML({ node }) {
    const { src, alt } = node.attrs
    if (!validPhoto(src)) return ['p', '【图片不可用】']
    return ['img', { src, alt, 'data-photo': '', draggable: 'false' }]
  },
  parseMarkdown: (token, h) => h.createTextNode(label(token)),
  renderMarkdown({ attrs }) {
    if (!validPhoto(attrs?.src)) return '【图片不可用】'
    const alt = String(attrs.alt || '图片').replace(/[\[\]\\\r\n]/g, '')
    return '![' + alt + '](' + attrs.src + ')'
  },
  addProseMirrorPlugins() {
    const editor = this.editor
    function receive(view, event) {
      const transfer = event.clipboardData || event.dataTransfer
      if (!editor.isEditable || !transfer?.files?.length || view.dragging) return false
      const files = Array.from(transfer.files)
      if (!files.some(f => f.type.startsWith('image/'))) return false
      event.preventDefault()
      if (files.length !== 1) notify('请一次插入一张图片。')
      else {
        const pos = event.type === 'drop' ? view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos : undefined
        void insertPhoto(editor, files[0], pos)
      }
      return true
    }
    return [new Plugin({
      props: { handleDOMEvents: { drop: receive, paste: receive } },
      filterTransaction(tr, state) {
        if (!tr.docChanged) return true
        let hasPhoto = false
        tr.doc.descendants(n => { if (n.type.name === 'image') hasPhoto = true })
        if (hasPhoto) {
          const size = sizeOf(tr.doc.toJSON())
          if (size > DOC_BYTES && size > sizeOf(state.doc.toJSON())) {
            notify(tooBig, true)
            return false
          }
        }
        return true
      }
    })]
  }
})
