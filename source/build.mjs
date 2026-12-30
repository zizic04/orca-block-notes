import { build } from 'esbuild'
import fs from 'node:fs'
fs.mkdirSync('dist/panel',{recursive:true})
fs.copyFileSync('../panel/index.html','dist/panel/index.html')
const {metafile}=await build({entryPoints:['src/main.js'],bundle:true, minify:true, legalComments:'eof',metafile:true,format:'iife',target:'chrome120',outfile:'dist/panel/app.js'})
const deps = new Set(Object.keys(metafile.inputs).filter(f=>f.startsWith('node_modules/')).map(file=>{
  const parts=file.split('/')
  return parts.slice(0,parts[1].startsWith('@')?3:2).join('/')
}))
const credits=[]
for(const path of [...deps].sort()){
 const pkg=JSON.parse(fs.readFileSync(path+'/package.json'))
 const file=fs.readdirSync(path).find(f=>/^licen[cs]e(\.\w+)?$/i.test(f))
 credits.push(pkg.name+' '+pkg.version+' — '+pkg.license+'\n'+(file?fs.readFileSync(path+'/'+file,'utf8'):''))
 if (!file) console.log('Check license',path)
}
if (!deps.size) throw new Error('Use npm ci inside source before building')
fs.writeFileSync('dist/NOTICES.txt',credits.join('\n\n'))
console.log(Object.keys(metafile.outputs),fs.statSync('dist/panel/app.js').size+' bytes',deps.size+' dependencies')
