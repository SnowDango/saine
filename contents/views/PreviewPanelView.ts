import type { PreviewData, SelectorPreviewData, SelectorStateItem } from "../models/types"

import { t } from "~lib/i18n"

const MIN_PREVIEW_PX = 88
const MAX_PREVIEW_PX = 240

/** PR 用パネルに付ける属性。値はパネルごとの一意キー */
const PANEL_ATTR = "data-vdp-panel"
/** パネルを挿入したファイルコンテナに付ける属性。値は対応するパネルのキー */
const PANEL_REF_ATTR = "data-vdp-panel-ref"
/** blob ページ用パネルに付ける属性。値は表示しているファイルのキー */
const BLOB_PANEL_ATTR = "data-vdp-blob-panel"

/**
 * プレビューの背景テーマ。意図的に固定色（GitHub のテーマに関係なく light / dark を確認するため）。
 * fg は解決できない色（currentColor）を描くときの前景色。
 */
interface PreviewTheme {
  bg: string
  border: string
  fg: string
}

const LIGHT: PreviewTheme = { bg: "#ffffff", border: "#d0d7de", fg: "#1f2328" }
const DARK: PreviewTheme = { bg: "#0d1117", border: "#30363d", fg: "#e6edf3" }

// ─── SVG id uniquification ────────────────────────────────────────────────────

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}

function uniquifySvgIds(svgHtml: string, scope: string): string {
  try {
    const parser = new DOMParser()
    const doc = parser.parseFromString(svgHtml, "image/svg+xml")
    const svg = doc.documentElement
    if (!svg || svg.localName === "parsererror" || svg.tagName.toLowerCase() !== "svg") {
      return svgHtml
    }

    const idMap = new Map<string, string>()
    let seq = 0
    svg.querySelectorAll<HTMLElement>("[id]").forEach((el) => {
      const oldId = el.getAttribute("id")
      if (!oldId) return
      const newId = `${scope}_${seq++}`
      idMap.set(oldId, newId)
      el.setAttribute("id", newId)
    })

    if (idMap.size === 0) {
      return new XMLSerializer().serializeToString(svg)
    }

    const rewriteValue = (value: string): string => {
      let out = value
      for (const [oldId, newId] of idMap) {
        out = out.replace(
          new RegExp(`url\\(#${escapeRegExp(oldId)}\\)`, "g"),
          `url(#${newId})`
        )
        if (out === `#${oldId}`) out = `#${newId}`
      }
      return out
    }

    svg.querySelectorAll<HTMLElement>("*").forEach((el) => {
      for (const attrName of [
        "clip-path", "fill", "stroke", "filter", "mask",
        "marker-start", "marker-mid", "marker-end",
        "href", "xlink:href", "style",
      ]) {
        const v = el.getAttribute(attrName)
        if (!v) continue
        const rewritten = rewriteValue(v)
        if (rewritten !== v) el.setAttribute(attrName, rewritten)
      }
    })

    return new XMLSerializer().serializeToString(svg)
  } catch {
    return svgHtml
  }
}

// ─── Element builders ─────────────────────────────────────────────────────────

/** SVG 文字列からルート `<svg ...>` 開始タグの属性値を取り出す（子要素の属性は見ない） */
function svgRootAttr(svgHtml: string, name: string): string | null {
  const root = svgHtml.match(/<svg\b[^>]*>/)
  if (!root) return null
  const m = root[0].match(new RegExp(`\\s${name}=["']([^"']*)["']`))
  return m ? m[1] : null
}

/** SVG の width / height（Vector Drawable では dp 値）を返す */
function parseSvgSize(svgHtml: string): { w: number; h: number } | null {
  const w = parseFloat(svgRootAttr(svgHtml, "width") ?? "")
  const h = parseFloat(svgRootAttr(svgHtml, "height") ?? "")
  return w > 0 && h > 0 ? { w, h } : null
}

/**
 * 表示用の縦横比を返す。Android は viewport を width / height に引き伸ばすので width / height を優先し、
 * なければ viewBox を使う。
 */
