const SVG_NS = "http://www.w3.org/2000/svg"

/**
 * 解決できないリソース参照（`@color/...`）やテーマ属性（`?attr/...`）に使う色。
 * プレビュー側で light / dark それぞれの前景色が `color` として与えられるため、
 * 背景に応じた見やすい色で描画される。
 */
export const UNRESOLVED_COLOR = "currentColor"

/** 塗り（fill / stroke）の色と不透明度。color は SVG の paint 値（`#RRGGBB` / `currentColor` / `url(#id)`） */
interface Paint {
  color: string
  opacity: number
}

/** `@android:color/...` のうち値が固定されているもの。null は「塗らない」 */
const ANDROID_SYSTEM_COLORS: Record<string, string | null> = {
  white: "#FFFFFF",
  black: "#000000",
  transparent: null,
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function localNameOf(el: Element): string {
  return el.tagName.split(":").pop()?.toLowerCase() ?? ""
}

function androidAttr(el: Element, name: string): string | null {
  return el.getAttribute("android:" + name) || el.getAttribute(name) || null
}

function numAttr(el: Element, name: string, fallback: number): number {
  const v = parseFloat(androidAttr(el, name) ?? "")
  return Number.isFinite(v) ? v : fallback
}

/** 浮動小数点の誤差を丸めて SVG 属性向けの文字列にする */
function fmt(v: number): string {
  return String(Number(v.toFixed(6)))
}

function roundOpacity(v: number): number {
  return Math.round(v * 1000) / 1000
}

/** `#RGB` / `#ARGB` / `#RRGGBB` / `#AARRGGBB` を解析する。不正な値は null */
function parseHexColor(value: string): Paint | null {
  const raw = value.trim().replace(/^#/, "")
  if (!/^[0-9a-f]+$/i.test(raw)) return null

  if (raw.length === 8) {
    return {
      color: "#" + raw.substring(2),
      opacity: roundOpacity(parseInt(raw.substring(0, 2), 16) / 255),
    }
  }
  if (raw.length === 6) return { color: "#" + raw, opacity: 1 }
  if (raw.length === 4) {
    return {
      color: "#" + raw[1] + raw[1] + raw[2] + raw[2] + raw[3] + raw[3],
      opacity: roundOpacity(parseInt(raw[0] + raw[0], 16) / 255),
    }
  }
  if (raw.length === 3) {
    return { color: "#" + raw[0] + raw[0] + raw[1] + raw[1] + raw[2] + raw[2], opacity: 1 }
  }
  return null
}

/**
 * Android の色指定を SVG の塗りに変換する。null は「塗らない」を意味する。
 * - `#...` はそのまま変換
 * - `@android:color/white|black|transparent` は固定値に変換
 * - それ以外の参照（`@color/...` / `?attr/...` など）は {@link UNRESOLVED_COLOR}
 */
function resolveColor(value: string | null): Paint | null {
  if (!value) return null
  const v = value.trim()
  if (v.startsWith("#")) return parseHexColor(v)

  const system = v.match(/^@android:color\/(\w+)$/)
  if (system && system[1] in ANDROID_SYSTEM_COLORS) {
    const color = ANDROID_SYSTEM_COLORS[system[1]]
    return color ? { color, opacity: 1 } : null
  }

  if (v.startsWith("@") || v.startsWith("?")) return { color: UNRESOLVED_COLOR, opacity: 1 }
  return null
}

// ─── Gradient (<aapt:attr name="android:fillColor"><gradient/></aapt:attr>) ──

let idCounter = 0

const TILE_MODE_TO_SPREAD: Record<string, string> = {
  clamp: "pad",
  repeat: "repeat",
  mirror: "reflect",
}

/** path の子要素 `<aapt:attr name="android:{attrName}">` 内の `<gradient>` を返す */
function findInlineGradient(el: Element, attrName: string): Element | null {
  for (const child of Array.from(el.children)) {
    if (localNameOf(child) !== "attr") continue
    if (child.getAttribute("name") !== `android:${attrName}`) continue
    return Array.from(child.children).find((c) => localNameOf(c) === "gradient") ?? null
  }
  return null
}

interface GradientStop {
  offset: number
  paint: Paint | null
}

function gradientStops(grad: Element): GradientStop[] {
  const items = Array.from(grad.children).filter((c) => localNameOf(c) === "item")
  if (items.length > 0) {
    return items.map((item) => ({
      offset: numAttr(item, "offset", 0),
      paint: resolveColor(androidAttr(item, "color")),
    }))
  }
  const stops: GradientStop[] = [{ offset: 0, paint: resolveColor(androidAttr(grad, "startColor")) }]
  const center = androidAttr(grad, "centerColor")
  if (center) stops.push({ offset: 0.5, paint: resolveColor(center) })
  stops.push({ offset: 1, paint: resolveColor(androidAttr(grad, "endColor")) })
  return stops
}

/**
 * Android の `<gradient>` を SVG の linearGradient / radialGradient に変換して defs に追加し、
 * 塗りとして参照する Paint を返す。SVG に相当するものがない sweep は先頭色の単色で代用する。
 */
function convertGradient(grad: Element, svgDoc: Document, defs: Element): Paint | null {
  const stops = gradientStops(grad)
  const type = (androidAttr(grad, "type") ?? "linear").toLowerCase()

  if (type === "sweep") {
    return stops.find((s) => s.paint)?.paint ?? null
  }

  const id = `vdp_grad_${idCounter++}`
  const gradEl = svgDoc.createElementNS(SVG_NS, type === "radial" ? "radialGradient" : "linearGradient")
  gradEl.setAttribute("id", id)
  gradEl.setAttribute("gradientUnits", "userSpaceOnUse")

  if (type === "radial") {
    gradEl.setAttribute("cx", fmt(numAttr(grad, "centerX", 0)))
    gradEl.setAttribute("cy", fmt(numAttr(grad, "centerY", 0)))
    gradEl.setAttribute("r", fmt(numAttr(grad, "gradientRadius", 0)))
  } else {
    gradEl.setAttribute("x1", fmt(numAttr(grad, "startX", 0)))
    gradEl.setAttribute("y1", fmt(numAttr(grad, "startY", 0)))
    gradEl.setAttribute("x2", fmt(numAttr(grad, "endX", 0)))
    gradEl.setAttribute("y2", fmt(numAttr(grad, "endY", 0)))
  }

  const spread = TILE_MODE_TO_SPREAD[(androidAttr(grad, "tileMode") ?? "clamp").toLowerCase()]
  if (spread && spread !== "pad") gradEl.setAttribute("spreadMethod", spread)

  for (const stop of stops) {
    const stopEl = svgDoc.createElementNS(SVG_NS, "stop")
    stopEl.setAttribute("offset", fmt(stop.offset))
    stopEl.setAttribute("stop-color", stop.paint?.color ?? "#000000")
    const opacity = stop.paint ? stop.paint.opacity : 0
    if (opacity < 1) stopEl.setAttribute("stop-opacity", String(opacity))
    gradEl.appendChild(stopEl)
  }

  defs.appendChild(gradEl)
  return { color: `url(#${id})`, opacity: 1 }
}

// ─── Element conversion ───────────────────────────────────────────────────────

/**
 * Android の group 変換を SVG の transform に変換する。
 * Android（VGroup#updateLocalMatrix）は
 *   translate(-pivot) → scale → rotate → translate(translate + pivot)
 * の順に適用するため、SVG（右から順に適用）では
 *   translate(translate + pivot) rotate(rotation) scale(scale) translate(-pivot)
 * となる。scale も pivot 基準で行われる点に注意。
 */
function buildGroupTransform(el: Element): string {
  const rotation = numAttr(el, "rotation", 0)
  const pivotX = numAttr(el, "pivotX", 0)
  const pivotY = numAttr(el, "pivotY", 0)
  const scaleX = numAttr(el, "scaleX", 1)
  const scaleY = numAttr(el, "scaleY", 1)
  const translateX = numAttr(el, "translateX", 0)
  const translateY = numAttr(el, "translateY", 0)

  const hasRotateOrScale = rotation !== 0 || scaleX !== 1 || scaleY !== 1
  if (!hasRotateOrScale) {
    return translateX !== 0 || translateY !== 0 ? `translate(${fmt(translateX)} ${fmt(translateY)})` : ""
  }

  const parts: string[] = []
  const originX = translateX + pivotX
  const originY = translateY + pivotY
  if (originX !== 0 || originY !== 0) parts.push(`translate(${fmt(originX)} ${fmt(originY)})`)
  if (rotation !== 0) parts.push(`rotate(${fmt(rotation)})`)
  if (scaleX !== 1 || scaleY !== 1) parts.push(`scale(${fmt(scaleX)} ${fmt(scaleY)})`)
  if (pivotX !== 0 || pivotY !== 0) parts.push(`translate(${fmt(-pivotX)} ${fmt(-pivotY)})`)
  return parts.join(" ")
}

/** fill / stroke の色と alpha を path に設定する。Android と同様に色の alpha と *Alpha 属性は掛け合わせる */
function applyPaint(
  el: Element,
  path: Element,
  kind: "fill" | "stroke",
  svgDoc: Document,
  defs: Element
): void {
  const colorAttr = kind === "fill" ? "fillColor" : "strokeColor"
  const gradient = findInlineGradient(el, colorAttr)
  const paint = gradient ? convertGradient(gradient, svgDoc, defs) : resolveColor(androidAttr(el, colorAttr))

  if (!paint) {
    // Android では fillColor / strokeColor の既定値は透明（塗らない）
    if (kind === "fill") path.setAttribute("fill", "none")
    return
  }

  path.setAttribute(kind, paint.color)
  const alpha = numAttr(el, kind === "fill" ? "fillAlpha" : "strokeAlpha", 1)
  const opacity = roundOpacity(paint.opacity * alpha)
  if (opacity < 1) path.setAttribute(`${kind}-opacity`, String(opacity))
}

function applyPathAttributes(el: Element, path: Element, svgDoc: Document, defs: Element): void {
  const pathData = androidAttr(el, "pathData")
  if (pathData) path.setAttribute("d", pathData)

  applyPaint(el, path, "fill", svgDoc, defs)

  const fillType = androidAttr(el, "fillType")
  if (fillType) {
    path.setAttribute("fill-rule", fillType.toLowerCase() === "evenodd" ? "evenodd" : "nonzero")
  }

  applyPaint(el, path, "stroke", svgDoc, defs)

  const strokeWidth = androidAttr(el, "strokeWidth")
  if (strokeWidth) path.setAttribute("stroke-width", strokeWidth)

  const strokeLineCap = androidAttr(el, "strokeLineCap")
  if (strokeLineCap) path.setAttribute("stroke-linecap", strokeLineCap.toLowerCase())

  const strokeLineJoin = androidAttr(el, "strokeLineJoin")
  if (strokeLineJoin) path.setAttribute("stroke-linejoin", strokeLineJoin.toLowerCase())

  const strokeMiterLimit = androidAttr(el, "strokeMiterLimit")
  if (strokeMiterLimit) path.setAttribute("stroke-miterlimit", strokeMiterLimit)
}

/**
 * 子要素を順に変換する。
 * Android の `<clip-path>` は同じ group 内で「それ以降」に描かれる要素だけをクリップし、
 * 複数あれば重ねて（交差して）適用される。これを入れ子の `<g clip-path>` で再現する。
 */
function convertChildren(parent: Element, svgParent: Element, svgDoc: Document, defs: Element): void {
  let target = svgParent
  for (const child of Array.from(parent.children)) {
    if (localNameOf(child) === "clip-path") {
      const pathData = androidAttr(child, "pathData")
      if (!pathData) continue
      const clipId = `vdp_clip_${idCounter++}`
      const clipPath = svgDoc.createElementNS(SVG_NS, "clipPath")
      clipPath.setAttribute("id", clipId)
      const p = svgDoc.createElementNS(SVG_NS, "path")
      p.setAttribute("d", pathData)
      clipPath.appendChild(p)
      defs.appendChild(clipPath)

      const clipped = svgDoc.createElementNS(SVG_NS, "g")
      clipped.setAttribute("clip-path", `url(#${clipId})`)
      target.appendChild(clipped)
      target = clipped
      continue
    }
    const converted = convertElement(child, svgDoc, defs)
    if (converted) target.appendChild(converted)
  }
}

function convertElement(el: Element, svgDoc: Document, defs: Element): Element | null {
  const localName = localNameOf(el)

  if (localName === "path") {
    const path = svgDoc.createElementNS(SVG_NS, "path")
    applyPathAttributes(el, path, svgDoc, defs)
    return path
  }

  if (localName === "group") {
    const g = svgDoc.createElementNS(SVG_NS, "g")
    const transform = buildGroupTransform(el)
    if (transform) g.setAttribute("transform", transform)
    convertChildren(el, g, svgDoc, defs)
    return g
  }

  return null
}

// ─── Tint ─────────────────────────────────────────────────────────────────────

/**
 * `<vector android:tint>` を解決する。既定の tintMode（src_in）と src_atop のみ対応し、
 * それ以外のモードでは tint を無視する。
 */
function resolveTint(vector: Element): Paint | null {
  const tint = androidAttr(vector, "tint")
  if (!tint) return null
  const mode = (androidAttr(vector, "tintMode") ?? "src_in").toLowerCase()
  if (mode !== "src_in" && mode !== "src_atop") return null
  return resolveColor(tint)
}

/**
 * src_in の tint を適用する。描画される部分の色をすべて tint 色に置き換え、
 * 各要素の不透明度（元の alpha）は保つ。tint 自体の alpha は呼び出し側で全体の opacity に掛ける。
 */
function applyTint(svg: Element, tint: Paint): void {
  for (const path of Array.from(svg.querySelectorAll("path"))) {
    if (path.parentElement && localNameOf(path.parentElement) === "clippath") continue
    for (const kind of ["fill", "stroke"] as const) {
      const value = path.getAttribute(kind)
      if (value && value !== "none") path.setAttribute(kind, tint.color)
    }
  }
}

// ─── Public API ───────────────────────────────────────────────────────────────

/** dp / px などの単位付きの寸法を数値にする。解析できなければ fallback を返す */
function parseDimension(value: string | null, fallback: number): number {
  const v = parseFloat((value ?? "").replace(/(dp|dip|px|sp)$/i, ""))
  return Number.isFinite(v) && v > 0 ? v : fallback
}

/**
 * XML 文字列が Android の Vector Drawable（または animated-vector）かどうかを判定する。
 */
export function isAndroidVectorDrawable(xml: string): boolean {
  return /<vector[\s>]/.test(xml) && /android:/.test(xml)
}

/**
 * Android Vector Drawable XML を SVG 文字列に変換する。変換できなければ null を返す。
 * SVG の width / height は dp 値、viewBox は viewport を表す。
 */
export function vectorDrawableToSvg(xmlString: string): string | null {
  try {
    const parser = new DOMParser()
    const doc = parser.parseFromString(xmlString, "text/xml")

    if (doc.querySelector("parsererror")) return null

    const vector = doc.querySelector("vector")
    if (!vector) return null

    const width = parseDimension(androidAttr(vector, "width"), 24)
    const height = parseDimension(androidAttr(vector, "height"), 24)
    const vpW = parseDimension(androidAttr(vector, "viewportWidth"), width)
    const vpH = parseDimension(androidAttr(vector, "viewportHeight"), height)
    const tint = resolveTint(vector)
    const alpha = numAttr(vector, "alpha", 1) * (tint?.opacity ?? 1)

    const svgDoc = document.implementation.createDocument(SVG_NS, "svg", null)
    const svg = svgDoc.documentElement
    // xmlns は SVG 名前空間の要素として生成しているので XMLSerializer が出力する。
    // 明示的に setAttribute すると実装によっては属性が重複し、再パースに失敗する。
    svg.setAttribute("width", fmt(width))
    svg.setAttribute("height", fmt(height))
    svg.setAttribute("viewBox", `0 0 ${fmt(vpW)} ${fmt(vpH)}`)
    // Android は viewport を width / height に縦横独立で引き伸ばす
    svg.setAttribute("preserveAspectRatio", "none")
    if (alpha < 1) svg.setAttribute("opacity", String(roundOpacity(alpha)))

    const defs = svgDoc.createElementNS(SVG_NS, "defs")
    svg.appendChild(defs)

    convertChildren(vector, svg, svgDoc, defs)
    if (tint) applyTint(svg, tint)

    return new XMLSerializer().serializeToString(svg)
  } catch {
    return null
  }
}
