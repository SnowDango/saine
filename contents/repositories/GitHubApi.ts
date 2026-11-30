// ─── Background fetch ─────────────────────────────────────────────────────────
//
// content script の fetch をすべて background service worker 経由で実行する。
// background の fetch はページの DevTools コンソールに表示されないため、
// 404 等のエラーがユーザーのコンソールを汚染しない。

export interface BgFetchResult {
  ok: boolean
  status: number
  text?: string
  data?: unknown
}

export interface FetchOptions {
  method?: string
  headers?: Record<string, string>
}

export interface BgFetchOptions extends FetchOptions {
  credentials?: RequestCredentials
}

const FAILED_RESULT: BgFetchResult = { ok: false, status: 0, text: "", data: null }

/**
 * fetch リクエストを background service worker 経由で実行する。
 * content script から直接 fetch すると 404 等のエラーがページの DevTools コンソールに
 * 表示されてしまうため、background で実行することでコンソールへの出力を抑制する。
 */
export function bgFetch(url: string, options?: BgFetchOptions): Promise<BgFetchResult> {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage(
      {
        type: "FETCH_REQUEST",
        url,
        method: options?.method ?? "GET",
        headers: options?.headers ?? {},
        credentials: options?.credentials,
      },
      (result: BgFetchResult | undefined) => resolve(result ?? { ...FAILED_RESULT })
    )
  })
}

// ─── Session (Cookie) fetch ───────────────────────────────────────────────────
//
// github.com へのリクエストはブラウザのログインセッション (Cookie) で認証する。
// PAT が無くても、ユーザーがブラウザで閲覧できるリポジトリ (private / SAML SSO 含む) を読める。
//
// 経路は 2 つ:
//   - background : service worker から credentials: "include" で fetch する。
//                  ホスト権限がある拡張のリクエストは same-site 扱いになり Cookie が付く。
//                  コンソールに 404 が出ないので、使えるならこちらを優先する。
//   - direct     : content script から直接 fetch する。github.com 上では同一オリジンになるため
//                  サードパーティ Cookie をブロックしている環境でも必ず Cookie が付く。
//
// どちらで Cookie が届くかは環境次第なので、リポジトリごとに 1 回だけ HEAD で確かめて決める。

const GITHUB_ORIGIN = "https://github.com"

type SessionRoute = "background" | "direct"

const sessionRouteCache = new Map<string, Promise<SessionRoute>>()

/**
 * content script から直接 fetch し、background と同じ形の結果を返す。
 * github.com 上では同一オリジンのリクエストになるため、Cookie が必ず送られる。
 */
async function directFetch(url: string, options?: FetchOptions): Promise<BgFetchResult> {
  const method = options?.method ?? "GET"
  try {
    const resp = await fetch(url, {
      method,
      headers: options?.headers ?? {},
      credentials: "same-origin",
    })
    if (method === "HEAD") return { ok: resp.ok, status: resp.status }
    const text = resp.ok ? await resp.text() : ""
    let data: unknown = null
    if (resp.ok && text) {
      try { data = JSON.parse(text) } catch { /* text/xml 等 */ }
    }
    return { ok: resp.ok, status: resp.status, text, data }
  } catch {
    return { ...FAILED_RESULT }
  }
}

/**
 * リポジトリへのセッションリクエストをどちらの経路で送るか決める。
 * background で閲覧できればそれを使い、できなければ content script から直接試す。
 * どちらも失敗した場合 (未ログインや権限なし) は background を使う。
 */
function resolveSessionRoute(org: string, repo: string): Promise<SessionRoute> {
  const key = `${org}/${repo}`
  if (!sessionRouteCache.has(key)) {
    sessionRouteCache.set(key, (async (): Promise<SessionRoute> => {
      const probeUrl = `${GITHUB_ORIGIN}/${org}/${repo}`
      const viaBackground = await bgFetch(probeUrl, { method: "HEAD", credentials: "include" })
      if (viaBackground.ok) return "background"

      // 直接 fetch で Cookie が付くのは github.com のページ上にいるときだけ
      if (typeof location === "undefined" || location.origin !== GITHUB_ORIGIN) return "background"

      const viaDirect = await directFetch(probeUrl, { method: "HEAD" })
      return viaDirect.ok ? "direct" : "background"
    })())
  }
  return sessionRouteCache.get(key)!
}

/**
 * github.com のリソースをログインセッション (Cookie) 付きで取得する。
 * 経路は resolveSessionRoute がリポジトリごとに自動で選ぶ。
 */
export async function sessionFetch(
  org: string,
  repo: string,
  url: string,
  options?: FetchOptions
): Promise<BgFetchResult> {
  const route = await resolveSessionRoute(org, repo)
  return route === "direct"
    ? directFetch(url, options)
    : bgFetch(url, { ...options, credentials: "include" })
}

/**
 * セッション経路の判定結果をすべて破棄する。CLEAR_CACHE 時に呼ぶ。
 */
export function clearSessionRouteCache(): void {
  sessionRouteCache.clear()
}

// ─── PAT storage ──────────────────────────────────────────────────────────────

