// Run from the repository root after building the branded app.
// node web/rgos/fast-start-measure.mjs --app ./rgos --device both
// Add --device phone --shots DIRECTORY for preview/ready layout pairs.
// Use a separate run without shots for timings, since capture takes time.
// One JSON record per launch. This measures navigation in Chrome, not iOS
// process startup, Safari, an actual Access challenge or edge compression.
// Each device installs once at /, then a fresh browser process reuses that
// profile with a valid session ("cold") and after a worker restart ("renew").
// For medians use --repeat 3. The provider availability probe takes a fixed
// --provider-ms 150 by default. CDP throttles the page, not SW installation.
// Times are ms since navigation, rates in Mbps, and sizes in bytes. Shell
// totals include the main document, excluding API and worker-only requests.
// Phone uses iOS navigator.standalone. Chrome may ignore display-mode.
import { chromium } from '@playwright/test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash, generateKeyPairSync, randomBytes, randomUUID, sign, X509Certificate } from 'node:crypto'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer } from 'node:https'
import { join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { parseArgs } from 'node:util'

const {values: flags} = parseArgs({options: {
  app:{type:'string', default:resolve(import.meta.dirname,'../../rgos')},
  dist:{type:'string'}, shots:{type:'string'}, device:{type:'string',default:'both'}, turns:{type:'string',default:'600'},
  'provider-ms':{type:'string',default:'150'}, channel:{type:'string', default:'chrome'}, repeat:{type:'string',default:'1'},
}})
const providerMs=Number(flags['provider-ms'])
assert(Number.isInteger(providerMs) && providerMs>=0 && providerMs<10000)
const turns = Number(flags.turns), repeat = Number(flags.repeat)
assert(Number.isInteger(turns) && turns>=20 && turns<=20000)
assert(Number.isInteger(repeat) && repeat>=1 && repeat<=10)
assert(['phone','mac','both'].includes(flags.device))
const app = resolve(flags.app), dist = resolve(flags.dist ?? process.env.RGOS_TEST_DIST ?? join(app, 'dist'))
assert(readFileSync(join(dist,'index.html'),'utf8').includes('Rhare OS'), 'Build the branded web client first')
const {createApp} = await import(join(app,'server/http.mjs'))
const {createRuntime} = await import(join(app,'server/runtime.mjs'))
const {createAccess} = await import(join(app,'server/access.mjs'))
process.umask(0o077)
if (flags.shots) mkdirSync(flags.shots,{recursive:true})
const dir = mkdtempSync(resolve('.fast-start-'))
const path = join(dir,'chat.sqlite')
const order = ['claude','chatgpt']
const open = () => createRuntime({
  path, memoryOptions:{env:{}},
  availability:async()=>{
    await new Promise(resolve=>setTimeout(resolve,providerMs))
    return Object.fromEntries(order.map(id=>[id,{ready:true}]))
  },
  runWithFallback:async()=>{throw Error('No provider in this benchmark')},
})

// As in history-smoke, populate completed local turns without simulating
// hundreds of conversations with an AI. Use real app IDs and permissions.
async function seed() {
  const runtime = open(), threads = []
  try {
    for (const name of 'Archive Studio Field Finance Scout Design Launch Research Travel Retail Events Planning Supplies Testing Photos Writing'.split(' ')) {
      const ids = await runtime.action({type:'createBot', name, order,
        instructions:('Review the sample '+name+' project. Write brief plans and explain what still needs checking. ').repeat(16).trim()})
      threads.push(ids)
    }
    for (let n=0;n<4;n++) {
      const botIds = threads.slice(n*4,n*4+4).map(t=>t.botId)
      const {threadId} = await runtime.action({type:'createGroup',title:'Team '+(n+1),botIds})
      threads.push({threadId,botId:botIds[0]})
    }
  } finally {runtime.close()}
  const db = new DatabaseSync(path)
  try {
    const run = db.prepare("INSERT INTO runs VALUES(?,?,?,NULL,NULL,'done',?)")
    const message = db.prepare("INSERT INTO messages VALUES(?,?,?,?,?,?,'done',?)")
    const job = db.prepare("INSERT INTO jobs VALUES(?,?,NULL,?,?,NULL,0,'done',0)")
    const grant = db.prepare('INSERT INTO job_permissions VALUES(?,?,?)')
    const bump = db.prepare('UPDATE threads SET updatedAt=? WHERE id=?')
    db.exec('BEGIN IMMEDIATE')
    for (let i=0;i<turns;i++) {
      const {threadId,botId} = threads[(turns-i-1)%threads.length]
      const at = Date.UTC(2026,9,1)+i*60000
      const request = 'Can you review sample item '+i+' and outline the next steps for the spring exhibition?'
      const answer = 'Sample report '+i+'. We have '+(100+i%48)+' seats reserved for opening night.\n\n'+
        '1. **Check the guest list.** Confirm each booking against the list from the gallery.\n'+
        '2. Leave room for '+(5+i%15)+' visitors at the north door. Put a copy of the program on each seat.\n'+
        '3. Check the lights in room '+(1+i%9)+' before the first group arrives.'
      const id=randomUUID(), reply=randomUUID(), jobId=randomUUID()
      run.run(id,threadId,randomUUID(),at)
      message.run(randomUUID(),threadId,id,null,request,null,at)
      message.run(reply,threadId,id,botId,answer,order[0],at+1000)
      job.run(jobId,id,reply,request)
      grant.run(jobId,botId,JSON.stringify(order))
      bump.run(at+1000,threadId)
    }
    db.exec('COMMIT')
  } finally {db.close()}
}

// Local Access fixture from auto-update-smoke. A test issuer stands in for
// the gateway. The real verifier, app login and session cookie remain in use.
function identity() {
  const pem = join(dir,'cert.pem'), key = join(dir,'key.pem')
  execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-days','1',
    '-keyout',key,'-out',pem,'-subj','/CN=localhost'],{stdio:'ignore'})
  const cert=readFileSync(pem)
  const pub = new X509Certificate(cert).publicKey.export({type:'spki',format:'der'})
  const pin = createHash('sha256').update(pub).digest('base64')
  const team='demo.cloudflareaccess.com',audience='a'.repeat(64),email='owner@example.test'
  const signer=generateKeyPairSync('rsa',{modulusLength:2048})
  const jwks={keys:[{...signer.publicKey.export({format:'jwk'}),kid:'one'}]}
  const now=Math.floor(Date.now()/1000)
  const encode = o=>Buffer.from(JSON.stringify(o)).toString('base64url')
  const data=encode({alg:'RS256',kid:'one'})+'.'+encode({
    iss:'https://'+team,aud:[audience],type:'app',email,iat:now-10,exp:now+3600,nonce:'one',
  })
  return {
    tls:{cert,key:readFileSync(key)},pin,secret:randomBytes(32).toString('hex'),
    assertion:data+'.'+sign('RSA-SHA256',Buffer.from(data),signer.privateKey).toString('base64url'),
    verifier:()=>createAccess({team,audience,email},{path:join(dir,'signed-out.json'),load:async()=>jwks}),
  }
}

