import { describe, it, expect, beforeEach } from "vitest"
import {
  removeBlobPanels,
  removeOrphanPanels,
  removePanel,
  renderBlobPanel,
  renderPanel,
} from "~contents/views/PreviewPanelView"
import type { PreviewData } from "~contents/models/types"

const SIMPLE_SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24"><path d="M0,0z" fill="#F00"/></svg>'

function makeContainer(): { container: HTMLElement; diffContent: HTMLElement } {
  const container = document.createElement("div")
  const header = document.createElement("div")
  header.classList.add("file-header")
  container.appendChild(header)
  const diffContent = document.createElement("div")
  diffContent.classList.add("js-file-content")
  diffContent.textContent = "diff code here"
  container.appendChild(diffContent)
  document.body.appendChild(container)
  return { container, diffContent }
}

beforeEach(() => {
  document.body.innerHTML = ""
})

// ─── renderPanel ──────────────────────────────────────────────────────────────

describe("renderPanel", () => {
  it("modified パネルを生成し diff コンテンツを非表示にする", () => {
    const { container, diffContent } = makeContainer()
    const data: PreviewData = {
      baseSvg: SIMPLE_SVG,
      headSvg: SIMPLE_SVG,
      changeType: "modified",
      isComplete: true,
    }
    renderPanel(container, diffContent, data)

    expect(diffContent.style.display).toBe("none")
    const panel = container.querySelector("[data-vdp-panel]")
    expect(panel).not.toBeNull()
    expect(panel!.textContent).toContain("panelTitle")
    expect(panel!.textContent).toContain("BASE")
    expect(panel!.textContent).toContain("HEAD")
    expect(panel!.textContent).toContain("Before")
    expect(panel!.textContent).toContain("After")
  })

  it("added の場合、Before に n/a、After に ADDED バッジが表示される", () => {
    const { container, diffContent } = makeContainer()
    const data: PreviewData = {
      baseSvg: null,
      headSvg: SIMPLE_SVG,
      changeType: "added",
      isComplete: true,
    }
    renderPanel(container, diffContent, data)

    const panel = container.querySelector("[data-vdp-panel]")!
    expect(panel.textContent).toContain("n/a")
    expect(panel.textContent).toContain("ADDED")
    expect(panel.textContent).toContain("newFile")
  })

  it("deleted の場合、After に DELETED バッジが表示される", () => {
    const { container, diffContent } = makeContainer()
    const data: PreviewData = {
      baseSvg: SIMPLE_SVG,
      headSvg: null,
      changeType: "deleted",
      isComplete: true,
    }
    renderPanel(container, diffContent, data)

    const panel = container.querySelector("[data-vdp-panel]")!
    expect(panel.textContent).toContain("DELETED")
    expect(panel.textContent).toContain("deleted")
  })

  it("isComplete=false の場合は一部復元の警告を表示する", () => {
    const { container, diffContent } = makeContainer()
    const data: PreviewData = {
      baseSvg: SIMPLE_SVG,
      headSvg: SIMPLE_SVG,
      changeType: "modified",
      isComplete: false,
    }
    renderPanel(container, diffContent, data)

    const panel = container.querySelector("[data-vdp-panel]")!
    expect(panel).not.toBeNull()
    expect(panel.textContent).toContain("diffTruncated")
  })

  it("isComplete=true の場合は警告を表示しない", () => {
    const { container, diffContent } = makeContainer()
    renderPanel(container, diffContent, {
      baseSvg: SIMPLE_SVG,
      headSvg: SIMPLE_SVG,
      changeType: "modified",
      isComplete: true,
    })
    expect(container.querySelector("[data-vdp-incomplete]")).toBeNull()
  })

  it("サイズ表示は viewBox ではなく width/height (dp) を使う", () => {
    const { container, diffContent } = makeContainer()
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 960 960"><path d="M0,0z" stroke-width="2"/></svg>'
    renderPanel(container, diffContent, { baseSvg: svg, headSvg: svg, changeType: "modified", isComplete: true })
    const text = container.querySelector("[data-vdp-panel]")!.textContent
    expect(text).toContain("W: 24dp | H: 24dp")
    expect(text).not.toContain("960dp")
  })

  it("light / dark の箱に前景色を設定し currentColor が背景に合わせて見える", () => {
    const { container, diffContent } = makeContainer()
    renderPanel(container, diffContent, { baseSvg: SIMPLE_SVG, headSvg: null, changeType: "deleted", isComplete: true })
    const svgs = container.querySelectorAll<HTMLElement>("[data-vdp-panel] svg")
    const colors = Array.from(svgs).map((s) => (s.parentElement as HTMLElement).style.color)
    expect(colors).toHaveLength(2)
    expect(colors[0]).not.toBe(colors[1])
  })

  it("同じコンテナに 2 回描画してもパネルは 1 つだけ", () => {
    const { container, diffContent } = makeContainer()
    const data: PreviewData = { baseSvg: SIMPLE_SVG, headSvg: SIMPLE_SVG, changeType: "modified", isComplete: true }
    renderPanel(container, diffContent, data)
    renderPanel(container, diffContent, data)
    expect(document.querySelectorAll("[data-vdp-panel]")).toHaveLength(1)
  })

  it("SVG がある場合、light/dark 両方のボックスが生成される", () => {
    const { container, diffContent } = makeContainer()
    const data: PreviewData = {
      baseSvg: SIMPLE_SVG,
      headSvg: SIMPLE_SVG,
      changeType: "modified",
      isComplete: true,
    }
    renderPanel(container, diffContent, data)

    const svgs = container.querySelectorAll("[data-vdp-panel] svg")
    // Before: light + dark, After: light + dark = 4 SVGs
    expect(svgs.length).toBe(4)
  })

  it("トグルボタンで diff コンテンツの表示を切り替えられる", () => {
    const { container, diffContent } = makeContainer()
    const data: PreviewData = {
      baseSvg: SIMPLE_SVG,
      headSvg: SIMPLE_SVG,
      changeType: "modified",
      isComplete: true,
    }
    renderPanel(container, diffContent, data)

    const btn = container.querySelector("[data-vdp-panel] button") as HTMLButtonElement
    expect(btn).not.toBeNull()
    expect(btn.textContent).toBe("showCodeDiff")
    expect(diffContent.style.display).toBe("none")

    btn.click()
    expect(diffContent.style.display).toBe("")
    expect(btn.textContent).toBe("hideCodeDiff")

    btn.click()
    expect(diffContent.style.display).toBe("none")
    expect(btn.textContent).toBe("showCodeDiff")
  })

  it("diffContent が null でもエラーにならない", () => {
    const { container } = makeContainer()
    const data: PreviewData = {
      baseSvg: SIMPLE_SVG,
      headSvg: null,
      changeType: "deleted",
      isComplete: true,
    }
    expect(() => renderPanel(container, null, data)).not.toThrow()
    expect(container.querySelector("[data-vdp-panel]")).not.toBeNull()
  })
})

