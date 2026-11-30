// ─── Background fetch policy ──────────────────────────────────────────────────
//
// content script から依頼された fetch を background で実行する際の制約。
// content script は信頼度の低いコンテキストなので、任意の URL・メソッド・ヘッダーを
// 中継しないよう、宛先と方法をここで限定する。

export const GITHUB_API_HOST = "api.github.com"
export const GITHUB_WEB_HOST = "github.com"

/** ツリー画面（/{org}/{repo}/tree/...）のパス。Accept: application/json を付けると一覧の JSON を返す */
const WEB_TREE_PATH_RE = /^\/[^/]+\/[^/]+\/tree(?:\/|$)/

/** content script から fetch を依頼できるホスト。raw ファイルは github.com から raw.githubusercontent.com へリダイレクトされる */
const ALLOWED_HOSTS = new Set(["github.com", GITHUB_API_HOST])

export type FetchMethod = "GET" | "HEAD"

export interface ValidatedFetchRequest {
  url: URL
  method: FetchMethod
}

/**
 * FETCH_REQUEST メッセージを検証する。許可されたホストへの https の GET / HEAD だけを通し、
 * それ以外は null を返す。ヘッダーは受け付けない（認証ヘッダーは background が付与する）。
 */
export function validateFetchRequest(message: unknown): ValidatedFetchRequest | null {
  if (!message || typeof message !== "object") return null
  const { url, method = "GET" } = message as { url?: unknown; method?: unknown }
  if (typeof url !== "string") return null
  if (method !== "GET" && method !== "HEAD") return null

  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return null
  }
  if (parsed.protocol !== "https:") return null
  if (parsed.username || parsed.password || parsed.port) return null
  if (!ALLOWED_HOSTS.has(parsed.hostname)) return null

  return { url: parsed, method }
}

/**
 * リクエストヘッダーを組み立てる。GitHub API にだけ Accept と（PAT があれば）Authorization を付ける。
 * PAT を api.github.com 以外へ送らないための唯一の窓口。
 * github.com のツリー画面には、一覧を JSON で受け取るための Accept だけを付ける。
 * content script が github.com へ直接 fetch するときも、pat に null を渡して同じ規則で組み立てる。
 */
export function buildRequestHeaders(url: URL, pat: string | null): Record<string, string> {
  if (url.hostname === GITHUB_WEB_HOST) {
    return WEB_TREE_PATH_RE.test(url.pathname) ? { Accept: "application/json" } : {}
  }
  if (url.hostname !== GITHUB_API_HOST) return {}
  const headers: Record<string, string> = { Accept: "application/vnd.github+json" }
  if (pat) headers["Authorization"] = `Bearer ${pat}`
  return headers
}

/**
 * Cookie の扱いを決める。github.com へはブラウザのログインセッションで認証するため Cookie を送り、
 * api.github.com へは送らない（認証は PAT だけで行う）。
 */
export function buildRequestCredentials(url: URL): RequestCredentials {
  return url.hostname === GITHUB_WEB_HOST ? "include" : "omit"
}