async function serve(access,port=0) {
  const runtime=open(), server=createServer(access.tls)
  server.listen(port,'127.0.0.1')
  await once(server,'listening')
  port=server.address().port
  const origin='https://127.0.0.1:'+port
  const hits=[]
  server.on('request',(req,res)=>{
    const start=performance.now(), path=req.url.split('?')[0], navigation=req.headers['sec-fetch-mode']==='navigate'
    res.once('finish',()=>hits.push({path,navigation,fullState:req.url==='/api/state',status:res.statusCode,serverMs:Math.round(performance.now()-start)}))
  })
  createApp({runtime,server,dist,origin,secret:access.secret,access:access.verifier(),
    push:{publicKey:null},subscribe:()=>()=>{},linkPreviews:{close(){}}})
  return {origin,port,hits,async close(){
    const end=once(server,'close')
    server.close()
    server.closeAllConnections()
    await end
    runtime.close()
  }}
}

// Record the first rendering opportunity after the content appears, without
// Playwright round-trip times. Require a visible target, not a hidden drawer.
function instrument(phone) {
  if (phone) Object.defineProperty(navigator,'standalone',{value:true})
  window.startingChat=JSON.parse(localStorage.getItem('rhare.last-chat')??'null')
  performance.setResourceTimingBufferSize(1000)
  const marks = window.launchMarks = {}
  const remember = (key) => { marks[key] ??= Math.round(performance.now()) }
  const visible = el => {
    if (!el || !el.checkVisibility({checkOpacity:true,checkVisibilityCSS:true})) return false
    const box=el.getBoundingClientRect()
    const clip=el.closest('.open-lines,.open-list,.stream,.roster')?.getBoundingClientRect()
    const left=Math.max(0,box.left,clip?.left??0),top=Math.max(0,box.top,clip?.top??0)
    const right=Math.min(innerWidth,box.right,clip?.right??innerWidth)
    const bottom=Math.min(innerHeight,box.bottom,clip?.bottom??innerHeight)
    if (right<=left || bottom<=top) return false
    const hit=document.elementFromPoint((left+right)/2,(top+bottom)/2)
    // An inert opening screen is painted but excluded from hit testing.
    return el.contains(hit) || !!el.closest('#opening[inert]')
  }
  const check = () => {
    const row=document.querySelector('.roster .chat-link')
    const chat=document.querySelector('.stream article')
    if (row) remember('sidebarMounted')
    if (chat) remember('chatMounted')
    const opening=document.getElementById('opening')
    if (opening) {
      if (!marks.sidebarPreview && [...opening.querySelectorAll('[data-fast-sidebar]')].some(visible)) remember('sidebarPreview')
      if (!marks.chatPreview && [...opening.querySelectorAll('[data-fast-chat]')].some(visible)) remember('chatPreview')
      if (row || chat) remember('overlap')
    }
    if (!opening && visible(document.querySelector('.welcome .app-mark'))) remember('logo')
    if (marks.logo && !document.querySelector('.welcome .app-mark')) remember('logoGone')
    if (!opening && !marks.sidebar && visible(row)) remember('sidebar')
    if (!opening && chat && !marks.chat && !document.querySelector('.workspace.drawer-open')) {
      const stream=document.querySelector('.stream')
      const box=stream.getBoundingClientRect()
      const shown=document.elementFromPoint((box.left+box.right)/2,(box.top+box.bottom)/2)
      if (stream.contains(shown) && [...stream.querySelectorAll('article')].reverse().some(visible)) remember('chat')
    }
    if (!marks.chatMounted || !marks.sidebarMounted || !(marks.chat || marks.sidebar)) requestAnimationFrame(check)
  }
  requestAnimationFrame(check)
}