// ─── removePanel ──────────────────────────────────────────────────────────────

describe("removePanel", () => {
  it("パネルを削除し diff コンテンツの表示を復元する", () => {
    const { container, diffContent } = makeContainer()
    const data: PreviewData = {
      baseSvg: SIMPLE_SVG,
      headSvg: SIMPLE_SVG,
      changeType: "modified",
      isComplete: true,
    }
    renderPanel(container, diffContent, data)
    expect(container.querySelector("[data-vdp-panel]")).not.toBeNull()
    expect(diffContent.style.display).toBe("none")

    removePanel(container, diffContent)
    expect(container.querySelector("[data-vdp-panel]")).toBeNull()
    expect(diffContent.style.display).toBe("")
  })

  it("パネルがなくてもエラーにならない", () => {
    const { container, diffContent } = makeContainer()
    expect(() => removePanel(container, diffContent)).not.toThrow()
  })

  it("/changes ビュー (コンテナ = diff 本体) でもコンテナ外のパネルを削除できる", () => {
    const wrap = document.createElement("div")
    const table = document.createElement("table")
    table.setAttribute("data-diff-anchor", "x")
    wrap.appendChild(table)
    document.body.appendChild(wrap)
    const data: PreviewData = { baseSvg: SIMPLE_SVG, headSvg: SIMPLE_SVG, changeType: "modified", isComplete: true }

    renderPanel(table, table, data)
    expect(table.previousElementSibling?.hasAttribute("data-vdp-panel")).toBe(true)

    removePanel(table, table)
    expect(document.querySelectorAll("[data-vdp-panel]")).toHaveLength(0)
    expect(table.style.display).toBe("")

    renderPanel(table, table, data)
    expect(document.querySelectorAll("[data-vdp-panel]")).toHaveLength(1)
  })
})

// ─── removeOrphanPanels ───────────────────────────────────────────────────────

describe("removeOrphanPanels", () => {
  it("対応するコンテナが消えたパネルだけを削除する", () => {
    const wrap = document.createElement("div")
    const kept = document.createElement("table")
    const gone = document.createElement("table")
    wrap.append(kept, gone)
    document.body.appendChild(wrap)
    const data: PreviewData = { baseSvg: SIMPLE_SVG, headSvg: null, changeType: "deleted", isComplete: true }
    renderPanel(kept, kept, data)
    renderPanel(gone, gone, data)
    gone.remove()

    removeOrphanPanels()
    const panels = document.querySelectorAll("[data-vdp-panel]")
    expect(panels).toHaveLength(1)
    expect(panels[0].nextElementSibling).toBe(kept)
  })
})

// ─── blob panel ───────────────────────────────────────────────────────────────

describe("renderBlobPanel / removeBlobPanels", () => {
  it("別ファイルのパネルを描画すると古いパネルは置き換わる", () => {
    const anchor = document.createElement("div")
    document.body.appendChild(anchor)
    renderBlobPanel(anchor, SIMPLE_SVG, "a.xml")
    renderBlobPanel(anchor, SIMPLE_SVG, "b.xml")
    const panels = document.querySelectorAll("[data-vdp-blob-panel]")
    expect(panels).toHaveLength(1)
    expect(panels[0].getAttribute("data-vdp-blob-panel")).toBe("b.xml")
  })

  it("exceptKey 以外のパネルを削除する", () => {
    const anchor = document.createElement("div")
    document.body.appendChild(anchor)
    renderBlobPanel(anchor, SIMPLE_SVG, "a.xml")
    removeBlobPanels("a.xml")
    expect(document.querySelectorAll("[data-vdp-blob-panel]")).toHaveLength(1)
    removeBlobPanels("b.xml")
    expect(document.querySelectorAll("[data-vdp-blob-panel]")).toHaveLength(0)
  })
})

