const {chromium} = require("playwright")
const fs = require("node:fs")
const assert = require("node:assert/strict")

async function run() {
  const browser = await chromium.launch({channel:"chrome"})
  try {
    const page = await browser.newPage({viewport:{width:390,height:760},hasTouch:true})
    await page.setContent(`<style>body{margin:0;height:100vh;color:white;--text-normal:white}button{color:inherit}*{box-sizing:border-box}</style><body class="theme-dark"><div class="view-content"></div></body>`)
    await page.addStyleTag({path:"styles.css"})
    await page.addScriptTag({path:"node_modules/lucide/dist/umd/lucide.min.js"})
    await page.evaluate(() => {
      window.module = {}
      window.require = () => ({
        Plugin:class {}, Modal:class {}, MarkdownView:class {},
        ItemView:class {constructor(leaf){this.leaf=leaf;this.contentEl=document.querySelector(".view-content")}},
        Platform:{isMobile:true}, normalizePath:p=>p.replace(/^\/+/,""),
        setIcon:(b,name)=>{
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
      const leaf = {openFile:async file=>window.opened=file.path}
      const workspace = {on(){}, onLayoutReady(){},getLeavesOfType:()=>[leaf],getLeaf:()=>leaf,getActiveFile:()=>null,getActiveViewOfType:()=>null}
      plugin.app = {workspace,vault:{on(){},getMarkdownFiles:()=>files,getAbstractFileByPath:p=>files.find(f=>f.path===p),create:async path=>({path})},fileManager:{getNewFileParent:()=>({path:"/"})}}
      plugin.loadData = async()=>({pins:["Research links.md"]})
      plugin.saveData = async data=>window.saved=data
      plugin.registerView = (_,fn)=>leaf.view=fn(leaf)
      for(const name of ["addCommand","addRibbonIcon","register","registerEvent"]) plugin[name]=()=>{}
      await plugin.onload()
      leaf.view.app=plugin.app
      await leaf.view.onOpen()
    })
    const click = name=>page.getByRole("button",{name,exact:true}).click({timeout:2000})
    assert.equal(await page.locator(".tn-nav svg").count(),5)
    await page.screenshot({path:"/tmp/touch-dark.png"})
    assert.equal(await page.locator(".tn-open span").first().innerText(),"Research links")
    await click("Search")
    await page.locator("input").fill("algebra")
    assert.equal(await page.locator(".tn-open").count(),1)
    await click("Linear algebra")
    assert.equal(await page.evaluate(()=>window.opened),"Linear algebra.md")
    await click("Pinned")
    assert.equal(await page.locator(".tn-open").count(),1)
    await click("Folders")
    await click("Vault root · 6")
    await click("New note")
    assert.equal(await page.evaluate(()=>window.opened),"Untitled 1.md")
    await click("Settings")
    await page.locator("input[type=checkbox]").first().click()
    assert.equal(await page.evaluate(()=>window.saved.options.startup),false)
    console.log("Mobile home, search, opening, pins, folders, capture and settings passed (mock vault)")
  } finally {await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1})