import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { processBlobPage } from "~contents/controllers/BlobController"
import { clearPanels, scanPage } from "~contents/controllers/PrController"

const sha = (c: string) => c.repeat(40)
const BASE = sha("a")
const HEAD = sha("b")

const vd = (color: string) => `<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="24dp" android:height="24dp"
    android:viewportWidth="24" android:viewportHeight="24">
  <path android:fillColor="${color}" android:pathData="M0,0h24v24H0z"/>
</vector>`

type Responder = (url: string) => string | null
let respond: Responder

beforeEach(() => {
  respond = () => null
  vi.stubGlobal("chrome", {
    runtime: {
      id: "test",
      lastError: undefined,
      sendMessage: (msg: { url: string }, cb: (r: unknown) => void) => {
        const text = respond(msg.url)
        setTimeout(() => cb(text === null ? { ok: false, status: 404 } : { ok: true, status: 200, text }), 0)
      },
    },
    i18n: { getMessage: (key: string) => key },
  })
  document.head.innerHTML = ""
  document.body.innerHTML = ""
})

afterEach(() => {
  clearPanels()
  vi.unstubAllGlobals()
})

function addPageOids(): void {
  const script = document.createElement("script")
  script.type = "application/json"
  script.textContent = JSON.stringify({
    payload: { pullRequestsChangesRoute: { comparison: { fullDiff: { baseOid: BASE, headOid: HEAD } } } },
  })
  document.head.appendChild(script)
}

/** 新しい /changes ビューのファイルコンテナ（diff テーブル自身が data-diff-anchor を持つ） */
function addChangesViewContainer(path: string): HTMLElement {
  const wrap = document.createElement("div")
  const table = document.createElement("table")
  table.setAttribute("data-diff-anchor", "diff-1")
  table.setAttribute("aria-label", `Diff for: ${path}`)
  table.innerHTML = "<tbody><tr><td>diff</td></tr></tbody>"
  wrap.appendChild(table)
  document.body.appendChild(wrap)
  return table
}

describe("PrController", () => {
  beforeEach(() => {
    history.pushState({}, "", "/org/repo/pull/1/files")
  })

  it("/changes ビューで再スキャンしてもパネルが重複しない（処理中のクリアも含む）", async () => {
    addPageOids()
    const path = "app/src/main/res/drawable/ic.xml"
    respond = (url) => {
      if (url.endsWith(`/raw/${BASE}/${path}`)) return vd("#FF0000")
      if (url.endsWith(`/raw/${HEAD}/${path}`)) return vd("#00FF00")
      return null
    }
    const table = addChangesViewContainer(path)

    scanPage()
    // 取得中にクリアして再スキャンする
    clearPanels()
    scanPage()
    await vi.waitFor(() => expect(document.querySelectorAll("[data-vdp-panel]")).toHaveLength(1))

    clearPanels()
    expect(document.querySelectorAll("[data-vdp-panel]")).toHaveLength(0)
    expect(table.style.display).toBe("")

    scanPage()
    await vi.waitFor(() => expect(document.querySelectorAll("[data-vdp-panel]")).toHaveLength(1))
    // 少し待っても増えない
    await new Promise((r) => setTimeout(r, 20))
    expect(document.querySelectorAll("[data-vdp-panel]")).toHaveLength(1)
    expect(table.style.display).toBe("none")
  })

  it("diff から一部だけ復元した場合は警告付きで表示する", async () => {
    // ファイル取得はすべて失敗させ、diff からの復元に落とす
    const container = document.createElement("div")
    container.className = "file"
    container.innerHTML = `
      <div class="file-header" data-path="app/src/main/res/drawable/ic.xml"></div>
      <div class="js-file-content">
        <table class="diff-table">
          <tr><td class="blob-code"><span class="blob-code-inner" data-code-marker=" ">&lt;vector xmlns:android="http://schemas.android.com/apk/res/android" android:width="24dp" android:height="24dp" android:viewportWidth="24" android:viewportHeight="24"&gt;</span></td></tr>
          <tr><td class="blob-code"><span class="blob-code-inner" data-code-marker="-">&lt;path android:fillColor="#FF0000" android:pathData="M0,0h24v24H0z"/&gt;</span></td></tr>
          <tr><td class="blob-code"><span class="blob-code-inner" data-code-marker="+">&lt;path android:fillColor="#00FF00" android:pathData="M0,0h24v24H0z"/&gt;</span></td></tr>
          <tr><td class="blob-code"><span class="blob-code-inner" data-code-marker=" ">&lt;/vector&gt;</span></td></tr>
          <tr class="js-expandable-line"><td>…</td></tr>
        </table>
      </div>`
    document.body.appendChild(container)

    scanPage()
    await vi.waitFor(() => expect(container.querySelector("[data-vdp-panel]")).not.toBeNull())
    expect(container.querySelector("[data-vdp-incomplete]")).not.toBeNull()
  })

  it("コンテナが差し替えられて残ったパネルは取り除く", async () => {
    addPageOids()
    const path = "app/src/main/res/drawable/ic.xml"
    respond = (url) => (url.includes("/raw/") ? vd(url.includes(BASE) ? "#FF0000" : "#00FF00") : null)
    const table = addChangesViewContainer(path)
    scanPage()
    await vi.waitFor(() => expect(document.querySelectorAll("[data-vdp-panel]")).toHaveLength(1))

    // GitHub がコンテナを同じ位置で新しい要素に差し替える（古いパネルは兄弟要素として残る）
    const replaced = table.cloneNode(true) as HTMLElement
    replaced.removeAttribute("data-vdp-done")
    replaced.removeAttribute("data-vdp-panel-ref")
    replaced.style.display = ""
    table.replaceWith(replaced)
    const stalePanel = replaced.previousElementSibling
    expect(stalePanel?.hasAttribute("data-vdp-panel")).toBe(true)

    scanPage()
    await vi.waitFor(() => expect(replaced.getAttribute("data-vdp-panel-ref")).not.toBeNull())
    expect(document.contains(stalePanel)).toBe(false)
    expect(document.querySelectorAll("[data-vdp-panel]")).toHaveLength(1)
    expect(replaced.previousElementSibling?.getAttribute("data-vdp-panel")).toBe(
      replaced.getAttribute("data-vdp-panel-ref")
    )
  })
})

