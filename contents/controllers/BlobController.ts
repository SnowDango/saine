import { isAndroidVectorDrawable, vectorDrawableToSvg } from "~lib/vectorDrawable"

import { fetchRawGithub } from "../repositories/GitHubApi"
import { isDrawableXml } from "../services/DrawableService"
import { parseBlobUrlInfo } from "../utils/UrlUtils"
import { removeBlobPanels, renderBlobPanel } from "../views/PreviewPanelView"
import { isContextInvalidated, isExtensionValid } from "./extensionContext"

// ─── Constants ────────────────────────────────────────────────────────────────

/**
 * パネル挿入位置を決めるフォールバック用セレクター（優先順）。
 * 最終コミットボックスが見つからない場合にこの要素の直前に挿入する。
 */
const BLOB_ANCHOR_SELECTORS = [
  ".react-code-size-details-banner",     // 最終コミット直後・コード直前の安定したセレクター
  "[data-selector='repos-split-pane-content']",
  "react-app[app-name='code-view']",
  "[data-target='react-app.reactRoot']",
  "[data-target='blob.content']",
  ".react-code-file-content",
  ".blob-wrapper",
  ".js-blob-wrapper",
  "#file",
]

// ─── State ────────────────────────────────────────────────────────────────────

/**
 * 直近に処理したファイルの状態。SPA 遷移で別のファイルを開くと key が変わる。
 * - pending: 取得中
 * - failed : drawable ではない・取得失敗（同じファイルでは再試行しない）
 * - ready  : 描画済み。GitHub の再描画でパネルが消えたら svg から描き直す
 */
type BlobState =
  | { key: string; status: "pending" | "failed"; svg: null }
  | { key: string; status: "ready"; svg: string }

let state: BlobState | null = null

function hasBlobPanel(key: string): boolean {
  return Array.from(document.querySelectorAll("[data-vdp-blob-panel]")).some(
    (el) => el.getAttribute("data-vdp-blob-panel") === key
  )
}

/**
 * パネルの挿入位置を決めて描画する。挿入できる場所がまだなければ false を返す。
 */
function insertBlobPanel(svg: string, key: string): boolean {
  const commitEl = document.querySelector("[data-testid='latest-commit']")
  if (!commitEl) return false

  const sizeBanner = document.querySelector<HTMLElement>(".react-code-size-details-banner")
  if (sizeBanner) {
    renderBlobPanel(sizeBanner, svg, key, "beforebegin")
    return true
  }

  const commitBox = commitEl.closest<HTMLElement>(".border.rounded-2")
  if (commitBox) {
    renderBlobPanel(commitBox, svg, key, "afterend")
    return true
  }

  for (const sel of BLOB_ANCHOR_SELECTORS) {
    const anchor = document.querySelector<HTMLElement>(sel)
    if (anchor) {
      renderBlobPanel(anchor, svg, key, "beforebegin")
      return true
    }
  }
  return false
}

// ─── Public API ───────────────────────────────────────────────────────────────

/**
 * 現在の blob ページを処理してプレビューパネルを挿入する。
 * drawable XML でなければ（SPA 遷移で別のファイルに移った場合も）既存のパネルを取り除く。
 * Extension context が無効化された場合は true、それ以外は false を返す。
 */
export async function processBlobPage(): Promise<boolean> {
  if (!isExtensionValid()) return true

  try {
    const blobInfo = parseBlobUrlInfo(location.href)
    if (!blobInfo || !isDrawableXml(blobInfo.path)) {
      removeBlobPanels()
      return false
    }

    const key = `${blobInfo.org}/${blobInfo.repo}/${blobInfo.ref}/${blobInfo.path}`
    removeBlobPanels(key)

    if (state?.key === key) {
      if (state.status !== "ready" || hasBlobPanel(key)) return false
      insertBlobPanel(state.svg, key)
      return false
    }

    // 挿入位置の目安になる最終コミットボックスがまだ描画されていなければ、次の DOM 変化を待つ
    if (!document.querySelector("[data-testid='latest-commit']")) return false

    state = { key, status: "pending", svg: null }
    const raw = await fetchRawGithub(blobInfo.org, blobInfo.repo, blobInfo.ref, blobInfo.path)
    if (!isExtensionValid()) return true
    const svg = raw && isAndroidVectorDrawable(raw) ? vectorDrawableToSvg(raw) : null

    // 取得中に別のファイルへ移動していたら描画しない
    if (state?.key !== key) return false
    if (!svg) {
      state = { key, status: "failed", svg: null }
      return false
    }
    state = { key, status: "ready", svg }

    const current = parseBlobUrlInfo(location.href)
    if (!current || `${current.org}/${current.repo}/${current.ref}/${current.path}` !== key) return false
    insertBlobPanel(svg, key)
    return false
  } catch (err) {
    if (isContextInvalidated(err)) return true
    console.warn("[VDP] blob error:", err)
    return false
  }
}

/**
 * blob ページ以外に移動したときに呼ぶ。残っている blob プレビューを取り除く。
 */
export function leaveBlobPage(): void {
  removeBlobPanels()
}