function parseSvgAspectRatio(svgHtml: string): { w: number; h: number } | null {
  const size = parseSvgSize(svgHtml)
  if (size) return size
  const parts = (svgRootAttr(svgHtml, "viewBox") ?? "").trim().split(/[\s,]+/)
  if (parts.length === 4) {
    const w = parseFloat(parts[2])
    const h = parseFloat(parts[3])
    if (w > 0 && h > 0) return { w, h }
  }
  return null
}

/** dp サイズの表示要素を作る。width / height がなければ null */
function makeDimsLabel(svgHtml: string, extraCss = ""): HTMLElement | null {
  const size = parseSvgSize(svgHtml)
  if (!size) return null
  const el = document.createElement("div")
  el.textContent = `W: ${Math.round(size.w)}dp | H: ${Math.round(size.h)}dp`
  el.style.cssText = [
    "font-size:11px;",
    "color:var(--fgColor-muted,var(--color-fg-muted,#656d76));",
    extraCss,
  ].join("")
  return el
}

function calcSvgBoxDims(svgHtml: string, maxBoxWidth: number): { w: number; h: number } {
  const aspect = parseSvgAspectRatio(svgHtml)
  const ratio = aspect ? aspect.w / aspect.h : 1
  let svgW: number, svgH: number
  if (ratio >= 1) {
    // wider or square: fill available width, compute height
    svgW = Math.min(maxBoxWidth, MAX_PREVIEW_PX * ratio)
    svgH = Math.round(svgW / ratio)
  } else {
    // taller: fill available height, compute width
    svgH = Math.min(MAX_PREVIEW_PX, maxBoxWidth / ratio)
    svgW = Math.round(svgH * ratio)
  }
  return { w: Math.max(svgW, MIN_PREVIEW_PX), h: Math.max(svgH, MIN_PREVIEW_PX) }
}

function makeSvgBox(svgHtml: string, theme: PreviewTheme, scope: string, maxBoxWidth: number): HTMLElement {
  const { w: svgW, h: svgH } = calcSvgBoxDims(svgHtml, maxBoxWidth)

  const box = document.createElement("div")
  box.style.cssText = `
    width:${svgW}px;height:${svgH}px;
    display:flex;align-items:center;justify-content:center;
    background:${theme.bg};border:1px solid ${theme.border};color:${theme.fg};
    border-radius:6px;overflow:hidden;flex-shrink:0;
  `
  box.innerHTML = uniquifySvgIds(svgHtml, scope)
  const svgEl = box.querySelector("svg")
  if (svgEl) {
    // CSS でサイズを制御することで SVG の属性値（アニメーションのベース値）を壊さない
    ;(svgEl as SVGElement).style.cssText = "width:100%;height:100%;display:block;"
  }
  return box
}

function makeEmptyBox(label: string, height = MIN_PREVIEW_PX): HTMLElement {
  const box = document.createElement("div")
  box.style.cssText = [
    `width:${MIN_PREVIEW_PX}px;height:${height}px;`,
    "display:flex;align-items:center;justify-content:center;",
    "background:var(--bgColor-muted,var(--color-canvas-subtle,#f6f8fa));",
    "border:1px dashed var(--borderColor-default,var(--color-border-default,#d0d7de));",
    "border-radius:6px;flex-shrink:0;",
  ].join("")
  const span = document.createElement("span")
  span.textContent = label
  span.style.cssText = [
    "font-size:10px;text-align:center;padding:4px;",
    "color:var(--fgColor-muted,var(--color-fg-muted,#656d76));",
  ].join("")
  box.appendChild(span)
  return box
}

function makeBadge(text: string, bg: string): HTMLElement {
  const el = document.createElement("span")
  el.textContent = text
  el.style.cssText = `
    font-size:10px;font-weight:600;line-height:16px;
    padding:1px 6px;border-radius:10px;background:${bg};color:#fff;
  `
  return el
}

