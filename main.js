const { Plugin, Platform, ItemView, MarkdownView, Notice, Modal, setIcon, normalizePath } = require("obsidian")
const TYPE = "touch-notes-home"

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
    action(plugin.pins.has(file.path) ? "Unpin" : "Pin", "pin", () => plugin.pin(file))
    if (!file.path.startsWith("Archive/")) action("Move to Archive", "archive", async () => {
      if (!this.app.vault.getFolderByPath("Archive")) await this.app.vault.createFolder("Archive")
      await this.app.fileManager.renameFile(file, "Archive/" + file.name)
    })
    button(contentEl, "Trash note…", "trash-2", () => {
      contentEl.replaceChildren()
      el(contentEl, "p", "", `Trash ${file.path} using your vault’s deletion settings?`)
      action("Cancel", "x", () => {})
      action("Confirm trash", "trash-2", () => this.app.fileManager.trashFile(file))
    }, true)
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
    const top = el(root, "header", "tn-top")
    this.heading = el(top, "h1", "")
    button(top, "New note", "square-pen", () => this.plugin.capture(this.folder?.path))
    this.input = el(root, "input", "tn-search")
    this.input.type = "search"
    this.input.placeholder = "Search notes and folders"
    this.input.setAttribute("aria-label", "Search notes and folders")
    this.input.oninput = () => { this.limit = 40; this.render() }
    this.list = el(root, "div", "tn-list")
    this.nav = el(root, "nav", "tn-nav")
    for (const [name, icon] of [["Notes","notebook"], ["Search","search"], ["Pinned","pin"], ["Folders","folder"], ["Settings","settings"]]) {
      button(this.nav, name, icon, () => this.go(name), true)
    }
    this.go("Folders")
  }
  async onClose() { this.contentEl.classList.remove("tn-home") }
  go(page, folder = null) {
    this.page = page
    this.folder = page === "Folders" ? folder ?? this.app.vault.getRoot() : null
    this.limit = 40
    this.input.value = ""
    this.input.hidden = page === "Settings"
    this.list.scrollTop = 0
    for (const b of this.nav.children) b.setAttribute("aria-pressed", String(b.ariaLabel === page))
    this.render()
    if (page === "Search") this.input.focus()
  }
  render() {
    const { page, folder, list, plugin } = this
    const vault = this.app.vault
    this.heading.textContent = folder?.parent ? folder.name : page
    list.replaceChildren()
    if (page === "Settings") {
      for (const [key, label] of [["startup","Open Folders on mobile startup"], ["toolbar","Show editing shortcuts"]]) {
        const row = el(list, "label", "tn-setting", label)
        const box = el(row, "input", "")
        box.type = "checkbox"
        box.checked = plugin.options[key]
        box.onchange = () => {
          plugin.options[key] = box.checked
          plugin.persist()
        }
      }
      return
    }
    const query = this.input.value.trim().toLowerCase()
    const matches = item => (folder ? item.name : item.path).toLowerCase().includes(query)
    let files
    if (folder) {
      const parent = folder.parent
      if (parent) {
        const label = parent.parent ? parent.name : "Folders"
        button(list, `Back to ${label}`, "chevron-left", () => this.go("Folders", parent), true)
      }
      const children = folder.children.filter(matches)
      const folders = children.filter(item => item.children).sort((a,b) => a.name.localeCompare(b.name))
      if (folders.length) {
        const group = el(list, "div", "tn-group tn-folders")
        for (const child of folders) {
          const row = button(group, child.name, "folder", () => this.go("Folders", child), true)
          setIcon(el(row, "div", "tn-chevron"), "chevron-right")
        }
      }
      files = children.filter(item => item.extension === "md")
      if (folders.length && !files.length) return
    } else {
      files = vault.getMarkdownFiles().filter(matches)
    }
    if (page === "Pinned") files = files.filter(f => plugin.pins.has(f.path))
    const home = page === "Notes" && !query
    if (home) files = files.filter(f => !f.path.startsWith("Archive/"))
    files.sort((a,b) => (home && (Number(plugin.pins.has(b.path)) - Number(plugin.pins.has(a.path)))) || b.stat.mtime - a.stat.mtime)
    const today = new Date()
    const yesterday = new Date()
    yesterday.setDate(today.getDate() - 1)
    let group, previous
    for (const file of files.slice(0, this.limit)) {
      const date = new Date(file.stat.mtime)
      const pinned = plugin.pins.has(file.path)
      const title = home && pinned ? "Pinned" : date.toDateString() === today.toDateString() ? "Today" :
        date.toDateString() === yesterday.toDateString() ? "Yesterday" : "Earlier"
      if (title !== previous) {
        el(list, "h2", "", title)
        group = el(list, "div", "tn-group")
        previous = title
      }
      const row = el(group, "div", "tn-row")
      const open = button(row, file.basename, null, () => this.leaf.openFile(file))
      open.classList.add("tn-open")
      const time = date.toLocaleTimeString([], {hour:"numeric",minute:"2-digit"})
      const stamp = title === "Today" ? time : date.toLocaleDateString()
      el(open, "small", "", `${pinned ? "📌 " : ""}${stamp}  ·  ${file.parent.path === "/" ? "Vault root" : file.parent.path}`)
      const actions = () => new Actions(plugin, file).open()
      button(row, `Actions for ${file.basename}`, "ellipsis", actions)
      let start
      row.ontouchstart = e => { start = e.touches[0] }
      row.ontouchend = e => {
        const end = e.changedTouches[0]
        if (!start || !end || Math.abs(end.clientY - start.clientY) > 32) return
        const dx = end.clientX - start.clientX
        if (Math.abs(dx) < 72) return
        e.preventDefault()
        if (dx > 0) plugin.pin(file)
        else actions()
      }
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
    this.addRibbonIcon("notebook", "Notes", () => this.home())
    this.addCommand({id:"home", name:"Open Notes", callback: () => this.home()})
    this.addCommand({id:"capture", name:"Quick capture", callback: () => this.capture()})
    const refresh = () => {
      clearTimeout(this.timer)
      this.timer = setTimeout(() => {
        for (const leaf of workspace.getLeavesOfType(TYPE)) leaf.view.render?.()
      }, 150)
    }
    this.register(() => { clearTimeout(this.timer); this.bar?.remove() })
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
    this.registerEvent(workspace.on("active-leaf-change", () => this.editorBar()))
    this.registerEvent(workspace.on("file-open", () => this.editorBar()))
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
      const leaf = workspace.getLeaf(false)
      await leaf.openFile(file, {state: {mode:"source"}})
      leaf.view.editor?.focus()
      this.editorBar()
    } catch (e) { new Notice(e.message) }
    finally { this.creating = false }
  }
  editorBar() {
    this.bar?.remove()
    const view = this.app.workspace.getActiveViewOfType(MarkdownView)
    if (!view || !this.options.toolbar) return
    const bar = this.bar = el(view.containerEl, "div", "tn-bar")
    button(bar, "Notes", "notebook", () => this.home())
    for (const [label, icon, prefix, suffix] of [["Heading","heading","## ",""], ["Bold","bold","**","**"], ["Task","list-checks","- [ ] ",""]]) {
      button(bar, label, icon, () => {
        const editor = view.editor
        if (view.getMode() !== "source") return new Notice("Switch to editing mode first.")
        const from = editor.getCursor("from")
        const selection = editor.getSelection()
        if (suffix) {
          editor.replaceSelection(prefix + selection + suffix)
          if (!selection) editor.setCursor({...from, ch:from.ch + prefix.length})
        } else editor.replaceRange(prefix, {line:from.line, ch:0})
        editor.focus()
      })
    }
    button(bar, "New note", "square-pen", () => this.capture())
  }
}