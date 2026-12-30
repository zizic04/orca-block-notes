// Offline fixture only. Uses the built panel, with a fresh isolated Orca mock per run.
const assert = require('node:assert/strict')
const path = require('node:path')
const {pathToFileURL} = require('node:url')
const {chromium} = require('playwright')
const entry = pathToFileURL(path.join(__dirname,'dist/panel/index.html')).href

function installHost() {
  const subscribers = new Set()
  const prefix = 'test.orca.storage.'
  window.exportsSeen = []
  const notify = key => setTimeout(() => subscribers.forEach(fn => fn({key})), 0)
  window.orca = {
    theme:{colorScheme:'light'},
    storage:{
      async get(key){return JSON.parse(localStorage.getItem(prefix + key))},
      async set(key,value){
        const raw = JSON.stringify(value)
        if(localStorage.getItem(prefix + key) === raw) return
        localStorage.setItem(prefix + key,raw)
        notify(key)
      },
      async keys(){return Object.keys(localStorage).filter(k=>k.startsWith(prefix)).map(k=>k.slice(prefix.length))},
      async delete(key){localStorage.removeItem(prefix + key);notify(key)},
      onDidChange(fn){subscribers.add(fn);return {dispose:()=>subscribers.delete(fn)}}
    },
    files:{async saveAs(opts){window.exportsSeen.push(opts);return {status:'saved'}}}
  }
}