/**
 * chrome.storage.local から PAT を毎回読み込む（キャッシュなし）。
 * キャッシュによる古い null 返却を防ぐため意図的に都度読み込む。
 * PAT は任意設定で、セッションで取得できなかったときの REST API フォールバックにだけ使う。
 */
export async function getStoredPat(): Promise<string | null> {
  try {
    const result = await chrome.storage.local.get("github_pat")
    return (result.github_pat as string | undefined) ?? null
  } catch {
    return null
  }
}

// ─── Raw file fetch ───────────────────────────────────────────────────────────

/**
 * GitHub の raw ファイル URL からテキストを取得して返す。
 * ログインセッションで取得するため private リポジトリでも動作する。
 * 取得に失敗した場合は null を返す。
 */
export async function fetchRawGithub(
  org: string,
  repo: string,
  ref: string,
  path: string
): Promise<string | null> {
  const url = `${GITHUB_ORIGIN}/${org}/${repo}/raw/${ref}/${path}`
  const result = await sessionFetch(org, repo, url)
  return result.ok && result.text ? result.text : null
}

/**
 * GitHub の raw ファイル URL が存在するかを HEAD リクエストで確かめる。
 */
export async function headRawGithub(
  org: string,
  repo: string,
  url: string
): Promise<boolean> {
  const result = await sessionFetch(org, repo, url, { method: "HEAD" })
  return result.ok
}

// ─── Web tree listing ─────────────────────────────────────────────────────────
//
// GitHub のファイルツリー画面 (/{org}/{repo}/tree/{ref}/{path}) は
// Accept: application/json を付けると画面描画用の JSON を返す。
// 公開 API ではないが、ログインセッションで private リポジトリのディレクトリ一覧と
// ref の commit SHA を取得できる。形式が変わった場合は null を返して呼び出し側の
// フォールバックに任せる。

export interface WebTreeItem {
  name: string
  path: string
  type: "file" | "dir" | "other"
}

export interface WebTreeListing {
  items: WebTreeItem[]
  /** 一覧が全件そろっていることを確認できた場合のみ true */
  complete: boolean
  refName: string | null
  refType: string | null
  currentOid: string | null
}

const SHA_RE = /^[0-9a-f]{40}$/

/**
 * パスをセグメントごとに URL エンコードする。前後のスラッシュは取り除く。
 */
function encodePathSegments(path: string): string {
  return path.split("/").filter((s) => s.length > 0).map(encodeURIComponent).join("/")
}

/**
 * ツリー画面の URL を組み立てる。dirPath が空ならリポジトリのルートを指す。
 */
export function buildWebTreeUrl(org: string, repo: string, ref: string, dirPath: string): string {
  const encodedPath = encodePathSegments(dirPath)
  const base = `${GITHUB_ORIGIN}/${org}/${repo}/tree/${encodePathSegments(ref)}`
  return encodedPath ? `${base}/${encodedPath}` : base
}

/**
 * ツリー画面の JSON から、ディレクトリ一覧と ref 情報を取り出す。
 * 想定した形でなければ null を返す。
 */
export function parseWebTreePayload(data: unknown): WebTreeListing | null {
  if (!data || typeof data !== "object") return null
  const payload = (data as Record<string, unknown>).payload
  if (!payload || typeof payload !== "object") return null
  const route = (payload as Record<string, unknown>).codeViewTreeRoute
  if (!route || typeof route !== "object") return null
  const routeObj = route as Record<string, unknown>

  const tree = routeObj.tree
  if (!tree || typeof tree !== "object") return null
  const treeObj = tree as Record<string, unknown>
  if (!Array.isArray(treeObj.items)) return null

  const items: WebTreeItem[] = []
  for (const raw of treeObj.items) {
    if (!raw || typeof raw !== "object") continue
    const item = raw as Record<string, unknown>
    if (typeof item.name !== "string" || typeof item.path !== "string") continue
    const type =
      item.contentType === "directory" ? "dir" : item.contentType === "file" ? "file" : "other"
    items.push({ name: item.name, path: item.path, type })
  }

  // totalCount が取れない場合は打ち切りの有無が分からないので complete にしない
  const totalCount = treeObj.totalCount
  const complete = typeof totalCount === "number" && items.length >= totalCount

  const refInfo = (routeObj.refInfo ?? null) as Record<string, unknown> | null
  const refName = typeof refInfo?.name === "string" ? refInfo.name : null
  const refType = typeof refInfo?.refType === "string" ? refInfo.refType : null
  const oid = refInfo?.currentOid
  const currentOid = typeof oid === "string" && SHA_RE.test(oid) ? oid : null

  return { items, complete, refName, refType, currentOid }
}

/**
 * ログインセッションでツリー画面の JSON を取得し、ディレクトリ一覧を返す。
 * ディレクトリが存在しない・権限がない・形式が想定外の場合は null を返す。
 */
export async function fetchWebTree(
  org: string,
  repo: string,
  ref: string,
  dirPath: string
): Promise<WebTreeListing | null> {
  const url = buildWebTreeUrl(org, repo, ref, dirPath)
  const result = await sessionFetch(org, repo, url, { headers: { Accept: "application/json" } })
  if (!result.ok || !result.data) return null
  return parseWebTreePayload(result.data)
}
