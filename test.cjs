const {chromium} = require("playwright")
const fs = require("node:fs")
const assert = require("node:assert/strict")

async function run() {
  const browser = await chromium.launch({channel:"chrome"})
  try {
    const page = await browser.newPage({viewport:{width:390,height:760},hasTouch:true})
    await page.setContent(`<style>body{margin:0;height:100vh;color:white;--text-normal:white}button{color:inherit}*{box-sizing:border-box}</style><body class="theme-dark"><div class="view-content"></div></body>`)
    await page.addStyleTag({content:`body {--navbar-height:52px} button {border-radius:99px}
      h1 {font-family:serif;border-bottom:1px solid}
      .mobile-navbar {position:fixed; bottom:32px; height:52px; left:10%; width:80%; background:#333; border-radius:30px}`})
    await page.evaluate(()=>document.body.appendChild(document.createElement("div")).className="mobile-navbar")
    await page.evaluate(()=>{
      document.querySelector(".view-content").outerHTML = '<div class="workspace-leaf mod-active" style="height:100%"><div class="view-header">Notes</div><div class="view-content"></div></div>'
    })
    await page.addStyleTag({path:"styles.css"})
    await page.addScriptTag({path:"node_modules/lucide/dist/umd/lucide.min.js"})
    await page.evaluate(() => {
      window.module = {}
      window.require = () => ({
        Plugin:class {}, Modal:class {}, MarkdownView:class {},
        ItemView:class {constructor(leaf){this.leaf=leaf;this.contentEl=document.querySelector(".view-content")}},
        Platform:{isMobile:true}, normalizePath:p=>p.replace(/^\/+/,""),
        setIcon:(b,name)=>{
          b.replaceChildren()
          b.appendChild(document.createElement("i")).dataset.lucide=name
          lucide.createIcons({icons:lucide.icons,root:b})
        }
      })
    })
    await page.addScriptTag({content:fs.readFileSync("main.js","utf8")})
    await page.evaluate(async () => {
      const plugin = new module.exports()
      const files = ["Linear algebra","Research links","Weekend plans","Vocabulary","Design references","Untitled"].map((basename,i)=>({
        path:basename+".md",basename,stat:{mtime:Date.now()-i*36000000},parent:{path:"/"}
      }))
      const root = {path:"/",children:[...files]}
      const folder = (parent,name) => {
        const path = parent === root ? name : `${parent.path}/${name}`
        const child = {name,path,parent,children:[]}
        parent.children.push(child)
        return child
      }
      const study = folder(root,"Study")
      const math = folder(study,"Math")
      folder(math,"Proofs")
      folder(root,"Inbox")
      for (const parent of [study,math]) {
        const basename = parent.name + " index"
        const file = {parent,basename,path:`${parent.path}/${basename}.md`,stat:{mtime:Date.now()}}
        files.push(file)
        parent.children.push(file)
      }
      const leaf = {getViewState:()=>({}),openFile:async file=>window.opened=file.path}
      const workspace = {on(){}, onLayoutReady(){},getLeavesOfType:()=>[leaf],getLeaf:()=>leaf,getActiveFile:()=>null,getActiveViewOfType:()=>null}
      plugin.app = {workspace,vault:{on(){},getMarkdownFiles:()=>files,getAbstractFileByPath:p=>files.find(f=>f.path===p),create:async path=>({path})},fileManager:{getNewFileParent:()=>({path:"/"})}}
      plugin.app.vault.getRoot = () => root
      plugin.app.vault.cachedRead = async file=>`---\ntag: demo\n---\n# ${file.basename}\nReview the next chapter`
      for (const file of files) {
        file.stat.size=100
        Object.assign(file,{extension:"md",name:file.basename+".md"})
      }
      plugin.loadData = async()=>({pins:["Research links.md"]})
      plugin.saveData = async data=>window.saved=data
      plugin.registerView = (_,fn)=>leaf.view=fn(leaf)
      for(const name of ["addCommand","addRibbonIcon","register","registerEvent"]) plugin[name]=()=>{}
      await plugin.onload()
      leaf.view.app=plugin.app
      await leaf.view.onOpen()
    })
    const click = name=>page.getByRole("button",{name,exact:true}).click({timeout:2000})
    const menu = async name=>{await click("More"); await click(name)}
    assert.equal(await page.locator(".mobile-navbar").isVisible(),false)
    assert.equal(await page.locator(".view-header").isVisible(),false)
    assert.match(await page.locator(".tn-open").first().innerText(),/Review the next chapter/)
    assert.equal(await page.locator(".tn-count").innerText(),"6 Notes")
    const host = await page.locator(".tn-dock").boundingBox()
    await page.screenshot({path:"/tmp/touch-dark.png"})
    await page.locator(".tn-list").evaluate(list=>list.scrollTop=list.scrollHeight)
    const last = await page.locator(".tn-row").last().boundingBox()
    assert.ok(last.y + last.height <= host.y,"Last note is covered")
    await page.locator(".tn-list").evaluate(list=>list.scrollTop=0)
    const heading = () => page.locator("h1").innerText()
    assert.equal(await heading(),"Folders")
    assert.equal(await page.locator(".tn-open").count(),6)
    await click("Study")
    assert.deepEqual(await page.locator(".tn-open span").allInnerTexts(),["Study index"])
    await click("Math")
    assert.deepEqual(await page.locator(".tn-open span").allInnerTexts(),["Math index"])
    await click("Proofs")
    assert.equal(await page.locator(".tn-open").count(),0)
    await click("New note")
    assert.equal(await page.evaluate(()=>window.opened),"Study/Math/Proofs/Untitled.md")
    await click("Back to Math")
    assert.equal(await heading(),"Math")
    await menu("Notes")
    await page.screenshot({path:"/tmp/touch-notes.png"})
    assert.equal(await page.locator(".tn-open span").first().innerText(),"Research links")
    await menu("Search")
    await page.locator("input").fill("algebra")
    assert.equal(await page.locator(".tn-open").count(),1)
    await click("Linear algebra")
    assert.equal(await page.evaluate(()=>window.opened),"Linear algebra.md")
    await menu("Pinned")
    assert.equal(await page.locator(".tn-open").count(),1)
    await menu("Folders")
    assert.equal(await heading(),"Folders")
    await click("New note")
    assert.equal(await page.evaluate(()=>window.opened),"Untitled 1.md")
    await menu("Settings")
    await page.locator("input[type=checkbox]").first().click()
    assert.equal(await page.evaluate(()=>window.saved.options.startup),false)
    await menu("Show app controls")
    assert.equal(await page.locator(".mobile-navbar").isVisible(),true)
    assert.equal(await page.locator(".view-header").isVisible(),true)
    console.log("Mobile home, search, opening, pins, folders, capture and settings passed (mock vault)")
  } finally {await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1})