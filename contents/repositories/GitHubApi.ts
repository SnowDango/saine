// ─── Background fetch ─────────────────────────────────────────────────────────
//
// content script の fetch をすべて background service worker 経由で実行する。
// background の fetch はページの DevTools コンソールに表示されないため、
// 404 等のエラーがユーザーのコンソールを汚染しない。
// また PAT は background だけが扱い、content script には渡さない。

import { buildRequestHeaders } from "~lib/fetchPolicy"
import type { FetchMethod } from "~lib/fetchPolicy"

export interface BgFetchResult {
  ok: boolean
  status: number
  text?: string
  data?: unknown
}

const FAILED: BgFetchResult = { ok: false, status: 0, text: "", data: null }

/**
 * fetch リクエストを background service worker 経由で実行する。
 * 宛先は github.com / api.github.com の GET / HEAD に限られる（lib/fetchPolicy.ts）。
 * ヘッダーと Cookie の扱いは background が URL から決める。
 */
export function bgFetch(url: string, options?: { method?: FetchMethod }): Promise<BgFetchResult> {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage(
      { type: "FETCH_REQUEST", url, method: options?.method ?? "GET" },
      (result: BgFetchResult | undefined) => {
        // 応答がない場合の "Unchecked runtime.lastError" を抑止する
        void chrome.runtime.lastError
        resolve(result ?? FAILED)
      }
    )
  })
}

/**
 * GitHub REST API を呼ぶ。path は `/repos/...` の形式。
 * Accept ヘッダーと（保存されていれば）PAT による認証は background が付与する。
 */
export function fetchGitHubApi(path: string): Promise<BgFetchResult> {
  return bgFetch(`https://api.github.com${path}`)
}

// ─── Session (Cookie) fetch ───────────────────────────────────────────────────
//
// github.com へのリクエストはブラウザのログインセッション (Cookie) で認証する。
// PAT が無くても、ユーザーがブラウザで閲覧できるリポジトリ (private / SAML SSO 含む) を読める。
//
// 経路は 2 つ:
//   - background : service worker から Cookie 付きで fetch する（credentials は background が付与）。
//                  ホスト権限がある拡張のリクエストは same-site 扱いになり Cookie が付く。
//                  コンソールに 404 が出ないので、使えるならこちらを優先する。
//   - direct     : content script から直接 fetch する。github.com 上では同一オリジンになるため
//                  サードパーティ Cookie をブロックしている環境でも必ず Cookie が付く。
//                  PAT は使わないので、content script が PAT に触れることはない。
//
// まず background で送り、成功すればそのリポジトリは background に決める（追加のリクエストなし）。
// 失敗したときだけ、Cookie が届いていないせいなのかをリポジトリごとに 1 回 HEAD で確かめる。

const GITHUB_ORIGIN = "https://github.com"

type SessionRoute = "background" | "direct"

/** 経路が決まったリポジトリ */
const sessionRouteCache = new Map<string, SessionRoute>()
/** 経路を確かめている途中・確かめ終えたリポジトリ（同時に失敗したリクエストで確認を共有する） */
const sessionProbeCache = new Map<string, Promise<SessionRoute>>()

/**
 * content script から github.com へ直接 fetch し、background と同じ形の結果を返す。
 * github.com 上では同一オリジンのリクエストになるため、Cookie が必ず送られる。
 * ヘッダーは background と同じ規則（lib/fetchPolicy.ts）で組み立てる。
 */
async function directFetch(url: string, method: FetchMethod = "GET"): Promise<BgFetchResult> {
  try {
    const parsed = new URL(url)
    if (parsed.origin !== GITHUB_ORIGIN) return FAILED
    const resp = await fetch(parsed.href, {
      method,
      headers: buildRequestHeaders(parsed, null),
      credentials: "same-origin",
    })
    if (method === "HEAD") return { ok: resp.ok, status: resp.status }
    const text = resp.ok ? await resp.text() : ""
    let data: unknown = null
    if (resp.ok && text) {
      try {
        data = JSON.parse(text)
      } catch {
        /* text/xml 等 */
      }
    }
    return { ok: resp.ok, status: resp.status, text, data }
  } catch {
    return FAILED
  }
}

/**
 * background のリクエストが失敗したリポジトリについて、どちらの経路を使うか確かめて決める。
 * リポジトリのページを background で閲覧できれば background（失敗はファイルが無いだけ）、
 * できなければ content script から直接試し、閲覧できれば direct にする。
 * どちらも失敗した場合 (未ログインや権限なし) は background を使う。
 */
function probeSessionRoute(org: string, repo: string): Promise<SessionRoute> {
  const key = `${org}/${repo}`
  if (!sessionProbeCache.has(key)) {
    sessionProbeCache.set(key, (async (): Promise<SessionRoute> => {
      const probeUrl = `${GITHUB_ORIGIN}/${org}/${repo}`
      let route: SessionRoute = "background"
      const viaBackground = await bgFetch(probeUrl, { method: "HEAD" })
      // 直接 fetch で Cookie が付くのは github.com のページ上にいるときだけ
      const onGithub = typeof location !== "undefined" && location.origin === GITHUB_ORIGIN
      if (!viaBackground.ok && onGithub) {
        const viaDirect = await directFetch(probeUrl, "HEAD")
        if (viaDirect.ok) route = "direct"
      }
      sessionRouteCache.set(key, route)
      return route
    })())
  }
  return sessionProbeCache.get(key)!
}

/**
 * github.com のリソースをログインセッション (Cookie) 付きで取得する。
 * 経路はリポジトリごとに自動で選ぶ（決め方はこのセクション冒頭のコメントを参照）。
 */
export async function sessionFetch(
  org: string,
  repo: string,
  url: string,
  method: FetchMethod = "GET"
): Promise<BgFetchResult> {
  const key = `${org}/${repo}`
  const decided = sessionRouteCache.get(key)
  if (decided === "direct") return directFetch(url, method)

  const viaBackground = await bgFetch(url, { method })
  if (viaBackground.ok) {
    sessionRouteCache.set(key, "background")
    return viaBackground
  }
  if (decided === "background") return viaBackground

  // まだ経路が決まっていないリポジトリで失敗した: Cookie が届いていないだけかを確かめる
  const route = await probeSessionRoute(org, repo)
  return route === "direct" ? directFetch(url, method) : viaBackground
}

/**
 * セッション経路の判定結果をすべて破棄する。CLEAR_CACHE や PAT 変更時に呼ぶ。
 */
export function clearSessionRouteCache(): void {
  sessionRouteCache.clear()
  sessionProbeCache.clear()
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
 * GitHub の raw ファイル URL が存在するかを、ログインセッション付きの HEAD リクエストで確かめる。
 */
export async function headRawGithub(org: string, repo: string, url: string): Promise<boolean> {
  const result = await sessionFetch(org, repo, url, "HEAD")
  return result.ok
}

// ─── Web tree listing ─────────────────────────────────────────────────────────
//
// GitHub のファイルツリー画面 (/{org}/{repo}/tree/{ref}/{path}) は
// Accept: application/json を付けると画面描画用の JSON を返す（Accept は lib/fetchPolicy.ts が付与）。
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
  const result = await sessionFetch(org, repo, url)
  if (!result.ok || !result.data) return null
  return parseWebTreePayload(result.data)
}