function metrics() {
  const p = performance
  const [nav]=p.getEntriesByType('navigation')
  const paint = name=>Math.round(p.getEntriesByName(name)[0]?.startTime) || null
  const saved=window.startingChat
  return {
    displayMode:matchMedia('(display-mode: standalone)').matches, standalone:navigator.standalone===true,
    controlled:!!navigator.serviceWorker.controller,
    hadSavedChat:!!saved, rememberedChat:!!saved && location.pathname==='/n/'+saved,
    marks:{firstPaint:paint('first-paint'),firstContentfulPaint:paint('first-contentful-paint'),
      interactive:Math.round(nav.domInteractive),domContentLoaded:Math.round(nav.domContentLoadedEventEnd),...window.launchMarks},
    files:[nav,...p.getEntriesByType('resource')].filter(r=>r.name.startsWith(location.origin+'/')).map(r=>({
      path:r===nav?'/':new URL(r.name).pathname,status:r.responseStatus,since:new URL(r.name).searchParams.has('since'),
      start:Math.round(r.startTime),request:Math.round(r.requestStart),headers:Math.round(r.responseStart),end:Math.round(r.responseEnd),
      encoded:r.encodedBodySize,decoded:r.decodedBodySize,transfer:r.transferSize,
    })),
  }
}