function makeColumn(
  title: string,
  badge: HTMLElement,
  svgHtml: string | null,
  emptyLabel: string,
  renderKey: string,
  maxBoxWidth: number,
  forcedBoxH?: number
): HTMLElement {
  const col = document.createElement("div")
  col.style.cssText = "flex:1;display:flex;flex-direction:column;align-items:center;gap:8px;"
  const titleRow = document.createElement("div")
  titleRow.style.cssText = "display:flex;align-items:center;gap:6px;"
  const titleEl = document.createElement("span")
  titleEl.textContent = title
  titleEl.style.cssText = [
    "font-size:12px;font-weight:600;",
    "color:var(--fgColor-muted,var(--color-fg-muted,#656d76));",
  ].join("")
  titleRow.appendChild(titleEl)
  titleRow.appendChild(badge)
  col.appendChild(titleRow)

  const boxes = document.createElement("div")
  boxes.setAttribute("data-vdp-boxes", "1")
  boxes.style.cssText = "display:flex;flex-wrap:wrap;gap:8px;justify-content:center;align-items:center;"
  if (forcedBoxH) boxes.style.minHeight = `${forcedBoxH}px`
  if (svgHtml) {
    boxes.appendChild(makeSvgBox(svgHtml, LIGHT, `${renderKey}_light`, maxBoxWidth))
    boxes.appendChild(makeSvgBox(svgHtml, DARK, `${renderKey}_dark`, maxBoxWidth))
  } else {
    boxes.appendChild(makeEmptyBox(emptyLabel, forcedBoxH))
    boxes.appendChild(makeEmptyBox(emptyLabel, forcedBoxH))
  }
  col.appendChild(boxes)
  const hint = document.createElement("div")
  hint.textContent = "light / dark"
  hint.style.cssText = [
    "font-size:11px;",
    "color:var(--fgColor-muted,var(--color-fg-muted,#656d76));",
  ].join("")
  col.appendChild(hint)
  const dimsEl = svgHtml ? makeDimsLabel(svgHtml) : null
  if (dimsEl) col.appendChild(dimsEl)
  return col
}

/** diff から一部だけ復元したプレビューであることを示す警告バー */
function makeIncompleteNotice(): HTMLElement {
  const el = document.createElement("div")
  el.setAttribute("data-vdp-incomplete", "1")
  el.textContent = t("diffTruncated")
  el.style.cssText = [
    "padding:6px 16px;font-size:12px;",
    "color:var(--fgColor-attention,var(--color-attention-fg,#9a6700));",
    "background:var(--bgColor-attention-muted,var(--color-attention-subtle,#fff8c5));",
    "border-bottom:1px solid var(--borderColor-default,var(--color-border-default,#d0d7de));",
  ].join("")
  return el
}

// ─── Panel insertion / removal ────────────────────────────────────────────────

let panelRenderSeq = 0

/**
 * パネルをファイルコンテナに対応づけて挿入する。
 * /changes ビューではコンテナ自身が diff 本体なのでパネルはコンテナの外（直前）に入る。
 * そのため、コンテナにパネルのキーを記録し、削除時はキーで探す。
 * 既に挿入済みのパネルがあれば先に取り除くので、同じコンテナに二重に挿入されない。
 */
function insertPanel(container: Element, diffContent: HTMLElement | null, panel: HTMLElement, key: string): void {
  removePanel(container, null)
  panel.setAttribute(PANEL_ATTR, key)
  container.setAttribute(PANEL_REF_ATTR, key)

  if (diffContent?.parentElement) {
    // GitHub がコンテナを差し替えた場合に残った古いパネルを取り除く
    const prev = diffContent.previousElementSibling
    if (prev?.hasAttribute(PANEL_ATTR)) prev.remove()
    diffContent.parentElement.insertBefore(panel, diffContent)
    return
  }
  const header = container.querySelector(".file-header")
  if (header) {
    header.insertAdjacentElement("afterend", panel)
    return
  }
  container.appendChild(panel)
}

// ─── Public API ───────────────────────────────────────────────────────────────

/**
 * プレビューパネルを生成し、指定したコンテナの diff コンテンツの前に挿入する。
 */
