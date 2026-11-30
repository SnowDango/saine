import type { PlasmoCSConfig } from "plasmo"

import { t } from "~lib/i18n"
import { PAT_CAPTURE_WINDOW_MS, PAT_IN_TEXT_RE, PAT_MESSAGE, queryPatCaptureArmed } from "~lib/pat"

export const config: PlasmoCSConfig = {
  matches: ["https://github.com/settings/tokens*", "https://github.com/settings/personal-access-tokens*"],
  run_at: "document_idle",
}

// このスクリプトは、ユーザーが Saine の設定画面で「トークンを作成」を押して開いたタブで、
// 期限内だけ動作する（判定と保存は background の lib/patCapture.ts）。
// それ以外のときに他の用途で作ったトークンを勝手に保存しないようにするため。

let captured = false
let observer: MutationObserver | null = null

// ─── Token detection ──────────────────────────────────────────────────────────

function findToken(): string | null {
  // 1. input[value] を優先確認 (GitHub は input に入れることが多い)
  for (const input of document.querySelectorAll<HTMLInputElement>("input")) {
    const m = PAT_IN_TEXT_RE.exec(input.value)
    if (m) return m[0]
  }
  // 2. テキストコンテンツをスキャン
  const m = PAT_IN_TEXT_RE.exec(document.body.innerText)
  return m ? m[0] : null
}

// ─── Banners ──────────────────────────────────────────────────────────────────

function makeBanner(id: string, background: string): HTMLElement {
  const banner = document.createElement("div")
  banner.id = id
  banner.style.cssText = [
    "position:fixed;top:0;left:0;right:0;z-index:99999;",
    "padding:14px 24px;",
    `background:${background};color:#fff;`,
    "font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;",
    "font-size:14px;font-weight:600;",
    "display:flex;align-items:center;justify-content:center;gap:12px;flex-wrap:wrap;",
    "box-shadow:0 2px 8px rgba(0,0,0,0.2);",
  ].join("")
  return banner
}

function makeCloseButton(banner: HTMLElement): HTMLButtonElement {
  const closeBtn = document.createElement("button")
  closeBtn.textContent = "✕"
  closeBtn.title = t("close")
  closeBtn.setAttribute("aria-label", t("close"))
  closeBtn.style.cssText = [
    "background:rgba(255,255,255,0.2);border:none;color:#fff;",
    "padding:2px 8px;border-radius:4px;cursor:pointer;font-size:13px;",
  ].join("")
  closeBtn.addEventListener("click", () => banner.remove())
  return closeBtn
}

function showSavedBanner(): void {
  if (document.getElementById("saine-pat-banner")) return
  const banner = makeBanner("saine-pat-banner", "#1a7f37")
  const msg = document.createElement("span")
  msg.textContent = t("patCaptured")
  banner.append(msg, makeCloseButton(banner))
  document.body.insertBefore(banner, document.body.firstChild)
}

function showManualEntryBanner(): void {
  if (document.getElementById("saine-manual-banner")) return
  const banner = makeBanner("saine-manual-banner", "#9a6700")

  const msg = document.createElement("span")
  msg.textContent = t("patCaptureFailed")

  const openBtn = document.createElement("button")
  openBtn.textContent = t("openSettings")
  openBtn.style.cssText = [
    "background:#fff;color:#9a6700;border:none;",
    "padding:4px 12px;border-radius:4px;cursor:pointer;font-size:13px;font-weight:700;",
  ].join("")
  openBtn.addEventListener("click", () => chrome.runtime.sendMessage({ type: "OPEN_OPTIONS" }))

  banner.append(msg, openBtn, makeCloseButton(banner))
  document.body.insertBefore(banner, document.body.firstChild)
}

// ─── Capture ──────────────────────────────────────────────────────────────────

function stop(): void {
  observer?.disconnect()
  observer = null
}

async function captureToken(token: string): Promise<void> {
  if (captured) return
  captured = true
  stop()
  try {
    const result = await chrome.runtime.sendMessage({ type: PAT_MESSAGE.SAVE_CAPTURED, token })
    if (result?.ok) showSavedBanner()
    else showManualEntryBanner()
  } catch {
    showManualEntryBanner()
  }
}

let scanScheduled = false

/** DOM 変化ごとに innerText を読むと重いので、1 フレームにまとめて走査する */
function scheduleScan(): void {
  if (captured || scanScheduled) return
  scanScheduled = true
  requestAnimationFrame(() => {
    scanScheduled = false
    if (captured) return
    const token = findToken()
    if (token) captureToken(token)
  })
}

async function start(): Promise<void> {
  const armed = await queryPatCaptureArmed()
  if (!armed) return

  scheduleScan()
  observer = new MutationObserver(() => scheduleScan())
  observer.observe(document.body, { childList: true, subtree: true, characterData: true })
  // 自動取得の期限を過ぎたら監視をやめる
  setTimeout(stop, PAT_CAPTURE_WINDOW_MS)

  // トークン生成後のページで一定時間内に自動取得できなかった場合は手動入力を促す
  const isResultPage = /\/settings\/(?:tokens|personal-access-tokens)\/\d+/.test(location.pathname)
  if (isResultPage) {
    setTimeout(() => {
      if (!captured) showManualEntryBanner()
    }, 3000)
  }
}

start()