async function launch(device,phase,server,access,profile,sample) {
  const phone=device==='phone'
  const cpu=phone?4:1, latency=phone?150:40, down=phone?4:20, up=phone?1:5
  const context=await chromium.launchPersistentContext(profile,{
    headless:true, channel:flags.channel, serviceWorkers:'allow',
    args:['--ignore-certificate-errors-spki-list='+access.pin,'--disable-background-networking'],
    viewport:phone?{width:390,height:844}:{width:1280,height:800},
    ...(phone?{isMobile:true,hasTouch:true,deviceScaleFactor:3,
      userAgent:'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148'}:{}),
    extraHTTPHeaders:{'cf-access-jwt-assertion':access.assertion},
  })
  try {
    const page=context.pages()[0]??await context.newPage()
    page.setDefaultTimeout(45000)
    const cdp=await context.newCDPSession(page)
    await cdp.send('Network.enable')
    await cdp.send('Network.emulateNetworkConditions',{offline:false,latency,
      downloadThroughput:down*125000,uploadThroughput:up*125000})
    await cdp.send('Emulation.setCPUThrottlingRate',{rate:cpu})
    if (phone) await cdp.send('Emulation.setEmulatedMedia',{features:[{name:'display-mode',value:'standalone'}]})
    const responses=[]
    cdp.on('Network.responseReceived',({response:r,type})=>{
      if (r.url.startsWith(server.origin+'/')) responses.push({
        path:type==='Document'?'/':new URL(r.url).pathname,sw:r.fromServiceWorker===true,disk:r.fromDiskCache===true,
      })
    })
    const errors=[]
    page.on('pageerror',err=>errors.push(err.message))
    await page.addInitScript(instrument,phone)
    server.hits.length=0
    await page.goto(server.origin+'/',{waitUntil:'domcontentloaded'})
    const capture=phone && flags.shots
    const shot=stage=>page.screenshot({path:join(flags.shots,device+'-'+phase+'-'+sample+'-'+stage+'.png')})
    if (capture) {
      await page.waitForFunction(()=>window.launchMarks?.chatPreview || window.launchMarks?.sidebarPreview ||
        window.launchMarks?.sidebar || window.launchMarks?.chat)
      const preview=page.locator('#opening [data-fast-chat], #opening [data-fast-sidebar]')
      assert(await preview.count(),'No visible preview to capture. Use a phone build with the opening view.')
      await shot('preview')
      assert(await preview.count(),'Preview ended during capture. Repeat with more --turns.')
    }
    await page.waitForFunction(()=>window.launchMarks?.chatMounted && window.launchMarks.sidebarMounted &&
      (window.launchMarks.chat || window.launchMarks.sidebar),null,{polling:100})
    await page.waitForFunction(()=>performance.getEntriesByType('resource').some(
      r=>new URL(r.name).pathname==='/api/state' && r.responseStatus===200),null,{polling:100})
    await page.waitForFunction(async()=>(await navigator.serviceWorker.getRegistration())?.active?.state==='activated',null,{polling:250})
    // Chromium may finish activation before its profile has flushed the
    // registration. Give it a quiet interval before the first process exit.
    if (phase==='install') await page.waitForTimeout(3500)
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))))
    if (capture) await shot('ready')
    const {files,marks,...info}=await page.evaluate(metrics)
    const relevant=files.filter(f=>['/api/state','/api/login/access','/api/start','/api/access'].includes(f.path))
    const hits=server.hits.slice()
    for (const f of files) {
      const i=responses.findIndex(r=>r.path===f.path)
      if (i>=0) Object.assign(f,responses.splice(i,1)[0])
      const j=hits.findIndex(h=>h.path===f.path && h.status===f.status)
      if (j>=0 && !f.sw) f.serverMs=hits.splice(j,1)[0].serverMs
      if (f.path==='/api/state' && f.since) f.path+='?since'
    }
    const shell=files.filter(f=>!f.path.startsWith('/api/'))
    const totals=at=>{
      const done=shell.filter(f=>f.end<=at)
      return {files:done.length,decoded:done.reduce((s,r)=>s+r.decoded,0),
        transfer:done.reduce((s,r)=>s+r.transfer,0),sw:done.filter(r=>r.sw).length}
    }
    const firstContent=Math.min(...['chatPreview','sidebarPreview','sidebar','chat'].map(k=>marks[k]??Infinity))
    console.log(JSON.stringify({device,phase,sample,turns,cpu,latency,down,up,providerMs,...info,marks,firstContent,
      beforePaint:totals(marks.firstPaint),beforeFCP:totals(marks.firstContentfulPaint),
      beforeContent:totals(firstContent),workerGotNavigation:server.hits.some(hit=>hit.navigation),
      requests:relevant,shell,errors}))
    assert(!errors.length, errors.join('\n'))
    assert.equal(server.hits.filter(hit=>hit.fullState && hit.status===200).length,1,
      'Expected one successful full state per launch, excluding sign-in challenges and incremental refreshes')
    if (phase!=='install') assert(info.controlled,'Expected installed service worker')
  } finally {await context.close()}
}

let server
try {
  await seed()
  const access=identity()
  server=await serve(access)
  for (const device of flags.device==='both'?['phone','mac']:[flags.device]) {
    const profile=join(dir,device)
    await launch(device,'install',server,access,profile,0)
    for (let sample=1;sample<=repeat;sample++) {
      await launch(device,'cold',server,access,profile,sample)
      const port=server.port
      await server.close()
      server=undefined
      server=await serve(access,port)
      await launch(device,'renew',server,access,profile,sample)
    }
  }
} finally {
  await server?.close()
  rmSync(dir,{recursive:true,force:true})
}
