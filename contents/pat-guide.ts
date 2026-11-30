import type { PlasmoCSConfig } from "plasmo"

import { t } from "~lib/i18n"
import { queryPatCaptureArmed } from "~lib/pat"

export const config: PlasmoCSConfig = {
  matches: ["https://github.com/settings/tokens/new"],
  run_at: "document_idle",
}

// このガイドと入力補助は、ユーザーが Saine の設定画面から「Classic token を作成」を
// 押した直後（自動取得が有効な間）だけ表示する。他の用途でトークンを作るときに
// Note やスコープを勝手に書き換えないようにするため。

const GUIDE_ID = "saine-pat-guide"
const TOKEN_NAME = "Saine Extension"
const NOTE_SELECTOR = 'input#oauth_access_description, input[name="oauth_access[description]"]'
const REPO_SCOPE_SELECTOR = 'input[type="checkbox"][value="repo"], input[type="checkbox"]#repo'

// ─── DOM helper ───────────────────────────────────────────────────────────────

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  css: string,
  ...children: (Node | string)[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  node.style.cssText = css
  node.append(...children)
  return node
}

// ─── Guide panel ──────────────────────────────────────────────────────────────

function buildGuide(): HTMLElement {
  const panel = el(
    "div",
    [
      "position:fixed;bottom:24px;right:24px;z-index:9999;",
      "width:340px;background:#ffffff;",
      "border:2px solid #6e40c9;border-radius:10px;",
      "box-shadow:0 4px 16px rgba(110,64,201,0.18);",
      "font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;",
      "font-size:13px;color:#24292f;overflow:hidden;",
    ].join("")
  )
  panel.id = GUIDE_ID

  // ── Header ──
  const collapseBtn = el(
    "button",
    "background:none;border:none;color:#fff;cursor:pointer;font-size:14px;padding:0 2px;line-height:1;",
    "▾"
  )
  collapseBtn.title = t("collapse")
  collapseBtn.setAttribute("aria-label", t("collapse"))

  const closeBtn = el(
    "button",
    "background:none;border:none;color:#fff;cursor:pointer;font-size:12px;padding:0 2px;line-height:1;",
    "✕"
  )
  closeBtn.title = t("close")
  closeBtn.setAttribute("aria-label", t("close"))
  closeBtn.addEventListener("click", (e) => {
    e.stopPropagation()
    panel.remove()
  })

  const header = el(
    "div",
    [
      "display:flex;align-items:center;justify-content:space-between;",
      "padding:10px 14px;background:#6e40c9;color:#fff;",
      "cursor:pointer;user-select:none;",
    ].join(""),
    el("span", "font-weight:700;font-size:13px;", t("patGuideTitle")),
    el("div", "display:flex;align-items:center;gap:6px;", collapseBtn, closeBtn)
  )

  // ── Body ──
  const muted = "color:#656d76;"
  const code = el(
    "code",
    "display:inline-block;margin-top:3px;background:#f6f8fa;border:1px solid #d0d7de;border-radius:4px;padding:1px 6px;font-size:11px;",
    TOKEN_NAME
  )
  const steps = el(
    "ol",
    "margin:0;padding-left:18px;display:flex;flex-direction:column;gap:10px;",
    el("li", "", el("span", muted, t("patGuideNote")), el("br", ""), code),
    el("li", "", el("span", muted, t("patGuideExpiration"))),
    el(
      "li",
      "",
      el(
        "div",
        "padding:10px;background:#f6f1ff;border:1px solid #d2b4f5;border-radius:6px;font-size:12px;line-height:1.6;",
        t("patGuideScopes")
      )
    )
  )

  const body = el(
    "div",
    "padding:14px;",
    el("p", `margin:0 0 12px;${muted}font-size:12px;line-height:1.5;`, t("patGuideIntro")),
    steps,
    el(
      "div",
      "margin-top:12px;padding:8px 10px;background:#fff8c5;border:1px solid #d4a017;border-radius:6px;font-size:12px;color:#633c01;",
      t("patGuideScopeWarning")
    ),
    el(
      "div",
      "margin-top:8px;padding:8px 10px;background:#fff8c5;border:1px solid #d4a017;border-radius:6px;font-size:12px;color:#633c01;",
      t("patGuideSso")
    ),
    el(
      "div",
      "margin-top:8px;padding:8px 10px;background:#dafbe1;border-radius:6px;font-size:12px;color:#1a7f37;",
      t("patGuideAutoSave")
    )
  )

  // ── Collapse toggle ──
  let collapsed = false
  const toggle = () => {
    collapsed = !collapsed
    body.style.display = collapsed ? "none" : "block"
    collapseBtn.textContent = collapsed ? "▸" : "▾"
  }
  header.addEventListener("click", toggle)
  collapseBtn.addEventListener("click", (e) => {
    e.stopPropagation()
    toggle()
  })

  panel.append(header, body)
  return panel
}

// ─── Form assistance ──────────────────────────────────────────────────────────

function fillTokenName(): void {
  const input = document.querySelector<HTMLInputElement>(NOTE_SELECTOR)
  if (input && !input.value) {
    input.value = TOKEN_NAME
    input.dispatchEvent(new Event("input", { bubbles: true }))
    input.dispatchEvent(new Event("change", { bubbles: true }))
  }
}

function checkRepoScope(): void {
  const checkbox = document.querySelector<HTMLInputElement>(REPO_SCOPE_SELECTOR)
  if (checkbox && !checkbox.checked) checkbox.click()
}

function isFormReady(): boolean {
  const input = document.querySelector<HTMLInputElement>(NOTE_SELECTOR)
  const checkbox = document.querySelector<HTMLInputElement>(REPO_SCOPE_SELECTOR)
  return !!input?.value && !!checkbox?.checked
}

// ─── Inject ───────────────────────────────────────────────────────────────────

async function start(): Promise<void> {
  const armed = await queryPatCaptureArmed()
  if (!armed || document.getElementById(GUIDE_ID)) return

  document.body.appendChild(buildGuide())
  fillTokenName()
  checkRepoScope()
  if (isFormReady()) return

  // ページが DOM を動的に構築する場合に備えて監視し、両方完了したら終了する
  const setupObserver = new MutationObserver(() => {
    fillTokenName()
    checkRepoScope()
    if (isFormReady()) setupObserver.disconnect()
  })
  setupObserver.observe(document.body, { childList: true, subtree: true })
  setTimeout(() => setupObserver.disconnect(), 10000)
}

start()
