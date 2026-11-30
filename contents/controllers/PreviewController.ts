import { isBlobPage, isPrPage } from "../utils/UrlUtils"
import { leaveBlobPage, processBlobPage } from "./BlobController"
import { isContextInvalidated, isExtensionValid } from "./extensionContext"
import { clearPanels, handleMutations, scanPage } from "./PrController"

// ─── Lifecycle management ─────────────────────────────────────────────────────

let observer: MutationObserver | null = null

/**
 * observer を切断してナビゲーションイベントリスナーを解除し、コントローラーを停止する。
 * Extension context が無効化された際や、ページからアンロードされる際に呼ぶ。
 */
function teardown(): void {
  observer?.disconnect()
  observer = null
  document.removeEventListener("turbo:load", onNavigation)
  document.removeEventListener("pjax:end", onNavigation)
}

/**
 * blob ページのプレビューを処理する。
 * processBlobPage が extension context の無効化を検知した場合は teardown を呼ぶ。
 */
async function handleBlobPage(): Promise<void> {
  const invalidated = await processBlobPage()
  if (invalidated) teardown()
}

/**
 * 現在の URL に応じて PR ページのスキャンまたは blob ページのプレビュー処理を実行する。
 * どちらでもないページでは、SPA 遷移前の blob プレビューが残らないように取り除く。
 */
function processCurrentPage(): void {
  if (isPrPage(location.href)) {
    leaveBlobPage()
    scanPage()
  } else if (isBlobPage(location.href)) {
    handleBlobPage().catch((err) => console.warn("[VDP] blob error:", err))
  } else {
    leaveBlobPage()
  }
}

/**
 * turbo:load / pjax:end などのナビゲーションイベント発生時に呼ばれるハンドラー。
 */
function onNavigation(): void {
  if (!isExtensionValid()) { teardown(); return }
  try {
    processCurrentPage()
  } catch (err) {
    if (isContextInvalidated(err)) teardown()
  }
}

/**
 * パネルとキャッシュをリセットし、PR ページなら再スキャンする。
 */
function resetAndRescan(rescan: boolean): void {
  clearPanels()
  if (rescan && isPrPage(location.href)) scanPage()
}

/**
 * コントローラーを起動する。content script エントリポイントから 1 回だけ呼ぶ。
 */
export function boot(): void {
  if (!isExtensionValid()) return

  processCurrentPage()

  document.addEventListener("turbo:load", onNavigation)
  document.addEventListener("pjax:end", onNavigation)

  observer = new MutationObserver((mutations) => {
    if (!isExtensionValid()) { teardown(); return }
    try {
      if (isPrPage(location.href)) {
        handleMutations(mutations)
      } else if (isBlobPage(location.href)) {
        handleBlobPage().catch((err) => console.warn("[VDP] observer error:", err))
      } else {
        leaveBlobPage()
      }
    } catch (err) {
      if (isContextInvalidated(err)) { teardown(); return }
      console.warn("[VDP] observer error:", err)
    }
  })

  observer.observe(document.body, { childList: true, subtree: true })

  // ── Message handler ──
  // 応答は同期的に返すので true（非同期応答の予約）は返さない
  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    switch (message?.type) {
      case "CLEAR_CACHE":
        resetAndRescan(message.rescan !== false)
        break
      case "PAT_CHANGED":
        // PAT が変更されたらパネルをリセットして最新の認証で再解決する
        resetAndRescan(true)
        break
      default:
        return false
    }
    try { sendResponse({ ok: true }) } catch { /* bfcache でポートが閉じている場合は無視 */ }
    return false
  })
}