export function renderPanel(
  container: Element,
  diffContent: HTMLElement | null,
  data: PreviewData
): void {
  if (diffContent) diffContent.style.display = "none"

  const { baseSvg, headSvg, changeType } = data

  const panel = document.createElement("div")
  const panelKey = `vdp_panel_${panelRenderSeq++}`
  panel.style.cssText = [
    "font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;",
    "border-bottom:1px solid var(--borderColor-default,var(--color-border-default,#d0d7de));",
  ].join("")

  // ── Header bar ──
  const headerBar = document.createElement("div")
  headerBar.style.cssText = [
    "display:flex;align-items:center;justify-content:space-between;",
    "padding:8px 16px;",
    "background:var(--bgColor-muted,var(--color-canvas-subtle,#f6f8fa));",
    "border-bottom:1px solid var(--borderColor-default,var(--color-border-default,#d0d7de));",
  ].join("")
  const left = document.createElement("div")
  left.style.cssText = "display:flex;align-items:center;gap:8px;"
  const panelTitle = document.createElement("span")
  panelTitle.textContent = t("panelTitle")
  panelTitle.style.cssText = [
    "font-size:12px;font-weight:600;line-height:20px;",
    "color:var(--fgColor-default,var(--color-fg-default,#1f2328));",
  ].join("")
  left.appendChild(panelTitle)
  headerBar.appendChild(left)

  // ── Toggle button ──
  let codeVisible = false
  const toggleBtn = document.createElement("button")
  toggleBtn.textContent = t("showCodeDiff")
  toggleBtn.style.cssText = [
    "font-size:12px;background:none;border:none;",
    "cursor:pointer;padding:2px 6px;border-radius:4px;font-family:inherit;",
    "color:var(--fgColor-accent,var(--color-accent-fg,#0969da));",
  ].join("")
  toggleBtn.addEventListener("mouseenter", () => {
    toggleBtn.style.background = "var(--bgColor-neutral-muted,var(--color-neutral-subtle,#f3f4f6))"
  })
  toggleBtn.addEventListener("mouseleave", () => { toggleBtn.style.background = "none" })
  toggleBtn.addEventListener("click", () => {
    codeVisible = !codeVisible
    if (diffContent) diffContent.style.display = codeVisible ? "" : "none"
    toggleBtn.textContent = codeVisible ? t("hideCodeDiff") : t("showCodeDiff")
  })
  headerBar.appendChild(toggleBtn)
  panel.appendChild(headerBar)
  if (!data.isComplete) panel.appendChild(makeIncompleteNotice())

  // ── Body ──
  const body = document.createElement("div")
  body.style.cssText = [
    "display:flex;align-items:center;padding:16px 24px;",
    "background:var(--bgColor-default,var(--color-canvas-default,#ffffff));",
  ].join("")

  const divider = document.createElement("div")
  divider.style.cssText = [
    "width:1px;margin:0 24px;flex-shrink:0;align-self:stretch;",
    "background:var(--borderColor-default,var(--color-border-default,#d0d7de));",
  ].join("")

  const afterBadgeText =
    changeType === "added" ? "ADDED" : changeType === "deleted" ? "DELETED" : "HEAD"
  const afterBadgeColor =
    changeType === "added" ? "#1a7f37" : changeType === "deleted" ? "#cf222e" : "#0969da"

  const buildBody = (width: number) => {
    const bodyPadding = 24 * 2
    const dividerTotalWidth = 1 + 24 * 2
    const colWidth = Math.floor((width - bodyPadding - dividerTotalWidth) / 2)
    const boxGap = 8
    const mbw = Math.max(MIN_PREVIEW_PX, Math.floor((colWidth - boxGap) / 2))

    // Compute unified box height from both SVGs before creating elements
    const unifiedBoxH = Math.max(
      baseSvg ? calcSvgBoxDims(baseSvg, mbw).h : MIN_PREVIEW_PX,
      headSvg ? calcSvgBoxDims(headSvg, mbw).h : MIN_PREVIEW_PX
    )

    // Clear previous children
    body.innerHTML = ""

    body.appendChild(
      makeColumn(
        "Before",
        changeType === "added" ? makeBadge("n/a", "#8c959f") : makeBadge("BASE", "#6e40c9"),
        baseSvg,
        changeType === "added" ? t("newFile") : t("noPreview"),
        `${panelKey}_before`,
        mbw,
        unifiedBoxH
      )
    )
    body.appendChild(divider)
    body.appendChild(
      makeColumn(
        "After",
        makeBadge(afterBadgeText, afterBadgeColor),
        headSvg,
        changeType === "deleted" ? t("deleted") : t("noPreview"),
        `${panelKey}_after`,
        mbw,
        unifiedBoxH
      )
    )
  }

  // ── Responsive layout: switch to vertical when too narrow ──
  const VERTICAL_THRESHOLD = 500
  const applyLayout = (width: number) => {
    const borderVar = "var(--borderColor-default,var(--color-border-default,#d0d7de))"
    if (width < VERTICAL_THRESHOLD) {
      body.style.flexDirection = "column"
      body.style.alignItems = "stretch"
      body.style.gap = "16px"
      divider.style.cssText = `height:1px;flex-shrink:0;background:${borderVar};`
    } else {
      body.style.flexDirection = "row"
      body.style.alignItems = ""
      body.style.gap = "0"
      divider.style.cssText = `width:1px;margin:0 24px;flex-shrink:0;align-self:stretch;background:${borderVar};`
    }
  }
  if (typeof ResizeObserver !== "undefined") {
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        applyLayout(entry.contentRect.width)
      }
    })
    ro.observe(body)
  }

  // Insert panel first so we can measure the accurate width synchronously
  panel.appendChild(body)
  insertPanel(container, diffContent, panel, panelKey)

  // Measure accurate width after DOM insertion and build once
  const panelWidth = panel.getBoundingClientRect().width
    || (container as HTMLElement).getBoundingClientRect?.().width
    || (container as HTMLElement).offsetWidth
    || 800
  buildBody(panelWidth)
  applyLayout(panelWidth)
}

