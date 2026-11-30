// ─── GitHub Personal Access Token ─────────────────────────────────────────────
//
// options ページ・background・content script で共有する PAT 関連の定義。

/** chrome.storage.local に PAT を保存するキー */
export const PAT_STORAGE_KEY = "github_pat"

/** 「GitHub でトークンを作成する」ボタンで開く Classic token の作成ページ */
export const PAT_CREATE_URL = "https://github.com/settings/tokens/new"

/** PAT の自動取得フローで使うメッセージ種別 */
export const PAT_MESSAGE = {
  /** options → background: トークン作成タブを開き、そのタブを自動取得の対象にする */
  START_FLOW: "START_PAT_FLOW",
  /** content script → background: このタブが Saine の作成フロー中かを問い合わせる */
  FLOW_STATUS: "PAT_FLOW_STATUS",
  /** content script → background: 見つけたトークンの保存を依頼する */
  CAPTURED: "PAT_CAPTURED",
} as const

export interface PatFlowStatusResponse {
  active: boolean
}

export type PatCaptureResponse =
  | { saved: true }
  | { saved: false; reason: "invalid-format" | "no-flow" }

// ─── Token format ─────────────────────────────────────────────────────────────
//
// - Classic (ghp_) / OAuth (gho_) / GitHub App (ghs_): プレフィックス + 英数字
// - Fine-grained (github_pat_): プレフィックス + 英数字とアンダースコア

const PAT_PATTERN = String.raw`(?:gh[ops]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{22,})`
const PAT_EXACT_RE = new RegExp(`^${PAT_PATTERN}$`)
const PAT_SEARCH_RE = new RegExp(String.raw`\b${PAT_PATTERN}\b`)

/** 文字列全体が PAT の形式になっているかを判定する */
export function isValidPatFormat(token: string): boolean {
  return PAT_EXACT_RE.test(token)
}

/** テキスト中に含まれる最初の PAT を返す。見つからなければ null */
export function findPatInText(text: string): string | null {
  const m = PAT_SEARCH_RE.exec(text)
  return m ? m[0] : null
}

// ─── Token settings pages ─────────────────────────────────────────────────────

const TOKEN_SETTINGS_PATH_RE = /^\/settings\/(?:tokens|personal-access-tokens)(?:\/|$)/

/** GitHub のトークン設定ページ (Classic / Fine-grained) の URL かを判定する */
export function isTokenSettingsUrl(url: string | undefined): boolean {
  if (!url) return false
  try {
    const u = new URL(url)
    return u.origin === "https://github.com" && TOKEN_SETTINGS_PATH_RE.test(u.pathname)
  } catch {
    return false
  }
}

/** トークン生成直後に表示されるページ (/settings/tokens/{id} など) かを判定する */
export function isTokenResultPath(pathname: string): boolean {
  return /^\/settings\/(?:tokens|personal-access-tokens)\/\d+/.test(pathname)
}
