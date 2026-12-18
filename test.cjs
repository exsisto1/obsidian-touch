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
    await page.addStyleTag({content:`
      .is-phone.is-floating-nav { --view-header-height: 44px; --view-top-spacing: calc(var(--safe-area-inset-top) + var(--view-header-height) + 8px); --view-top-spacing-markdown: calc(var(--safe-area-inset-top) + var(--view-header-height) + 16px); --view-bottom-fade-mask: linear-gradient(to top, rgba(0,0,0,.5), #000 12px); }
      .is-phone.is-floating-nav .mod-root { mask-image: var(--view-bottom-fade-mask); }
      .mobile-toolbar-spacer { height: 52px; }
      .is-phone .mod-root .workspace-leaf-content .view-content { margin-top: var(--view-top-spacing); }
      .is-phone .mod-root .workspace-leaf-content[data-type=markdown] { --view-top-spacing: 0; }
      .is-phone .mod-root .workspace-leaf-content .view-content .markdown-source-view > .cm-editor > .cm-scroller { padding-top: var(--view-top-spacing-markdown); }
    `})
    await page.evaluate(()=>document.body.appendChild(document.createElement("div")).className="mobile-toolbar-spacer")
    await page.evaluate(()=>{
      document.querySelector(".view-content").outerHTML = '<div class="mod-root" style="height:100%"><div class="workspace-leaf mod-active" style="height:100%"><div class="workspace-leaf-content" style="height:100%;display:flex;flex-direction:column"><div class="view-header">Notes</div><div class="view-content"></div></div></div></div>'
    })
    await page.addStyleTag({path:"styles.css"})
    await page.addScriptTag({path:"node_modules/lucide/dist/umd/lucide.min.js"})
    await page.evaluate(() => {
      window.module = {}
      window.require = () => ({
        Plugin:class {}, PluginSettingTab:class {
          constructor(app,plugin){this.app=app;this.plugin=plugin;this.containerEl=document.createElement("div");this.containerEl.empty=()=>this.containerEl.replaceChildren()}
        }, Setting:class {
          constructor(el){this.el=el}
          setName(n){this.name=n;return this}
          addToggle(fn){const t={setValue:v=>{this.value=v;return t},onChange:cb=>{this.cb=cb;return t}};fn(t);(window.settingsToggles??={})[this.name]=this;return this}
        }, Modal:class {
          constructor(app){this.app=app;this.contentEl=document.createElement("section")}
          setTitle(){}
          open(){window.actions=true;document.body.prepend(this.contentEl);this.onOpen()}
          close(){this.contentEl.remove()}
        }, MarkdownView:class {},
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
      const plugin = window.plugin = new module.exports()
      window.drawer = 0
      for (const type of ["touchstart","touchmove","pointerdown","pointermove"])
        document.body.addEventListener(type,()=>window.drawer++)
      window.swipe = target=>{
        const send = (type,x)=>{
          const touch = new Touch({target,identifier:1,clientX:x,clientY:100})
          target.dispatchEvent(new TouchEvent(type,{bubbles:true,cancelable:true,touches:type==="touchend"?[]:[touch],changedTouches:[touch]}))
        }
        send("touchstart",280); send("touchmove",160); send("touchend",80)
      }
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
      window.openedSettings = 0
      plugin.app = {workspace,setting:{open:()=>window.openedSettings++},vault:{on(){},getMarkdownFiles:()=>files,getAbstractFileByPath:p=>files.find(f=>f.path===p),create:async path=>({path})},fileManager:{getNewFileParent:()=>({path:"/"})}}
      plugin.app.vault.getRoot = () => root
      plugin.app.vault.createFolder = async path=>folder(math,path.split("/").pop())
      plugin.app.fileManager.renameFile = async (file,path)=>{file.path=path;file.name=path.split("/").pop()}
      plugin.app.vault.cachedRead = async file=>`---\ntag: demo\n---\n# ${file.basename}\nReview the next chapter`
      for (const file of files) {
        file.stat.size=100
        Object.assign(file,{extension:"md",name:file.basename+".md"})
      }
      plugin.loadData = async()=>({pins:["Research links.md"]})
      plugin.saveData = async data=>window.saved=data
      plugin.registerView = (_,fn)=>leaf.view=fn(leaf)
      plugin.addSettingTab = tab=>window.settingTab=tab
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
    await page.evaluate(()=>{
      document.body.classList.add("is-ios","is-phone","is-floating-nav")
      document.body.style.setProperty("--safe-area-inset-top","62px")
      window.plugin.app.workspace.getLeavesOfType()[0].view.render()
    })
    assert.equal((await page.getByLabel("More",{exact:true}).boundingBox()).y, 70)
    await page.evaluate(()=>{
      document.querySelector(".mod-root").style.paddingTop = "59px"
      window.plugin.app.workspace.getLeavesOfType()[0].view.render()
    })
    assert.equal((await page.getByLabel("More",{exact:true}).boundingBox()).y, 70)
    await page.evaluate(()=>{
      document.querySelector(".mod-root").style.paddingTop = ""
      window.plugin.app.workspace.getLeavesOfType()[0].view.render()
    })
    const host = await page.locator(".tn-dock").boundingBox()
    await page.screenshot({path:"/tmp/touch-dark.png"})
    await page.locator(".tn-list").evaluate(list=>list.scrollTop=list.scrollHeight)
    const last = await page.locator(".tn-row").last().boundingBox()
    assert.ok(last.y + last.height <= host.y,"Last note is covered")
    await page.locator(".tn-list").evaluate(list=>list.scrollTop=0)
    const heading = () => page.locator("h1").innerText()
    assert.equal(await heading(),"Folders")
    assert.equal(await page.locator(".tn-open").count(),6)
    await page.evaluate(()=>window.drawer=0)
    await page.locator(".tn-open").first().evaluate(node=>window.swipe(node))
    assert.equal(await page.evaluate(()=>window.actions),true)
    assert.equal(await page.evaluate(()=>window.drawer),0)
    await click("Cancel")
    await page.getByRole("button",{name:"Study",exact:true}).tap()
    assert.deepEqual(await page.locator(".tn-open span").allInnerTexts(),["Study index"])
    await click("Math")
    assert.deepEqual(await page.locator(".tn-open span").allInnerTexts(),["Math index"])
    await click("Proofs")
    assert.equal(await page.locator(".tn-open").count(),0)
    await click("New note")
    assert.equal(await page.evaluate(()=>window.opened),"Study/Math/Proofs/Untitled.md")
    await click("Back to Math")
    assert.equal(await heading(),"Math")
    await click("New folder")
    await page.getByPlaceholder("Folder name").fill("Revision")
    await click("Create")
    assert.equal(await heading(),"Revision")
    await menu("Rename folder")
    await page.getByPlaceholder("Folder name").fill("Practice")
    await click("Save")
    assert.equal(await heading(),"Practice")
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
    assert.equal(await page.evaluate(()=>window.openedSettings),1)
    assert.equal(await heading(),"Folders")
    await page.evaluate(()=>{
      window.settingTab.display()
      window.settingsToggles["Open Folders on mobile startup"].cb(false)
    })
    assert.equal(await page.evaluate(()=>window.saved.options.startup),false)
    await page.evaluate(()=>{
      const containerEl=document.querySelector(".workspace-leaf-content")
      containerEl.dataset.type="markdown"
      containerEl.style.cssText="height:100%;display:flex;flex-direction:column;--background-primary:black;font-family:system-ui"
      document.querySelector(".tn-home").style.display="none"
      const line=document.createElement("div")
      line.className="view-content"
      line.style.padding="var(--file-margins)"
      line.contentEditable="true"
      line.textContent="Review chapter"
      const scroller=document.createElement("div")
      scroller.className="markdown-source-view"
      scroller.innerHTML='<div class="cm-editor"><div class="cm-scroller"></div></div>'
      line.append(scroller)
      containerEl.append(line)
      window.blurred = 0
      const editor={focus(){},blur(){window.blurred++},getCursor:()=>({line:0,ch:0}),getSelection:()=>"",getLine:()=>line.textContent,
        replaceRange:(text,from,to=from)=>line.textContent=text+line.textContent.slice(to.ch)}
      plugin.app.workspace.getActiveViewOfType=()=>({leaf:plugin.noteLeaf,containerEl,editor,getMode:()=>"source",file:{basename:"Study"}})
      plugin.editorBar()
      window.drawer=0
      window.swipe(line)
    })
    assert.equal(await page.evaluate(()=>window.drawer),0)
    const back = page.getByLabel("Back to notes")
    assert.equal((await back.boundingBox()).y, 70)
    assert.equal(await page.locator(".cm-scroller").evaluate(n=>getComputedStyle(n).paddingTop), "12px")
    await page.evaluate(()=>{
      document.body.style.setProperty("--safe-area-inset-top","72px")
      window.plugin.editorBar()
    })
    assert.equal((await back.boundingBox()).y, 80)
    await click("Task")
    await click("Task")
    assert.equal(await page.locator(".view-content:not(.tn-home)").innerText(),"- [x] Review chapter")
    await click("Done editing")
    assert.equal(await page.evaluate(()=>window.blurred),1)
    assert.equal(await page.locator(".mobile-toolbar-spacer").isVisible(),false)
    assert.equal(await page.locator(".mod-root").evaluate(n=>getComputedStyle(n).maskImage),"none")
    await page.evaluate(()=>{
      document.body.style.setProperty("--safe-area-inset-bottom","34px")
      document.body.style.setProperty("--keyboard-height","0px")
    })
    assert.equal(await page.locator(".tn-bar:not(.tn-nav)").evaluate(n=>getComputedStyle(n).paddingBottom),"34px")
    await page.evaluate(()=>document.body.style.setProperty("--keyboard-height","300px"))
    assert.equal(await page.locator(".tn-bar:not(.tn-nav)").evaluate(n=>getComputedStyle(n).paddingBottom),"4px")
    await page.screenshot({path:"/tmp/touch-editor.png"})
    await click("Show app controls")
    await page.evaluate(()=>{
      plugin.app.workspace.getActiveViewOfType=()=>null
      plugin.editorBar()
      document.querySelector(".tn-home").style.display=""
      plugin.noteLeaf.view.render()
      window.swipe(document.querySelector(".tn-list"))
    })
    assert.ok(await page.evaluate(()=>window.drawer)>0)
    assert.equal(await page.locator(".mobile-navbar").isVisible(),true)
    assert.equal(await page.locator(".mobile-toolbar-spacer").isVisible(),true)
    assert.equal(await page.locator(".view-header").isVisible(),true)
    console.log("Mobile home, search, opening, pins, folders, capture and settings passed (mock vault)")
  } finally {await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1})