/**
 * コンテナに対応するプレビューパネルを削除し、元の diff 表示を復元する。
 * パネルがコンテナの外（/changes ビュー）にあっても、記録したキーで探して削除する。
 */
export function removePanel(container: Element, diffContent: HTMLElement | null): void {
  const key = container.getAttribute(PANEL_REF_ATTR)
  if (key) {
    document.querySelectorAll(`[${PANEL_ATTR}="${key}"]`).forEach((p) => p.remove())
    container.removeAttribute(PANEL_REF_ATTR)
  }
  container.querySelectorAll(`[${PANEL_ATTR}]`).forEach((p) => p.remove())
  if (diffContent) diffContent.style.display = ""
}

/**
 * コンテナに挿入したパネルがまだページにあるかを返す。
 * パネルを挿入していない（処理中・描画対象外）コンテナでは null を返す。
 */
export function hasPanel(container: Element): boolean | null {
  const key = container.getAttribute(PANEL_REF_ATTR)
  if (!key) return null
  return document.querySelector(`[${PANEL_ATTR}="${key}"]`) !== null
}

/**
 * 対応するファイルコンテナがページから消えたパネルを削除する。
 * GitHub が diff を再描画してコンテナを差し替えたときに、古いパネルが残らないようにする。
 */
export function removeOrphanPanels(): void {
  document.querySelectorAll<HTMLElement>(`[${PANEL_ATTR}]`).forEach((panel) => {
    const key = panel.getAttribute(PANEL_ATTR)
    if (!key || !document.querySelector(`[${PANEL_REF_ATTR}="${key}"]`)) panel.remove()
  })
}

// ─── Blob single-file preview ─────────────────────────────────────────────────

const MAX_BLOB_PX = 480

/**
 * blob ページのプレビューパネルを削除する。exceptKey を指定すると、そのファイルのパネルだけ残す。
 * SPA 遷移で別のファイルを開いたときに古いプレビューが残らないようにする。
 */
