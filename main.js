const { Plugin, PluginSettingTab, Setting, Platform, ItemView, MarkdownView, Notice, Modal, setIcon, normalizePath } = require("obsidian")
const TYPE = "touch-notes-home"

// Pad only the portion of the top safe area not already cleared by ancestor layout.
function syncTopInset(node) {
  if (!node?.isConnected) return
  if (!node.classList.contains("tn-focus")) {
    node.style.removeProperty("--tn-inset")
    return
  }
  const rect = node.getBoundingClientRect()
  if (!rect.width && !rect.height) return
  let safe = parseFloat(getComputedStyle(node).scrollMarginTop) || 0
  if (!safe && document.body.classList.contains("is-ios") && document.body.classList.contains("is-phone")) {
    const h = Math.max(window.screen?.height || 0, window.screen?.width || 0)
    if (window.innerHeight > window.innerWidth && h >= 812 && window.innerHeight >= h - 20) {
      safe = h >= 874 ? 62 : h >= 852 ? 59 : 47
    }
  }
  node.style.setProperty("--tn-inset", `${Math.max(0, Math.round(safe - Math.max(0, rect.top)))}px`)
}

function el(parent, tag, cls, text) {
  const node = document.createElement(tag)
  node.className = cls
  if (text != null) node.textContent = text
  parent.append(node)
  return node
}

function button(parent, label, icon, run, caption = false) {
  const b = el(parent, "button", "tn-button")
  b.type = "button"
  b.setAttribute("aria-label", label)
  if (icon) setIcon(b, icon)
  if (!icon || caption) el(b, "span", "", label)
  b.onclick = () => Promise.resolve().then(run).catch(e => new Notice(e.message))
  return b
}

// Keep native scrolling and selection, and let descendants handle gestures first.
function isolate(root, focused) {
  const controller = new AbortController()
  const stop = event => {
    if (focused() && (event.type.startsWith("touch") || event.pointerType === "touch"))
      event.stopPropagation()
  }
  for (const type of ["touchstart","touchmove","touchend","touchcancel","pointerdown","pointermove","pointerup","pointercancel"])
    root.addEventListener(type, stop, {passive:true, signal:controller.signal})
  return () => controller.abort()
}

function manage(plugin, item, operation, done = () => {}) {
  const {app} = plugin
  const modal = new Modal(app)
  const root = modal.contentEl
  root.classList.add("tn-actions")
  const folder = Boolean(item.children)
  const create = operation === "New folder"
  const parent = create ? item : item.parent
  modal.setTitle(operation)
  const join = (dir,name) => normalizePath(`${dir.path}/${name}`)
  const finish = async work => {
    if (modal.busy) return
    modal.busy = true
    try {
      const result = await work()
      modal.close()
      done(result)
    } finally { modal.busy = false }
  }
  if (operation.startsWith("Delete")) {
    el(root,"p","",`Delete “${item.name}”${folder ? " and all its contents" : ""}? This may be permanent.`)
    button(root,"Confirm delete","trash-2",()=>finish(async()=>{
      if (!await app.fileManager.trashFile(item)) throw new Error("Could not delete item.")
      return parent
    }),true)
  } else if (operation.startsWith("Move")) {
    const select = el(root,"select","")
    select.setAttribute("aria-label","Destination")
    for (const dir of [app.vault.getRoot(),...app.vault.getAllFolders(false)]) {
      if (dir === parent || dir === item || dir.path.startsWith(item.path+"/")) continue
      select.add(new Option(dir.path === "/" ? "Folders" : dir.path,dir.path))
    }
    if (!select.length) el(root,"p","","No other folders available.")
    else button(root,"Move","folder",()=>finish(async()=>{
      const path = normalizePath(`${select.value}/${item.name}`)
      if (app.vault.getAbstractFileByPath(path)) throw new Error("Name already in use.")
      await app.fileManager.renameFile(item,path)
      return item
    }),true)
  } else {
    const input = el(root,"input","")
    input.placeholder = folder ? "Folder name" : "Note name"
    input.value = create ? "" : folder ? item.name : item.basename
    const save = button(root,create ? "Create" : "Save","check",()=>finish(async()=>{
      const name = input.value.trim()
      if (!name || /^[.]|[.]$|[\\/:*?"<>|]/.test(name)) throw new Error("Enter a valid name without path separators.")
      const path = join(parent,folder ? name : name+".md")
      if (!create && path === item.path) return item
      if (app.vault.getAbstractFileByPath(path)) throw new Error("Name already in use.")
      if (create) return app.vault.createFolder(path)
      await app.fileManager.renameFile(item,path)
      plugin.editorBar()
      return item
    }),true)
    input.onkeydown = e => { if (e.key === "Enter" && !e.isComposing) save.click() }
  }
  button(root,"Cancel","x",()=>modal.close(),true)
  modal.open()
  root.querySelector("input")?.select()
}

class Actions extends Modal {
  constructor(plugin, file) {
    super(plugin.app)
    this.plugin = plugin
    this.file = file
  }
  onOpen() {
    const { plugin, file, contentEl } = this
    this.setTitle(file.basename)
    contentEl.classList.add("tn-actions")
    const action = (name, icon, run) => button(contentEl, name, icon, () => {
      this.close()
      return run()
    }, true)
    action("Rename note","pencil",()=>manage(plugin,file,"Rename note"))
    action("Move note","folder",()=>manage(plugin,file,"Move note"))
    action(plugin.pins.has(file.path) ? "Unpin" : "Pin", "pin", () => plugin.pin(file))
    if (!file.path.startsWith("Archive/")) action("Move to Archive", "archive", async () => {
      if (!this.app.vault.getFolderByPath("Archive")) await this.app.vault.createFolder("Archive")
      await this.app.fileManager.renameFile(file, "Archive/" + file.name)
    })
    button(contentEl, "Trash note…", "trash-2", () => {
      contentEl.replaceChildren()
      el(contentEl, "p", "", `Delete “${file.basename}”? This may be permanent depending on your deletion settings.`)
      action("Cancel", "x", () => {})
      action("Confirm trash", "trash-2", () => this.app.fileManager.trashFile(file))
    }, true)
    action("Cancel","x",()=>{})
  }
}

class SettingsTab extends PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin)
    this.plugin = plugin
  }
  display() {
    const { containerEl, plugin } = this
    containerEl.empty()
    for (const [key, name] of [["startup", "Open Folders on mobile startup"], ["toolbar", "Show editing shortcuts"]]) {
      new Setting(containerEl).setName(name).addToggle(toggle =>
        toggle.setValue(plugin.options[key]).onChange(value => {
          plugin.options[key] = value
          plugin.persist()
        })
      )
    }
  }
}