describe("BlobController", () => {
  function setupBlobDom(): void {
    document.body.innerHTML = `
      <div class="border rounded-2"><div data-testid="latest-commit"></div></div>
      <div class="react-code-size-details-banner"></div>`
  }

  it("SPA 遷移で別のファイルに移ると古いプレビューを取り除く", async () => {
    setupBlobDom()
    respond = (url) => (url.includes("/raw/main/app/src/main/res/drawable/") ? vd("#FF0000") : null)

    history.pushState({}, "", "/org/repo/blob/main/app/src/main/res/drawable/a.xml")
    await processBlobPage()
    expect(document.querySelector("[data-vdp-blob-panel]")?.getAttribute("data-vdp-blob-panel")).toBe(
      "org/repo/main/app/src/main/res/drawable/a.xml"
    )

    // drawable 以外のファイルへ
    history.pushState({}, "", "/org/repo/blob/main/README.md")
    await processBlobPage()
    expect(document.querySelector("[data-vdp-blob-panel]")).toBeNull()

    // 別の drawable へ
    history.pushState({}, "", "/org/repo/blob/main/app/src/main/res/drawable/b.xml")
    await processBlobPage()
    const panels = document.querySelectorAll("[data-vdp-blob-panel]")
    expect(panels).toHaveLength(1)
    expect(panels[0].getAttribute("data-vdp-blob-panel")).toBe("org/repo/main/app/src/main/res/drawable/b.xml")
  })

  it("GitHub の再描画でパネルが消えたら取得し直さずに描き直す", async () => {
    setupBlobDom()
    let fetches = 0
    respond = (url) => {
      fetches++
      return url.includes("/drawable/c.xml") ? vd("#FF0000") : null
    }
    history.pushState({}, "", "/org/repo/blob/main/app/src/main/res/drawable/c.xml")
    await processBlobPage()
    expect(document.querySelector("[data-vdp-blob-panel]")).not.toBeNull()

    document.querySelector("[data-vdp-blob-panel]")!.remove()
    await processBlobPage()
    expect(document.querySelector("[data-vdp-blob-panel]")).not.toBeNull()
    expect(fetches).toBe(1)
  })
})