export function removeBlobPanels(exceptKey: string | null = null): void {
  document.querySelectorAll<HTMLElement>(`[${BLOB_PANEL_ATTR}]`).forEach((panel) => {
    if (exceptKey === null || panel.getAttribute(BLOB_PANEL_ATTR) !== exceptKey) panel.remove()
  })
}

/**
 * blob ページ用の大きめシングルビューパネルを生成し、anchor 要素の指定位置に挿入する。
 * - "afterend"   : anchor の直後（最終コミットボックスの下）
 * - "beforebegin": anchor の直前（フォールバック用）
 * fileKey は表示しているファイルを識別するキーで、{@link removeBlobPanels} で使う。
 *
 * GitHub Primer の CSS カスタムプロパティを使用してライト/ダークモードに自動対応する。
 */
export function renderBlobPanel(
  anchor: Element,
  svgHtml: string,
  fileKey: string,
  position: InsertPosition = "afterend"
): void {
  const seq = panelRenderSeq++
  removeBlobPanels()

  const panel = document.createElement("div")
  panel.setAttribute(BLOB_PANEL_ATTR, fileKey)
  panel.style.cssText = [
    "font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;",
    "border:1px solid var(--borderColor-default,var(--color-border-default,#d0d7de));",
    "border-radius:6px;",
    "overflow:hidden;",
    "margin:8px 0;",
    "width:100%;",
    "box-sizing:border-box;",
  ].join("")

  // ── Header ──
  const headerBar = document.createElement("div")
  headerBar.style.cssText = [
    "display:flex;align-items:center;gap:8px;",
    "padding:8px 16px;",
    "background:var(--bgColor-muted,var(--color-canvas-subtle,#f6f8fa));",
    "border-bottom:1px solid var(--borderColor-default,var(--color-border-default,#d0d7de));",
  ].join("")

  // アイコン（SVG の絵文字の代わりに GitHub スタイルの小さなドット）
  const titleEl = document.createElement("span")
  titleEl.textContent = t("blobPanelTitle")
  titleEl.style.cssText = [
    "font-size:12px;font-weight:600;",
    "color:var(--fgColor-default,var(--color-fg-default,#1f2328));",
    "line-height:20px;",
  ].join("")

  headerBar.appendChild(titleEl)
  panel.appendChild(headerBar)

  // ── Body ──
  const body = document.createElement("div")
  body.style.cssText = [
    "padding:16px 24px;",
    "background:var(--bgColor-default,var(--color-canvas-default,#ffffff));",
  ].join("")

  const buildBody = (panelW: number) => {
    body.innerHTML = ""
    const boxGap = 16
    const bodyPadding = 24 * 2
    const mbw = Math.max(
      MIN_PREVIEW_PX,
      Math.min(MAX_BLOB_PX, Math.floor((panelW - bodyPadding - boxGap) / 2))
    )

    const row = document.createElement("div")
    row.style.cssText =
      "display:flex;flex-wrap:wrap;gap:16px;justify-content:center;align-items:flex-end;"

    const mkThemeCol = (theme: PreviewTheme, label: string, suffix: string) => {
      const col = document.createElement("div")
      col.style.cssText = "display:flex;flex-direction:column;align-items:center;gap:6px;"
      col.appendChild(makeSvgBox(svgHtml, theme, `vdp_blob_${seq}_${suffix}`, mbw))
      const lbl = document.createElement("span")
      lbl.textContent = label
      lbl.style.cssText = [
        "font-size:11px;",
        "color:var(--fgColor-muted,var(--color-fg-muted,#656d76));",
      ].join("")
      col.appendChild(lbl)
      return col
    }

    // light / dark の SVG プレビューは意図的に固定色（テーマ確認用）
    row.appendChild(mkThemeCol(LIGHT, "light", "l"))
    row.appendChild(mkThemeCol(DARK, "dark", "d"))
    body.appendChild(row)

    const dims = makeDimsLabel(svgHtml, "text-align:center;margin-top:8px;")
    if (dims) body.appendChild(dims)
  }

  panel.appendChild(body)
  anchor.insertAdjacentElement(position, panel)

  const w = panel.getBoundingClientRect().width || 800
  buildBody(w)

  if (typeof ResizeObserver !== "undefined") {
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) buildBody(entry.contentRect.width)
    })
    ro.observe(panel)
  }
}

