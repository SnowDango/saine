// ─── GitHub Personal Access Token helpers ────────────────────────────────────

/** chrome.storage.local に PAT を保存するキー */
export const PAT_STORAGE_KEY = "github_pat"

/**
 * トークン自動取得を有効にしている期限（epoch ms）を保存するキー。
 * 設定画面から「トークンを作成」を押したときだけ設定され、取得または期限切れで無効になる。
 */
export const PAT_CAPTURE_KEY = "pat_capture_armed_until"

/** 自動取得を有効にしておく時間 */
export const PAT_CAPTURE_WINDOW_MS = 15 * 60 * 1000

/** Classic token（ghp_）・OAuth token（gho_） */
const CLASSIC_PAT_RE = /^gh[po]_[A-Za-z0-9]{36,}$/
/** Fine-grained token（github_pat_） */
const FINE_GRAINED_PAT_RE = /^github_pat_[A-Za-z0-9_]{50,}$/

/** ページのテキストからトークンを探すための正規表現 */
export const PAT_IN_TEXT_RE = /\b(?:ghp_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{50,})\b/

/**
 * トークンの形式が正しいかを判定する。Classic / Fine-grained の両方を受け付ける。
 */
export function isValidPat(token: string): boolean {
  return CLASSIC_PAT_RE.test(token) || FINE_GRAINED_PAT_RE.test(token)
}

/**
 * 表示用にトークンをマスクする。種類がわかる接頭辞と末尾 4 文字だけを見せる。
 */
export function maskPat(token: string): string {
  const prefix = token.startsWith("github_pat_") ? "github_pat_" : token.slice(0, 4)
  return `${prefix}••••••••${token.slice(-4)}`
}

/**
 * 自動取得が有効な期限が現在時刻より後かを判定する。
 */
export function isCaptureArmed(armedUntil: unknown, now = Date.now()): boolean {
  return typeof armedUntil === "number" && armedUntil > now
}

/**
 * content script から、トークンの自動取得が有効になっているかを background に問い合わせる。
 * content script は storage を直接読まない。
 */
export async function queryPatCaptureArmed(): Promise<boolean> {
  try {
    const state = await chrome.runtime.sendMessage({ type: "GET_PAT_CAPTURE_STATE" })
    return state?.armed === true
  } catch {
    return false
  }
}
