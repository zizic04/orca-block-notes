import { Editor } from '@tiptap/core'
import { TextSelection } from '@tiptap/pm/state'
import { closeHistory } from '@tiptap/pm/history'
import StarterKit from '@tiptap/starter-kit'
import { TaskList, TaskItem } from '@tiptap/extension-list'
import { TableKit } from '@tiptap/extension-table'
import { Markdown } from '@tiptap/markdown'
import Highlight from '@tiptap/extension-highlight'
import Placeholder from '@tiptap/extension-placeholder'
import { InlinePhoto } from './images.js'
import { $,btn,close,menu,opened,notify,inputBox,icon } from './ui.js'
import { attachGrip } from './grip.js'

const formats=[
 ['p','正文','text zhengwen paragraph',''],
 ['h1','大标题','heading1 biaoti dabiaoti','#'],
 ['h2','小标题','heading2 biaoti xiaobiaoti','##'],
 ['task','待办清单','checkbox task todo daiban 任务','[ ]'],
 ['ul','列表','list bullet liebiao 无序','-'],
 ['ol','编号','number list bianhao 有序','1.'],
 ['quote','引用','blockquote yinyong','>'],
 ['hr','分割线','divider fengexian 分隔线','---'],
 ['pre','代码块','code daima',''],
 ['table','表格','table biaoge','3 × 3']
]
function apply(chain,id){
 switch(id){
  case 'p':return chain.clearNodes().setParagraph()
  case 'h1':case 'h2':return chain.toggleHeading({level:id==='h1'?1:2})
  case 'ul':return chain.toggleBulletList()
  case 'ol':return chain.toggleOrderedList()
  case 'task':return chain.toggleTaskList()
  case 'quote':return chain.toggleBlockquote()
  case 'hr':return chain.setHorizontalRule()
  case 'pre':return chain.toggleCodeBlock()
  case 'table':return chain.insertTable({rows:3,cols:3,withHeaderRow:true})
 }
}
function allowedURL(str){return /^https?:\/\/[^\s]+$/i.test(str)}
function link(editor){
 const current=editor.getAttributes('link').href||''
 inputBox('link','网页链接',current,s=>{
  s=s.trim()
  if(s&&!allowedURL(s)){notify('请填写完整的 http 或 https 地址');return false}
  const c=editor.chain().focus().extendMarkRange('link')
  if(s)c.setLink({href:s}).run()
  else c.unsetLink().run()
 })
}
export function mount(doc,update){
 const surface=$('surface'),scroller=$('scroll'),bubble=$('bubble')
 const editor=new Editor({
  element:surface,content:doc,injectCSS:false,enableContentCheck:true,
  extensions:[
   StarterKit.configure({link:{openOnClick:false,autolink:false,isAllowedUri:allowedURL},dropcursor:{color:'#fe831f'}}),
   TaskList,TaskItem.configure({nested:true}),Highlight,InlinePhoto,
   TableKit.configure({table:{resizable:false,renderWrapper:true}}),
   Markdown,Placeholder.configure({placeholder:({editor,node})=>node.type.name==='paragraph'&&editor.isEmpty?'开始写，或者输入 / 选格式':''})
  ],
  editorProps:{
   attributes:{spellcheck:'false','aria-label':'笔记正文',role:'textbox','aria-multiline':'true'},
   handleKeyDown(view,e){
    if(e.isComposing||e.keyCode===229||view.composing)return false
    if((e.metaKey||e.ctrlKey)&&e.key==='Enter'){editor.chain().focus().toggleTaskList().run();return true}
    if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='k'&&!view.state.selection.empty){link(editor);return true}
    if(e.key==='Backspace'&&view.state.selection.empty&&view.state.selection.$from.parentOffset===0){
      if(editor.isActive('blockquote'))return editor.commands.unsetBlockquote()
      if(editor.isActive('heading')||editor.isActive('codeBlock'))return editor.commands.setParagraph()
    }
    if(opened()==='slash'&&['ArrowLeft','ArrowRight','Tab'].includes(e.key))close()
    return false
   },
   handleClick(view,pos,e){
    const a=e.target.closest('a')
    if(!a)return false
    e.preventDefault()
    if((e.metaKey||e.ctrlKey)&&allowedURL(a.href))window.orca.shell?.openExternal(a.href).catch(()=>notify('无法打开链接'))
    else if(!(e.metaKey||e.ctrlKey))notify('按住 ⌘ 点击打开链接')
    return true
   }
  },
  onContentError(){throw new Error('这份笔记的内容无法识别')},
  onUpdate:({editor:ed})=>{update(ed);refresh();slash()},
  onSelectionUpdate:()=>{refresh();requestAnimationFrame(formatBar)}
 })
 function refresh(){
  if(editor.isDestroyed)return
  $('count').textContent=Array.from(editor.getText().replace(/\s/g,'')).length+' 字'
  $('undo').disabled=!editor.can().undo()
  $('redo').disabled=!editor.can().redo()
  $('quick').hidden=!editor.isEmpty || !editor.isActive('paragraph')||editor.isActive('taskList')||editor.isActive('blockquote')||editor.isActive('bulletList')||editor.isActive('orderedList')
  $('tablebar').hidden=!editor.isActive('table')
 }
 function choose(rect,run,filter='',type='slash'){
  const q=filter.toLowerCase()
  const choices=formats.filter(([k,label,tags,hint])=>[k,label,tags,hint].some(s=>s.toLowerCase().includes(q)))
  menu(type,rect,choices.map(([k,label,_,hint])=>[k,label,()=>run(k),hint]),q?'选择格式':'内容块',true)
 }
 function slash(){
  if(editor.isDestroyed||editor.view.composing)return
  const {empty,$from}=editor.state.selection
  const m=empty&&$from.parent.type.name==='paragraph'&&$from.parent.textContent.slice(0,$from.parentOffset).match(/^[\/／]([^\s\/／]{0,18})$/u)
  if(!m){if(opened()==='slash')close();return}
  const end=$from.pos,begin=end-m[0].length
  choose(editor.view.coordsAtPos(end),id=>{
    const c=editor.chain().focus().deleteRange({from:begin,to:end})
    apply(c,id).run()
  },m[1])
 }
 function formatBar(){
  if(editor.isDestroyed||opened()||!editor.isFocused||editor.state.selection.empty||editor.view.composing){
   bubble.hidden=true
   return
  }
  const sel=window.getSelection()
  if(!sel?.rangeCount||!surface.contains(sel.anchorNode)||!sel.toString().trim()){bubble.hidden=true;return}
  const rect=sel.getRangeAt(0).getBoundingClientRect()
  bubble.replaceChildren()
  const tools=[
    ['bold','加粗',c=>c.toggleBold()],['p','正文'],['h1','大标题'],['h2','小标题'],['quote','引用'],
    ['highlight','高亮',c=>c.toggleHighlight()],['italic','斜体',c=>c.toggleItalic()],
    ['strike','删除线',c=>c.toggleStrike()],['code','行内代码',c=>c.toggleCode()],['link','链接']
  ]
  for(const [k,label,action] of tools){
   const b=btn(label,k,()=>{
    if(k==='link'){link(editor);return}
    const c=editor.chain().focus()
    ;(action?action(c):apply(c,k)).run()
    requestAnimationFrame(formatBar)
   })
   if(['p','h1','h2','quote','highlight'].includes(k)){
     const span=document.createElement('span')
     span.textContent=label;b.append(span)
   }
   b.className='fmt-'+k
   const active=k==='h1'||k==='h2'?editor.isActive('heading',{level:k==='h1'?1:2}):
    editor.isActive(({quote:'blockquote',p:'paragraph'})[k]||k)
   b.setAttribute('aria-pressed',String(active))
   bubble.append(b)
  }
  bubble.hidden=false
  const top=rect.top>bubble.offsetHeight+9?rect.top-bubble.offsetHeight-6:rect.bottom+6
  bubble.style.top=Math.max(5,Math.min(innerHeight-bubble.offsetHeight-6,top))+'px'
  bubble.style.left=Math.max(5,Math.min(innerWidth-bubble.offsetWidth-5,(rect.left+rect.right-bubble.offsetWidth)/2))+'px'
 }
 bubble.onmousedown=e=>e.preventDefault()
 const blockInfo=i=>{
  const {doc}=editor.state
  const offsets=[];doc.forEach((_,p)=>offsets.push(p))
  return {node:doc.child(i),pos:offsets[i],offsets}
 }
 function plus(i,rect){
  const {pos,node}=blockInfo(i)
  const end=pos+node.nodeSize
  choose(rect,id=>{
   const chain=editor.chain().focus().insertContentAt(end,{type:'paragraph'}).setTextSelection(end+1)
   apply(chain,id).run()
  },'','add')
 }
 function options(i,rect){
  const {pos,node,offsets}=blockInfo(i),end=pos+node.nodeSize
  const move=dir=>{
   const to=dir<0?offsets[i-1]:pos+editor.state.doc.child(i+1).nodeSize
   const tr=editor.state.tr.delete(pos,end).insert(to,node)
   tr.setSelection(TextSelection.near(tr.doc.resolve(to+1)))
   editor.view.dispatch(closeHistory(tr.scrollIntoView()))
   editor.view.focus()
  }
  menu('block',rect,[
   ['text','转换格式',()=>choose(rect,k=>{
    const c=editor.chain().focus().setTextSelection(pos+1)
    apply(c,k).run()
   },'','convert'),'›',!node.isTextblock&&node.type.name!=='blockquote'],
   ['copy','复制一份',()=>editor.chain().focus().insertContentAt(end,node.toJSON()).run()],
   ['up','上移',()=>move(-1),'',!i],['below','下移',()=>move(1),'',i===offsets.length-1],
   ['delete','删除块',()=>editor.chain().focus().deleteRange({from:pos,to:end}).run()]
  ],'块操作',true)
 }
 attachGrip({editor,surface,scroller,onPlus:plus,onMenu:options,icon})
 const toolbar=$('tablebar')
 toolbar.replaceChildren()
 for(const [ic,label,command] of [['row','加行','addRowAfter'],['col','加列','addColumnAfter'],['minus','删行','deleteRow'],['minus','删列','deleteColumn'],['delete','删除表格','deleteTable']]){
   toolbar.append(btn(label,ic==='minus'?'hr':ic,()=>editor.chain().focus()[command]().run(),command!=='deleteTable'))
 }
 toolbar.onmousedown=e=>e.preventDefault()
 $('quick').replaceChildren(...[['h1','大标题'],['task','待办'],['table','表格']].map(([key,label])=>btn(label,key,()=>{editor.view.focus();apply(editor.chain(),key).run()},true)))
 $('undo').onclick=()=>editor.chain().focus().undo().run()
 $('redo').onclick=()=>editor.chain().focus().redo().run()
 scroller.onscroll=()=>{
  if(opened()==='slash')slash()
  else if(!['md','link','tags'].includes(opened()))close()
 }
 editor.view.dom.addEventListener('compositionend',()=>setTimeout(slash,15))
 editor.view.dom.addEventListener('pointerup',()=>requestAnimationFrame(formatBar))
 editor.on('transaction',()=>requestAnimationFrame(refresh))
 refresh()
 return editor
}