// ─── Selector preview panel ───────────────────────────────────────────────────

const SELECTOR_BOX_PX = 96

function makeImageBox(url: string, theme: PreviewTheme): HTMLElement {
  const box = document.createElement("div")
  box.style.cssText = [
    `width:${SELECTOR_BOX_PX}px;height:${SELECTOR_BOX_PX}px;`,
    "display:flex;align-items:center;justify-content:center;",
    `background:${theme.bg};border:1px solid ${theme.border};`,
    "border-radius:6px;overflow:hidden;flex-shrink:0;",
  ].join("")
  const img = document.createElement("img")
  img.src = url
  img.alt = ""
  img.style.cssText = "max-width:100%;max-height:100%;object-fit:contain;display:block;"
  box.appendChild(img)
  return box
}

function makeSelectorStateSection(
  item: SelectorStateItem,
  renderKeyPrefix: string
): HTMLElement {
  const section = document.createElement("div")
  section.style.cssText = "display:flex;flex-direction:column;align-items:center;gap:6px;"

  // State label
  const label = document.createElement("div")
  label.textContent = item.stateLabel
  label.style.cssText = [
    "font-size:10px;font-weight:600;max-width:180px;",
    "overflow:hidden;text-overflow:ellipsis;white-space:nowrap;",
    "padding:1px 8px;border-radius:10px;",
    "background:var(--bgColor-neutral-muted,var(--color-neutral-subtle,#f3f4f6));",
    "color:var(--fgColor-muted,var(--color-fg-muted,#656d76));",
  ].join("")
  section.appendChild(label)

  // light / dark boxes
  const boxes = document.createElement("div")
  boxes.style.cssText = "display:flex;gap:8px;justify-content:center;"
  if (item.svg) {
    boxes.appendChild(makeSvgBox(item.svg, LIGHT, `${renderKeyPrefix}_l`, SELECTOR_BOX_PX))
    boxes.appendChild(makeSvgBox(item.svg, DARK, `${renderKeyPrefix}_d`, SELECTOR_BOX_PX))
  } else if (item.imageUrl) {
    boxes.appendChild(makeImageBox(item.imageUrl, LIGHT))
    boxes.appendChild(makeImageBox(item.imageUrl, DARK))
  } else {
    boxes.appendChild(makeEmptyBox(t("noPreview")))
    boxes.appendChild(makeEmptyBox(t("noPreview")))
  }
  section.appendChild(boxes)

  // Dimensions (SVG のみ)
  const dimsEl = item.svg ? makeDimsLabel(item.svg) : null
  if (dimsEl) section.appendChild(dimsEl)

  return section
}

function makeSelectorColumn(
  title: string,
  badge: HTMLElement,
  states: SelectorStateItem[] | null,
  emptyLabel: string,
  renderKeyPrefix: string
): HTMLElement {
  const col = document.createElement("div")
  col.style.cssText = "flex:1;display:flex;flex-direction:column;gap:16px;align-items:center;"

  // Column title row
  const titleRow = document.createElement("div")
  titleRow.style.cssText = "display:flex;align-items:center;gap:6px;"
  const titleEl = document.createElement("span")
  titleEl.textContent = title
  titleEl.style.cssText = [
    "font-size:12px;font-weight:600;",
    "color:var(--fgColor-muted,var(--color-fg-muted,#656d76));",
  ].join("")
  titleRow.appendChild(titleEl)
  titleRow.appendChild(badge)
  col.appendChild(titleRow)

  if (!states || states.length === 0) {
    col.appendChild(makeEmptyBox(emptyLabel))
  } else {
    for (const [i, item] of states.entries()) {
      col.appendChild(makeSelectorStateSection(item, `${renderKeyPrefix}_${i}`))
    }
  }

  return col
}