async function run(){
  const browser = await chromium.launch({channel:'chrome',headless:true})
  const errors = []
  try{
    const ctx = await browser.newContext({
      viewport:{width:390,height:690},offline:true,acceptDownloads:false,
      colorScheme:'light',locale:'zh-CN',reducedMotion:'reduce',serviceWorkers:'block'
    })
    await ctx.addInitScript(installHost)
    await ctx.route(/^https?:/, r=>{errors.push('Unexpected network request');return r.abort()})
    const p = await ctx.newPage()
    p.setDefaultTimeout(8000)
    p.on('pageerror',e=>errors.push(e.message))
    for(const kind of ['websocket','popup','download'])p.on(kind,()=>errors.push('Unexpected ' + kind))
    const b = (label,root=p) => root.getByRole('button',{name:label,exact:true}).first()
    const title = p.locator('#title')
    const props = p.locator('#props')
    const filters = p.locator('#filters')
    const rows = p.locator('#rows')
    const ed = p.locator('.tiptap[contenteditable=true]').first()
    const checks = ed.locator('input[type=checkbox]')
    const waitTitle = s=>p.waitForFunction(expected=>document.querySelector('#title')?.value===expected,s)
    const clickMore = async label=>{
      await b('更多操作').click()
      await p.locator('#pop button').filter({hasText:label}).first().click()
    }
    const addTags = async str=>{
      await b('添加标签',props).click()
      const input=p.locator('#pop form input')
      await input.fill(str)
      await b('确定',p.locator('#pop')).click()
      await input.waitFor({state:'hidden'})
    }
    const first='厨房里的四季'
    const subject='山野短片 · 风从哪来'
    const body=[
      '# '+subject,
      '## 开场旁白',
      '天还没亮，我们就把话筒架在了山口。等了四十分钟，耳机里终于有了声音。',
      '> 风来的时候，最先听见它的是一片叶子。',
      '## 镜头设计',
      '**近景**　叶尖的水珠落下，带出第一声鸟鸣。',
      '**远景**　沿着风吹过的方向，慢慢推向山谷。',
      '## 出发前'
    ].join('\n\n')
    const tasks = ['确认日出时间和徒步路线','带上防风罩，补录一段松涛']
    const visibleNames=()=>rows.locator('.note-row strong').allTextContents()
    async function checkProject(){
      await waitTitle(subject)
      await ed.getByText('开场旁白',{exact:true}).waitFor()
      assert.equal(await checks.count(),2)
      assert(await checks.first().isChecked())
      assert(!(await checks.nth(1).isChecked()))
      for(const task of tasks)assert((await ed.innerText()).includes(task))
      for(const tag of ['短片','分镜','待拍'])await b(tag,props).waitFor()
      assert.equal(await ed.locator('blockquote').count(),1)
      assert.equal(await ed.locator('h2').count(),3)
      assert.equal(await ed.locator('strong').count(),2)
    }
    await p.goto(entry)
    await ed.waitFor()
    await title.fill(first)
    await ed.click({position:{x:12,y:8}})
    await p.keyboard.insertText('一颗番茄的夏天。 #厨房')
    await b('厨房',props).waitFor()
    await addTags('短片，待拍 #短片')
    await b('短片',props).waitFor()
    assert.equal(await props.locator('.tag').count(),3)
    await b('待拍',props).hover()
    await b('移除标签 待拍',props).click()
    await b('待拍',props).waitFor({state:'hidden'})
    assert.equal(await props.locator('.tag').count(),2)
    console.log('PASS multi-tag entry, deduplication, body hashtag and manual removal')

    await clickMore('粘贴 Markdown')
    await p.locator('#pop form textarea').fill(body)
    await b('导入为新笔记').click()
    await waitTitle(subject)
    await addTags('短片 分镜 待拍')
    for(let i=0;i<tasks.length;i++){
      await p.locator('#addTask').click()
      await checks.nth(i).waitFor({state:'attached'})
      await p.waitForFunction(()=>document.activeElement?.classList.contains('tiptap'))
      await p.keyboard.insertText(tasks[i])
      await ed.getByText(tasks[i],{exact:true}).first().waitFor()
    }
    await checks.first().click()
    await checkProject()
    await b('短片',props).click()
    await rows.locator('.note-row').first().waitFor()
    assert.deepEqual((await visibleNames()).sort(),[first,subject].sort())
    await b('厨房',filters).click()
    assert.deepEqual(await visibleNames(),[first])
    await b('待拍',filters).click()
    assert.deepEqual(await visibleNames(),[subject])
    await rows.getByText(subject,{exact:true}).first().click()
    await checkProject()
    await p.waitForFunction(()=>document.querySelector('#status').textContent==='已保存')
    console.log('PASS Markdown paste, two tasks, completion, cross-note filtering by hashtag and manual tag')

    await p.reload()
    await ed.waitFor()
    await checkProject()
    await p.mouse.move(1,1)
    await p.evaluate(async()=>{
      document.activeElement?.blur()
      document.getSelection()?.removeAllRanges()
      document.querySelector('#scroll').scrollTop=0
      await document.fonts.ready
      await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))
    })
    assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'horizontal overflow')
    await p.screenshot({path:path.join(__dirname,'preview.png'),animations:'disabled',caret:'hide'})
    console.log('PASS reload and preview.png',await p.locator('#scroll').evaluate(x=>({visible:x.clientHeight,content:x.scrollHeight})))

    await clickMore('导出 Markdown')
    await p.waitForFunction(()=>window.exportsSeen.length===1)
    const out=await p.evaluate(()=>window.exportsSeen[0])
    assert.equal(out.mimeType,'text/markdown')
    assert.equal(out.suggestedName,subject+'.md')
    assert(out.data.includes('# '+subject))
    for(const s of ['#短片','#待拍','#分镜','## 开场旁白','> 风来的时候',...tasks])assert(out.data.includes(s),s)
    assert.match(out.data,/\[[xX]\] 确认日出/)
    assert.match(out.data,/\[ \] 带上防风罩/)
    await p.locator('#file').setInputFiles({name:'回读.md',mimeType:'text/markdown',buffer:Buffer.from(out.data,'utf8')})
    await p.waitForFunction(()=>Object.keys(localStorage).filter(k=>k.startsWith('test.orca.storage.note.')).length===3)
    await checkProject()
    await b('全部笔记').click()
    await b('厨房',filters).click()
    assert.deepEqual(await visibleNames(),[first])
    await b('待拍',filters).click()
    assert.deepEqual(await visibleNames(),[subject,subject])
    assert.deepEqual(errors,[])
    console.log('PASS Markdown export and file reimport, heading, tags, tasks, original preserved, no network')
  }catch(e){
    if(errors.length)console.error(errors)
    throw e
  }finally{await browser.close()}
}
run().catch(error=>{console.error(error);process.exitCode=1})