class Home extends ItemView {
  constructor(leaf, plugin) {
    super(leaf)
    this.plugin = plugin
    this.page = "Notes"
    this.folder = null
    this.limit = 40
  }
  getViewType() { return TYPE }
  getDisplayText() { return "Notes" }
  getIcon() { return "notebook" }
  async onOpen() {
    const root = this.contentEl
    root.replaceChildren()
    root.classList.add("tn-home")
    this.release = isolate(root, () => !this.plugin.options.controls)
    const top = el(root, "header", "tn-top")
    this.back = button(top, "Back", "chevron-left", () => {
      if (this.folder?.parent) this.go("Folders", this.folder.parent)
      else if (this.page !== "Folders") this.go("Folders")
      else this.go("Notes")
    })
    const center = el(top, "div", "tn-center")
    this.heading = el(center, "h1", "")
    this.count = el(center, "div", "tn-count")
    this.more = button(top, "More", "ellipsis", () => this.toggleMenu(this.menu.hidden))
    this.menu = el(root, "div", "tn-menu")
    this.toggleMenu(false)
    root.onkeydown = e => { if (e.key === "Escape") this.toggleMenu(false) }
    root.onpointerdown = e => {
      if (!this.menu.contains(e.target) && !this.more.contains(e.target)) this.toggleMenu(false)
    }
    this.list = el(root, "div", "tn-list")
    this.dock = el(root, "footer", "tn-dock")
    this.addFolder = button(this.dock,"New folder","folder-plus",()=>this.manageFolder("New folder"))
    const search = el(this.dock, "label", "tn-field")
    setIcon(el(search, "span", ""), "search")
    this.input = el(search, "input", "tn-search")
    button(this.dock, "New note", "square-pen", () => this.plugin.capture(this.folder?.path))
    this.input.type = "search"
    this.input.placeholder = "Search"
    this.input.setAttribute("aria-label", "Search notes and folders")
    this.input.oninput = () => { this.limit = 40; this.render() }
    this.go("Folders")
  }
  manageFolder(operation) {
    this.toggleMenu(false)
    manage(this.plugin,this.folder,operation,dir=>this.go("Folders",dir))
  }
  toggleMenu(show) {
    this.more.setAttribute("aria-expanded", String(show))
    this.menu.hidden = !show
    this.menu.replaceChildren()
    if (!show) return
    for (const [name, icon] of [["Folders","folder"], ["Notes","notebook"], ["Search","search"], ["Pinned","pin"]]) {
      button(this.menu, name, icon, () => this.go(name), true)
    }
    button(this.menu, "Settings", "settings", () => {
      this.toggleMenu(false)
      this.plugin.openSettings()
    }, true)
    if (this.folder?.parent) {
      for (const [name,icon] of [["Rename folder","pencil"],["Move folder","folder"],["Delete folder","trash-2"]]) {
        button(this.menu,name,icon,()=>this.manageFolder(name),true)
      }
    }
    const visible = this.plugin.options.controls
    button(this.menu, visible ? "Hide app controls" : "Show app controls", "panel-top", () => {
      this.toggleMenu(false)
      return this.plugin.toggleControls()
    }, true)
  }
  async onClose() {
    this.release?.()
    this.contentEl.onkeydown = this.contentEl.onpointerdown = null
    this.contentEl.classList.remove("tn-home","tn-focus")
    this.contentEl.style.removeProperty("--tn-inset")
  }
  go(page, folder = null) {
    this.page = page
    this.folder = page === "Folders" ? folder ?? this.app.vault.getRoot() : null
    this.limit = 40
    this.input.value = ""
    this.addFolder.hidden = !this.folder
    this.list.scrollTop = 0
    this.toggleMenu(false)
    this.render()
    if (page === "Search") this.input.focus()
  }
  render() {
    const { page, folder, list, plugin } = this
    const vault = this.app.vault
    this.contentEl.classList.toggle("tn-focus", !plugin.options.controls)
    syncTopInset(this.contentEl)
    this.heading.textContent = folder?.parent ? folder.name : page
    this.count.textContent = ""
    this.back.setAttribute("aria-label", folder?.parent ? `Back to ${folder.parent.parent ? folder.parent.name : "Folders"}` :
      page === "Folders" ? "All notes" : "Back to Folders")
    setIcon(this.back, folder && !folder.parent ? "notebook" : "chevron-left")
    list.replaceChildren()
    const query = this.input.value.trim().toLowerCase()
    const matches = item => (folder ? item.name : item.path).toLowerCase().includes(query)
    let files
    if (folder) {

      const children = folder.children.filter(matches)
      const folders = children.filter(item => item.children).sort((a,b) => a.name.localeCompare(b.name))
      if (folders.length) {
        const group = el(list, "div", "tn-group tn-folders")
        for (const child of folders) {
          const row = button(group, child.name, "folder", () => this.go("Folders", child), true)
          el(row, "small", "tn-folder-count", child.children.filter(item => item.extension === "md").length)
          setIcon(el(row, "div", "tn-chevron"), "chevron-right")
        }
      }
      files = children.filter(item => item.extension === "md")
      if (folders.length && !files.length) {
        this.count.textContent = `${folders.length} ${folders.length === 1 ? "Folder" : "Folders"}`
        return
      }
    } else {
      files = vault.getMarkdownFiles().filter(matches)
    }
    if (page === "Pinned") files = files.filter(f => plugin.pins.has(f.path))
    const home = page === "Notes" && !query
    if (home) files = files.filter(f => !f.path.startsWith("Archive/"))
    files.sort((a,b) => (home && (Number(plugin.pins.has(b.path)) - Number(plugin.pins.has(a.path)))) || b.stat.mtime - a.stat.mtime)
    this.count.textContent = `${files.length.toLocaleString()} ${files.length === 1 ? "Note" : "Notes"}`
    const day = date => Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86400000
    const today = day(new Date())
    let group, previous
    for (const file of files.slice(0, this.limit)) {
      const date = new Date(file.stat.mtime)
      const pinned = plugin.pins.has(file.path)
      const age = today - day(date)
      const title = home && pinned ? "Pinned" : age <= 0 ? "Today" : age === 1 ? "Yesterday" :
        age <= 7 ? "Previous 7 Days" : age <= 30 ? "Previous 30 Days" :
        date.toLocaleDateString([], {month:"long", year:"numeric"})
      if (title !== previous) {
        el(list, "h2", "", title)
        group = el(list, "div", "tn-group")
        previous = title
      }
      const row = el(group, "div", "tn-row")
      const open = button(row, file.basename, null, () => plugin.openNote(file))
      open.classList.add("tn-open")
      const time = date.toLocaleTimeString([], {hour:"numeric",minute:"2-digit"})
      const stamp = age <= 0 ? time : age <= 7 ? date.toLocaleDateString([], {weekday:"long"}) :
        date.toLocaleDateString([], {dateStyle:"short"})
      const preview = el(open, "small", "", stamp)
      const location = el(open, "small", "tn-location")
      setIcon(location, pinned ? "pin" : "folder")
      location.append(file.parent.path === "/" ? "Notes" : file.parent.name)
      if (file.stat.size < 1048576) vault.cachedRead(file).then(text => {
        if (!preview.isConnected) return
        const lines = text.slice(0,4096).replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/,"").split(/\r?\n/)
        const snippet = lines.map(line => line.replace(/^#+\s+/, "").trim()).find(line => line && line !== file.basename)
        if (snippet) preview.append("  " + snippet.slice(0,160))
      }).catch(() => {})
      const actions = () => new Actions(plugin, file).open()
      let start, hold, held
      row.oncontextmenu = e => { e.preventDefault(); if (!hold) actions() }
      row.addEventListener("touchstart", e => {
        start = e.touches[0]
        held = false
        hold = setTimeout(() => {
          if (!row.isConnected) return
          held = true
          actions()
        }, 550)
      })
      row.addEventListener("touchmove", e => {
        const finger = e.touches[0]
        if (finger && Math.hypot(finger.clientX-start.clientX, finger.clientY-start.clientY) > 10) clearTimeout(hold)
      })
      row.addEventListener("touchcancel", () => { clearTimeout(hold); hold = null })
      row.addEventListener("touchend", e => {
        clearTimeout(hold)
        hold = null
        if (held) { e.preventDefault(); return }
        const end = e.changedTouches[0]
        if (!start || !end || Math.abs(end.clientY - start.clientY) > 32) return
        const dx = end.clientX - start.clientX
        if (Math.abs(dx) < 72) return
        e.preventDefault()
        if (dx > 0) plugin.pin(file)
        else actions()
      }, {passive:false})
    }
    if (!files.length) el(list, "p", "tn-empty", query ? "No matching notes" : page === "Pinned" ? "Swipe right on a note to pin it." : "Tap the pencil to create a note.")
    if (files.length > this.limit) button(list, "Show more", null, () => { this.limit += 40; this.render() })
  }
}

module.exports = class TouchNotes extends Plugin {
  async onload() {
    if (!Platform.isMobile) return
    const data = await this.loadData()
    this.pins = new Set(data?.pins)
    this.options = { startup: true, toolbar: true, ...data?.options }
    const { workspace, vault } = this.app
    this.registerView(TYPE, leaf => new Home(leaf, this))
    this.addSettingTab(new SettingsTab(this.app, this))
    this.addRibbonIcon("notebook", "Notes", () => this.home())
    this.addCommand({id:"home", name:"Open Notes", callback: () => this.home()})
    this.addCommand({id:"capture", name:"Quick capture", callback: () => this.capture()})
    const refresh = () => {
      clearTimeout(this.timer)
      this.timer = setTimeout(() => {
        for (const leaf of workspace.getLeavesOfType(TYPE)) leaf.view.render?.()
      }, 150)
    }
    const sync = () => this.syncInsets()
    window.addEventListener("resize", sync)
    window.addEventListener("orientationchange", sync)
    window.visualViewport?.addEventListener("resize", sync)
    this.register(() => {
      clearTimeout(this.timer)
      window.removeEventListener("resize", sync)
      window.removeEventListener("orientationchange", sync)
      window.visualViewport?.removeEventListener("resize", sync)
      this.clearEditor()
    })
    for (const event of ["create", "modify", "delete", "rename"]) {
      this.registerEvent(vault.on(event, (file, old) => {
        if (event === "delete" || event === "rename") {
          const path = old ?? file.path
          for (const pin of [...this.pins]) {
            if (pin !== path && !pin.startsWith(path + "/")) continue
            this.pins.delete(pin)
            if (old) this.pins.add(file.path + pin.slice(old.length))
          }
          this.persist()
        }
        refresh()
      }))
    }
    this.registerEvent(workspace.on("active-leaf-change", () => { this.editorBar(); this.syncInsets() }))
    this.registerEvent(workspace.on("file-open", () => this.editorBar()))
    this.registerEvent(workspace.on("resize", sync))
    workspace.onLayoutReady(() => {
      if (this.options.startup) this.home()
      else this.editorBar()
    })
  }
  persist() { return this.saveData({ pins: [...this.pins], options: this.options }) }
  async pin(file) {
    if (!this.pins.delete(file.path)) this.pins.add(file.path)
    for (const leaf of this.app.workspace.getLeavesOfType(TYPE)) leaf.view.render?.()
    await this.persist()
  }
  async home() {
    const ws = this.app.workspace
    const existing = ws.getLeavesOfType(TYPE)[0]
    if (existing) return ws.revealLeaf(existing)
    await ws.getLeaf(Boolean(ws.getActiveFile())).setViewState({type: TYPE, active: true})
  }
  async openNote(file, focus = false) {
    const ws = this.app.workspace
    if (!this.noteLeaf || !ws.getLeavesOfType("markdown").includes(this.noteLeaf) || this.noteLeaf.getViewState().pinned) {
      this.noteLeaf = ws.getLeaf(true)
    }
    await this.noteLeaf.openFile(file, {active:true, state:{mode:"source"}})
    if (focus) this.noteLeaf.view.editor?.focus()
    this.editorBar()
  }
  async capture(folder) {
    if (this.creating) return
    this.creating = true
    try {
      const { vault, workspace, fileManager } = this.app
      const parent = folder ?? fileManager.getNewFileParent(workspace.getActiveFile()?.path ?? "").path
      let path, n = 0
      do {
        path = normalizePath(`${parent}/Untitled${n ? " " + n : ""}.md`)
        n++
      } while (vault.getAbstractFileByPath(path))
      const file = await vault.create(path, "")
      await this.openNote(file, true)
    } catch (e) { new Notice(e.message) }
    finally { this.creating = false }
  }
  openSettings() {
    if (this.app.setting?.open) this.app.setting.open()
    else this.app.commands?.executeCommandById?.("app:open-settings")
  }
  syncInsets() {
    for (const leaf of this.app.workspace.getLeavesOfType(TYPE)) syncTopInset(leaf.view?.contentEl)
    syncTopInset(this.topBar)
  }
  toggleControls() {
    this.options.controls = !this.options.controls
    for (const leaf of this.app.workspace.getLeavesOfType(TYPE)) leaf.view.render?.()
    this.editorBar()
    return this.persist()
  }
  clearEditor() {
    this.release?.()
    this.topBar?.remove()
    this.bar?.remove()
  }
  editorBar() {
    this.clearEditor()
    const view = this.app.workspace.getActiveViewOfType(MarkdownView)
    if (!view || (!this.options.toolbar && view.leaf !== this.noteLeaf)) return
    const bar = this.bar = el(view.containerEl, "div", "tn-bar")
    const focused = view.leaf === this.noteLeaf && !this.options.controls
    const nav = focused ? this.topBar = el(view.containerEl, "header", "tn-bar tn-nav tn-focus") : bar
    if (focused) {
      view.containerEl.prepend(nav)
      syncTopInset(nav)
      this.release = isolate(view.containerEl, () => true)
      bar.classList.add("tn-focus")
      bar.hidden = !this.options.toolbar
    }
    button(nav, "Back to notes", "chevron-left", () => this.home())
    if (focused) {
      el(nav, "strong", "", view.file?.basename)
      button(nav, "Show app controls", "panel-top", () => this.toggleControls())
    }
    const tools = this.options.toolbar ? [["Heading","heading","## ",""], ["Bold","bold","**","**"], ["Task","list-checks","- [ ] ",""]] : []
    if (focused && this.options.toolbar) tools.push(["Bullet","list","- ",""],["Note link","link","[[","]]"])
    bar.onmousedown = e => e.preventDefault()
    for (const [label, icon, prefix, suffix] of tools) {
      button(bar, label, icon, () => {
        const editor = view.editor
        if (view.getMode() !== "source") return new Notice("Switch to editing mode first.")
        const from = editor.getCursor("from")
        const selection = editor.getSelection()
        if (suffix) {
          editor.replaceSelection(prefix + selection + suffix)
          if (!selection) editor.setCursor({...from, ch:from.ch + prefix.length})
        } else if (label === "Task") {
          const line = editor.getLine(from.line)
          const match = line.match(/^([ \t]*)(?:([-*+] )(?:\[([ xX])\] )?)?/)
          const [, indent, bullet, checked] = match
          const replacement = indent + (bullet || "- ") + (checked === " " ? "[x] " : "[ ] ")
          editor.replaceRange(replacement, {line:from.line,ch:0}, {line:from.line,ch:match[0].length})
        } else editor.replaceRange(prefix, {line:from.line, ch:0})
        editor.focus()
      })
    }
    if (focused && this.options.toolbar) {
      const done = button(bar, "Done editing", "check", () => {
        view.editor?.blur?.()
        if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
      })
      done.classList.add("tn-done")
    }
    button(nav, "Note actions", "ellipsis", () => new Actions(this, view.file).open())
    button(nav, "New note", "square-pen", () => this.capture(view.file?.parent?.path))
  }
}