export function renderSelectorPanel(
  container: Element,
  diffContent: HTMLElement | null,
  data: SelectorPreviewData
): void {
  if (diffContent) diffContent.style.display = "none"

  const { changeType, baseStates, headStates } = data
  const panelKey = `vdp_sel_${panelRenderSeq++}`

  const panel = document.createElement("div")
  panel.style.cssText = [
    "font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;",
    "border-bottom:1px solid var(--borderColor-default,var(--color-border-default,#d0d7de));",
  ].join("")

  // ── Header ──
  const headerBar = document.createElement("div")
  headerBar.style.cssText = [
    "display:flex;align-items:center;justify-content:space-between;",
    "padding:8px 16px;",
    "background:var(--bgColor-muted,var(--color-canvas-subtle,#f6f8fa));",
    "border-bottom:1px solid var(--borderColor-default,var(--color-border-default,#d0d7de));",
  ].join("")
  const left = document.createElement("div")
  left.style.cssText = "display:flex;align-items:center;gap:8px;"
  const panelTitle = document.createElement("span")
  panelTitle.textContent = t("panelTitle")
  panelTitle.style.cssText = [
    "font-size:12px;font-weight:600;line-height:20px;",
    "color:var(--fgColor-default,var(--color-fg-default,#1f2328));",
  ].join("")
  left.appendChild(panelTitle)
  left.appendChild(makeBadge("selector", "#6e40c9"))
  headerBar.appendChild(left)

  let codeVisible = false
  const toggleBtn = document.createElement("button")
  toggleBtn.textContent = t("showCodeDiff")
  toggleBtn.style.cssText = [
    "font-size:12px;background:none;border:none;",
    "cursor:pointer;padding:2px 6px;border-radius:4px;font-family:inherit;",
    "color:var(--fgColor-accent,var(--color-accent-fg,#0969da));",
  ].join("")
  toggleBtn.addEventListener("mouseenter", () => {
    toggleBtn.style.background = "var(--bgColor-neutral-muted,var(--color-neutral-subtle,#f3f4f6))"
  })
  toggleBtn.addEventListener("mouseleave", () => { toggleBtn.style.background = "none" })
  toggleBtn.addEventListener("click", () => {
    codeVisible = !codeVisible
    if (diffContent) diffContent.style.display = codeVisible ? "" : "none"
    toggleBtn.textContent = codeVisible ? t("hideCodeDiff") : t("showCodeDiff")
  })
  headerBar.appendChild(toggleBtn)
  panel.appendChild(headerBar)

  // ── Body ──
  const body = document.createElement("div")
  body.style.cssText = [
    "display:flex;padding:16px 24px;",
    "background:var(--bgColor-default,var(--color-canvas-default,#ffffff));",
  ].join("")

  const afterBadgeText =
    changeType === "added" ? "ADDED" : changeType === "deleted" ? "DELETED" : "HEAD"
  const afterBadgeColor =
    changeType === "added" ? "#1a7f37" : changeType === "deleted" ? "#cf222e" : "#0969da"

  body.appendChild(
    makeSelectorColumn(
      "Before",
      changeType === "added" ? makeBadge("n/a", "#8c959f") : makeBadge("BASE", "#6e40c9"),
      baseStates,
      changeType === "added" ? t("newFile") : t("noPreview"),
      `${panelKey}_base`
    )
  )

  const divider = document.createElement("div")
  divider.style.cssText = [
    "width:1px;margin:0 24px;flex-shrink:0;align-self:stretch;",
    "background:var(--borderColor-default,var(--color-border-default,#d0d7de));",
  ].join("")
  body.appendChild(divider)

  body.appendChild(
    makeSelectorColumn(
      "After",
      makeBadge(afterBadgeText, afterBadgeColor),
      headStates,
      changeType === "deleted" ? t("deleted") : t("noPreview"),
      `${panelKey}_head`
    )
  )

  panel.appendChild(body)
  insertPanel(container, diffContent, panel, panelKey)
}
