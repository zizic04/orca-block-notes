import './style.css'
import { createStore } from './store.js'
import { $,el,btn,icon,close,menu,opened,inputBox,notify } from './ui.js'
import { mount } from './editor.js'

const host=window.orca,notes=new Map(),dirty=new Map(),failures=new Set()
const pages=$('pages'),title=$('title'),rows=$('rows'),status=$('status')
let active,editor,mode='notes',filter='',archived=false,ready=false
const id=()=>Array.from(crypto.getRandomValues(new Uint32Array(4)),v=>v.toString(16).padStart(8,'0')).join('')
const empty=()=>({type:'doc',content:[{type:'paragraph'}]})
const blank=(parent=null)=>({id:id(),title:'',doc:empty(),updated:Date.now(),tags:[],parent,pinned:false,archived:false})
const nameOf=n=>n?.title.trim()||'未命名'
const sort=(a,b)=>Number(b.pinned)-Number(a.pinned)||b.updated-a.updated
const current=()=>notes.get(active)
function analyze(doc){
 const tags=new Set(),tasks=[],lines=[]
 function walk(node,path){
  if(['paragraph','heading','codeBlock'].includes(node.type)){
   const line=(node.content||[]).map(item=>item.text||'').join('')
   lines.push(line)
   if(node.type!=='codeBlock')for(const m of line.matchAll(/(?:^|[\s，。；、])#([\p{L}\p{N}_-]{1,32})(?=$|[^\p{L}\p{N}_-])/gu))tags.add(m[1])
   return
  }
  if(node.type==='taskItem'){
   const label=node.content[0].content?.map(c=>c.text||'').join('')||''
   tasks.push({label:label||'未命名任务',checked:node.attrs?.checked||false,path})
  }
  node.content?.forEach((x,i)=>walk(x,path.concat(i)))
 }
 walk(doc,[])
 return {tags:[...tags],tasks,text:lines.join(' ')}
}
const cache=new WeakMap()
function meta(n){
 if(!cache.has(n.doc))cache.set(n.doc,analyze(n.doc))
 return cache.get(n.doc)
}
const tagsFor=n=>[...new Set([...(n.tags||[]),...meta(n).tags])]
function setStatus(){
 if(!ready)return
 status.textContent=failures.size?'重试保存':dirty.size?'保存中…':active&&!persisted(current())?'草稿':'已保存'
 status.disabled=!failures.size
 status.classList.toggle('fail',!!failures.size)
 $('openCount').textContent=[...notes.values()].filter(n=>!n.archived).reduce((a,n)=>a+meta(n).tasks.filter(t=>!t.checked).length,0)||''
}
function persisted(n){return !n.temp}
const store=host?.storage&&createStore(host.storage,n=>{
 if(dirty.has(n.id))return
 store.accept(n)
 notes.set(n.id,n)
 if(active===n.id){
  const viewing=!pages.hidden
  show(n)
  if(viewing)list(mode,false,filter)
 }
 if(!pages.hidden)render()
 setStatus()
})
function persist(n){
 const next={...n,updated:Date.now()}
 if(n.temp && n.id===active)host.storage.set('active',active).catch(()=>{})
 delete next.temp
 notes.set(n.id,next)
 dirty.set(n.id,next)
 failures.delete(n.id)
 setStatus()
 return store.save(next).then(()=>{
  if(dirty.get(n.id)===next)dirty.delete(n.id)
  setStatus()
 }).catch(err=>{
  if(dirty.get(n.id)!==next)return
  if(err.code==='conflict'){
   dirty.delete(n.id)
   if(err.current){store.accept(err.current);notes.set(n.id,err.current)}else notes.delete(n.id)
   const copy={...next,id:id(),title:nameOf(next)+'（本地副本）'}
   if(active===n.id){active=copy.id;title.value=copy.title;fitTitle();host.storage.set('active',active).catch(()=>{})}
   notify('其他窗口修改了这篇笔记，已另存本地副本。',true)
   return persist(copy)
  }
  failures.add(n.id)
  setStatus()
  notify('笔记未保存。请重试或先导出，暂时不要关闭侧栏。',true)
 })
}
function retrySaves(){return Promise.all([...failures].map(k=>persist(notes.get(k))))}
status.onclick=retrySaves
function patch(fields){return persist({...current(),...fields})}
function fitTitle(){
 title.style.height='auto'
 title.style.height=title.scrollHeight+'px'
}
function props(){
 const n=current(),box=$('props')
 box.replaceChildren()
 const parent=notes.get(n.parent)
 if(parent)box.append(btn(nameOf(parent),'up',()=>show(parent),true))
 for(const tag of tagsFor(n)){
  const chip=btn(tag,'hash',()=>list('notes',false,tag),true)
  chip.className='tag'
  chip.style.setProperty('--tone',String([...tag].reduce((sum,c)=>sum+c.codePointAt(0),0)%6))
  chip.dataset.tone=chip.style.getPropertyValue('--tone')
  const wrap=el('div','','tag-pair')
  wrap.append(chip)
  if(n.tags?.includes(tag)){
   const x=btn('移除标签 '+tag,'x',()=>{patch({tags:current().tags.filter(t=>t!==tag)});props()})
   wrap.append(x)
  }else chip.title='来自正文，点击筛选同标签笔记'
  box.append(wrap)
 }
 const add=btn('添加标签','plus',addTags,true)
 add.className='add-tag'
 box.append(add)
}
function addTags(){
 inputBox('tags','添加标签','',str=>{
  const tags=str.split(/[\s,，、#＃]+/).filter(Boolean)
  if(!tags.length||tags.some(t=>t.length>32)){notify('请输入标签，多个标签用空格分开，每个不超过 32 字');return false}
  patch({tags:[...new Set([...(current().tags||[]),...tags])]});props()
 })
 const inp=$('pop').querySelector('input');inp.placeholder='选题  待拍  工作'
 const recent=[...new Set([...notes.values()].flatMap(tagsFor))].filter(t=>!tagsFor(current()).includes(t)).slice(0,8)
 if(recent.length){
  const bar=el('div','','known')
  for(const t of recent)bar.append(btn(t,'hash',()=>{inp.value+=(inp.value?' ':'')+t;inp.focus()},true))
  inp.after(bar)
 }
}
function children(){
 $('children').replaceChildren(...[...notes.values()].filter(n=>!n.archived&&n.parent===active).sort(sort)
  .map(n=>btn(nameOf(n),'page',()=>show(n),true)))
}
function hideList(){
 pages.hidden=true
 $('home').classList.remove('on')
 $('tasks').classList.remove('on')
 $('scroll').hidden=false
 $('foot').hidden=false
}
function show(n,focus=false){
 close();hideList()
 if(active && current()?.temp && n.id!==active)notes.delete(active)
 editor?.destroy()
 $('surface').replaceChildren()
 active=n.id;notes.set(n.id,n)
 title.disabled=false;title.value=n.title
 fitTitle();props();children()
 editor=mount(n.doc,ed=>{
   const before=tagsFor(current()).join('\n')
   patch({doc:ed.getJSON()})
   if(tagsFor(current()).join('\n')!==before)props()
 })
 $('scroll').scrollTop=0
 setStatus()
 if(!n.temp)host.storage.set('active',active).catch(()=>{})
 if(focus)title.focus()
}
function create(sub=false){
 if(!ready)return
 if(sub&&current().temp)patch({})
 const n=blank(sub?active:null)
 if(!sub)n.temp=true
 show(n,true)
 if(sub)persist(n)
}
function exportFile(md){
 const n=current(),heading=n.title.trim(),tags=n.tags?.map(t=>'#'+t).join(' ')||''
 const data=[heading&&(md?'# ':'')+heading,tags,md?editor.getMarkdown():editor.getText()].filter(Boolean).join('\n\n')
 if(!host.files?.saveAs){notify('当前窗口不支持导出');return}
 const suggestedName=nameOf(n).replace(/[\\/:*?"<>|\n]/g,'').slice(0,60)+(md?'.md':'.txt')
 host.files.saveAs({data,suggestedName,mimeType:md?'text/markdown':'text/plain'}).then(r=>{
  if(r.status==='saved')notify('已导出 '+suggestedName)
 }).catch(()=>notify('导出失败，请检查保存位置'))
}
function importMd(raw,filename=''){
 if(!raw.trim()){notify('请先输入内容');return false}
 if(new Blob([raw]).size>650000){notify('文件较大，请分篇导入');return false}
 const s=raw.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n')
 const heading=s.match(/^#\s+([^\n]+)\n?/)
 try{
  const text=s.slice(heading?.[0].length||0).trimStart()
  const doc=editor.markdown.parse(text.replace(/<(?!https?:\/\/)/gi,'&lt;'))
  const n={...blank(),title:heading?.[1].trim()||filename.replace(/\.[^.]+$/,'')||'',doc:doc.content?.length?doc:empty()}
  editor.schema.nodeFromJSON(n.doc).check()
  show(n);persist(n)
  notify('已导入为新笔记')
 }catch{notify('未能解析此文件，原件未改动');return false}
}
$('file').onchange=async e=>{
 const f=e.target.files[0];e.target.value=''
 if(!f)return
 if(f.size>650000){notify('文件较大，请分篇导入');return}
 try{importMd(await f.text(),f.name)}catch{notify('无法读取文件，请试试粘贴 Markdown')}
}
function addTask(){
 if(!ready)return
 hideList()
 const task={type:'taskList',content:[{type:'taskItem',attrs:{checked:false},content:[{type:'paragraph'}]}]}
 editor.view.focus()
 if(editor.isEmpty&&editor.state.doc.childCount===1&&editor.state.doc.firstChild.type.name==='paragraph')editor.chain().focus('start').toggleTaskList().run()
 else{
  const doc=editor.state.doc
  // Reuse the trailing paragraph Tiptap adds after a list.
  const end=doc.content.size, last=doc.lastChild
  const pos=last.type.name==='paragraph'&&!last.content.size?end-last.nodeSize:end
  const prev=doc.resolve(pos).nodeBefore
  if(prev?.type.name==='taskList'){
    editor.chain().insertContentAt(pos-1,task.content[0]).setTextSelection(pos+1).scrollIntoView().run()
  }else editor.chain().insertContentAt({from:pos,to:end},task).setTextSelection(pos+3).scrollIntoView().run()
 }
}
function position(doc,path){
 let pos=0,node=doc
 for(const i of path){
  if(node!==doc)pos++
  for(let j=0;j<i;j++)pos+=node.child(j).nodeSize
  node=node.child(i)
 }
 return pos
}
function switchTask(n,t){
 const original=notes.get(n.id)
 if(n!==original){render();return}
 if(active===n.id){
   const pos=position(editor.state.doc,t.path)
   const tr=editor.state.tr.setNodeAttribute(pos,'checked',!t.checked)
   editor.view.dispatch(tr)
 }else{
   const doc=structuredClone(n.doc)
   let node=doc
   for(const i of t.path)node=node.content[i]
   node.attrs={...node.attrs,checked:!t.checked}
   persist({...n,doc})
 }
 render()
}
function list(next='notes',focus=false,tag=''){
 if(!ready)return
 close()
 mode=next;archived=false;filter=tag
 $('scroll').hidden=true;$('foot').hidden=true;pages.hidden=false
 $('home').classList.toggle('on',next==='notes')
 $('tasks').classList.toggle('on',next==='tasks')
 $('query').value=''
 $('query').placeholder=mode==='notes'?'搜索标题、正文或标签':'搜索任务或笔记'
 $('all').textContent=mode==='notes'?'全部笔记':'全部任务'
 $('archive').textContent=mode==='notes'?'已归档':'未完成'
 render()
 if(focus)$('query').focus()
}
function render(){
 const q=$('query').value.trim().toLowerCase()
 const task=mode==='tasks'
 const all=[...notes.values()].filter(n=>!n.temp && !!n.archived===(!task&&archived)).sort(sort)
 const filters=$('filters')
 filters.replaceChildren()
 const tags=[...new Set(all.flatMap(tagsFor))]
 if(filter&&!tags.includes(filter))filter=''
 for(const t of tags){
  const b=btn(t,'hash',()=>{filter=filter===t?'':t;render()},true)
  b.classList.toggle('on',t===filter);filters.append(b)
 }
 $('archive').classList.toggle('on',archived)
 $('all').classList.toggle('on',!archived)
 rows.replaceChildren()
 const matches=all.filter(n=>(!filter||tagsFor(n).includes(filter))&&[nameOf(n),meta(n).text,...tagsFor(n).map(t=>'#'+t)].join(' ').toLowerCase().includes(q))
 if(task){
  const pairs=matches.flatMap(n=>meta(n).tasks.map(t=>({n,t}))).filter(({n,t})=>
    (!archived||!t.checked)&&[nameOf(n),t.label,...tagsFor(n).map(x=>'#'+x)].join(' ').toLowerCase().includes(q))
  for(const complete of [false,true]){
   const group=pairs.filter(({t})=>t.checked===complete)
   if(group.length)rows.append(el('div',(complete?'已完成':'待办')+'  '+group.length,'label'))
   for(const {n,t} of group){
    const row=el('div','','task-row'),box=el('input')
    box.type='checkbox';box.checked=t.checked
    box.setAttribute('aria-label','完成 '+t.label)
    box.onchange=()=>switchTask(n,t)
    const jump=el('button')
    jump.append(el('span',t.label),el('small',nameOf(n)))
    jump.onclick=()=>{
     show(notes.get(n.id))
     editor.chain().focus().setTextSelection(position(editor.state.doc,t.path)+2).scrollIntoView().run()
    }
    row.append(box,jump);rows.append(row)
   }
  }
 }else{
  const visited=new Set()
  function row(n,depth){
   if(visited.has(n.id))return
   visited.add(n.id)
   const wrap=el('div','','note-row'),b=el('button')
   b.style.paddingLeft=8+Math.min(depth,4)*15+'px'
   b.innerHTML=icon(n.pinned?'pin':'page')
   const words=el('div')
   words.append(el('strong',nameOf(n)))
   words.append(el('small',tagsFor(n).map(t=>'#'+t).join(' ')||meta(n).text.slice(0,70)||'空白笔记'))
   b.append(words)
   if(n.id===active)wrap.classList.add('current')
   b.onclick=()=>show(n)
   wrap.append(b)
   if(n.archived)wrap.append(btn('恢复','restore',()=>{persist({...n,archived:false});render()}))
   else wrap.append(btn(n.pinned?'取消置顶':'置顶',n.pinned?'unpin':'pin',()=>{persist({...n,pinned:!n.pinned});render()}))
   rows.append(wrap)
   for(const child of matches.filter(c=>c.parent===n.id))row(child,depth+1)
  }
  for(const n of matches.filter(n=>!matches.some(p=>p.id===n.parent)))row(n,0)
  for(const n of matches)row(n,0)
 }
 if(!rows.childElementCount)rows.append(el('div',q||filter?'没有匹配的内容':task?archived?'任务都完成了':'还没有任务':archived?'没有已归档的笔记':'还没有笔记','empty'))
 if(task)rows.append(btn('添加任务','plus',addTask,true))
 else if(!archived)rows.append(btn('新建页面','plus',()=>create(),true))
}
function activate(){
 $('new').onclick=()=>create()
 $('tasks').onclick=()=>!pages.hidden&&mode==='tasks'?hideList():list('tasks')
 $('addTask').onclick=addTask
 $('all').onclick=()=>{archived=false;render()}
 $('archive').onclick=()=>{archived=true;render()}
 $('home').onclick=()=>!pages.hidden&&mode==='notes'?hideList():list()
 $('search').onclick=()=>list('notes',true)
 $('query').oninput=render
 $('closePages').onclick=hideList
 $('export').onclick=()=>menu('export',$('export').getBoundingClientRect(),[
  ['download','Markdown 文件',()=>exportFile(true),'.md'],['text','纯文本文件',()=>exportFile(false),'.txt']
 ],'导出当前页',true)
 $('more').onclick=()=>{
  hideList()
  const n=current()
  menu('more',$('more').getBoundingClientRect(),[
   ['page','新建子页面',()=>create(true)],
   ['tags','添加标签',addTags],
   ['task','添加任务',addTask,'⌘ ↵'],
   [n.pinned?'unpin':'pin',n.pinned?'取消置顶':'置顶笔记',()=>patch({pinned:!n.pinned})],
   ['import','导入 Markdown 文件',()=>$('file').click()],
   ['paste','粘贴 Markdown',()=>inputBox('md','粘贴 Markdown','',importMd)],
   ['download','导出 Markdown',()=>exportFile(true)],
   [n.archived?'restore':'archive',n.archived?'恢复笔记':'归档笔记',()=>{
    patch({archived:!n.archived})
    if(!n.archived)show([...notes.values()].filter(x=>!x.archived).sort(sort)[0]||{...blank(),temp:true})
    notify(n.archived?'已恢复':'已归档，可在笔记列表恢复')
   },'',n.temp]
  ],nameOf(n),true)
 }
 title.oninput=()=>{fitTitle();patch({title:title.value})}
 title.onkeydown=e=>{
  if(!e.isComposing&&e.keyCode!==229&&e.key==='Enter'){e.preventDefault();editor.view.focus();editor.commands.focus('start')}
 }
 title.onpaste=e=>{
   const text=e.clipboardData?.getData('text/plain')
   if(text?.includes('\n')){e.preventDefault();title.setRangeText(text.replace(/\s+/g,' '),title.selectionStart,title.selectionEnd,'end');title.oninput()}
 }
 $('scroll').onclick=e=>{
   if(e.target===$('scroll')||e.target.tagName==='ARTICLE')editor.commands.focus('end')
 }
 window.addEventListener('resize',fitTitle)
 document.addEventListener('keydown',e=>{
   if(e.isComposing||e.keyCode===229||opened())return
   if(e.key==='Escape'){hideList();return}
   if(!(e.metaKey||e.ctrlKey)||e.altKey)return
   const key=e.key.toLowerCase()
   if(!['s','f','n'].includes(key))return
   e.preventDefault()
   if(key==='f')list('notes',true)
   else if(key==='n')create()
   else retrySaves().then(()=>{if(failures.size)throw Error();return store.flush()}).then(()=>notify(failures.size?'保存失败，请先导出':'已保存')).catch(()=>notify('保存失败，请先导出'))
 })
}
async function init(){
 if(!store)throw Error('请在 Orca 中打开')
 const [loaded,last]=await Promise.all([store.load(),host.storage.get('active')])
 for(const n of loaded)notes.set(n.id,n)
 const candidates=loaded.filter(n=>!n.archived)
 ready=true
 show(candidates.find(n=>n.id===last)||candidates[0]||{...blank(),temp:true})
 activate()
}
init().catch(e=>{console.error('无法载入笔记',e.name);status.textContent='重试';status.disabled=false;status.onclick=()=>location.reload();notify('无法载入笔记，请在 Orca 打开并重试。',true)})
