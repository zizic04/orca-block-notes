import {Tags,Hash,createElement, NotebookPen, ChevronDown, ChevronRight, Search, SquarePen, Ellipsis, X, Plus, GripVertical, 
  Heading1, Heading2, Heading3, Type, List, ListOrdered, SquareCheck, Quote, SquareCode, Minus, Table2, 
  ArrowUp,ArrowDown, Copy, Trash2, Check, Undo2, Redo2, Archive,ArchiveRestore, Download, FileUp, Pin, PinOff,
  Bold, Italic, Strikethrough, Underline, Highlighter, Link, Code, FileText, ClipboardPaste, CornerDownLeft, 
  AlignLeft, AlignCenter, AlignRight, CircleHelp, Unlink, TableRowsSplit, TableColumnsSplit, LetterText} from 'lucide'
const glyph = {tags:Tags,hash:Hash,book:NotebookPen,down:ChevronDown,right:ChevronRight,search:Search,new:SquarePen,more:Ellipsis,x:X,plus:Plus,grip:GripVertical,
  h1:Heading1,h2:Heading2,h3:Heading3,p:Type,ul:List,ol:ListOrdered,task:SquareCheck,quote:Quote,pre:SquareCode,hr:Minus,table:Table2,
  up:ArrowUp,below:ArrowDown,copy:Copy,delete:Trash2,check:Check,undo:Undo2,redo:Redo2,archive:Archive,restore:ArchiveRestore,download:Download,
  import:FileUp,pin:Pin,unpin:PinOff,bold:Bold,italic:Italic,strike:Strikethrough,underline:Underline,highlight:Highlighter,link:Link,code:Code,
  page:FileText,paste:ClipboardPaste,enter:CornerDownLeft,left:AlignLeft,center:AlignCenter,alignright:AlignRight,help:CircleHelp,unlink:Unlink,
  row:TableRowsSplit,col:TableColumnsSplit,text:LetterText}
export const icon = key => createElement(glyph[key],{width:16,height:16,'stroke-width':1.8,'aria-hidden':'true'}).outerHTML
export const $ = id => document.getElementById(id)
export function el(tag, text, cls){
 const node=document.createElement(tag)
 if(cls)node.className=cls
 if(text)node.textContent=text
 return node
}
export function btn(label,key,action,show=false){
 const b=el('button')
 b.type='button'
 b.title=label
 b.setAttribute('aria-label',label)
 b.innerHTML=icon(key)
 if(show)b.append(el('span',label))
 b.onclick=action
 return b
}
document.querySelectorAll('[data-icon]').forEach(s=>s.innerHTML=icon(s.dataset.icon))
let timer
export function notify(msg,long=false){
 $('toast').textContent=msg
 $('toast').hidden=false
 clearTimeout(timer)
 timer=setTimeout(()=>$('toast').hidden=true,long?6400:2900)
}
const pop=$('pop')
export function place(node,rect,center=false){
 node.hidden=false
 const w=node.offsetWidth,h=node.offsetHeight
 const top=rect.bottom+6+h>innerHeight-8 && rect.top>h+10 ? rect.top-h-6 : rect.bottom+6
 node.style.top=Math.max(5,Math.min(innerHeight-h-6,top))+'px'
 node.style.left=Math.max(6,Math.min(innerWidth-w-6,center?(rect.left+rect.right-w)/2:rect.left))+'px'
}
let kind='', index=0, choices=[]
export const opened=()=>kind
export function close(){
 kind=''
 pop.hidden=true
 pop.removeAttribute('role')
 pop.replaceChildren()
 choices=[]
 $('bubble').hidden=true
}
export function menu(name,rect,items,heading,keyboard=false){
 close()
 kind=name
 pop.className=name
 pop.setAttribute('role',keyboard?'listbox':'menu')
 if(heading)pop.append(el('div',heading,'label'))
 index=0
 for(const [id,label,run,hint,disabled] of items){
  const b=btn(label,id,()=>{close();run()},true)
  if(hint)b.append(el('small',hint))
  b.setAttribute('role',keyboard?'option':'menuitem')
  b.disabled=!!disabled
  if(!b.disabled)choices.push(b)
  pop.append(b)
 }
 if(!items.length)pop.append(el('div','没有匹配的块','label'))
 pop.onmousedown=e=>e.preventDefault()
 pop.onpointermove=e=>{const n=choices.indexOf(e.target.closest('button'));if(n>=0)select(n)}
 if(keyboard)select(0)
 place(pop,rect)
}
function select(n){
 index=n
 choices.forEach((c,i)=>c.setAttribute('aria-selected',String(i===n)))
 choices[n]?.scrollIntoView({block:'nearest'})
}
export function navigate(e){
 if(!kind || e.isComposing || e.keyCode===229)return false
 if(e.key==='Escape'){e.preventDefault();close();return true}
 if(e.key==='ArrowDown'||e.key==='ArrowUp'){
  if(choices.length)select((index+(e.key==='ArrowUp'?-1:1)+choices.length)%choices.length)
 }else if(e.key==='Enter' && choices.length)choices[index].click()
 else return false
 e.preventDefault()
 return true
}
export function inputBox(name,label,initial,apply){
 close()
 kind=name
 pop.className='inputbox'
 pop.onmousedown=pop.onpointermove=null
 const form=el('form'),input=el(name==='md'?'textarea':'input')
 input.value=initial
 input.placeholder=name==='md'?'在这里粘贴 Markdown…':'https://'
 input.setAttribute('aria-label',label)
 const ok=btn(name==='md'?'导入为新笔记':'确定','check',null,true)
 ok.type='submit'
 const cancel=btn('取消','x',close,true)
 form.append(el('strong',label),input,cancel,ok)
 form.onsubmit=e=>{e.preventDefault();if(apply(input.value)!==false)close()}
 pop.append(form)
 place(pop,{top:50,bottom:50,left:10,right:innerWidth-10},true)
 input.focus()
 input.select()
}
document.addEventListener('pointerdown',e=>{
 if(!pop.contains(e.target)&&!$('bubble').contains(e.target))close()
},true)
window.addEventListener('resize',close)
document.addEventListener('keydown',e=>{
 if(e.isComposing||e.keyCode===229)return
 if(kind==='link'||kind==='md'||kind==='tags'){if(e.key==='Escape')close();return}
 if(navigate(e))e.stopPropagation()
},true)

