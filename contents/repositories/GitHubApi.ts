// ─── Background fetch ─────────────────────────────────────────────────────────
//
// content script の fetch をすべて background service worker 経由で実行する。
// background の fetch はページの DevTools コンソールに表示されないため、
// 404 等のエラーがユーザーのコンソールを汚染しない。
// また PAT は background だけが扱い、content script には渡さない。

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

// ─── Raw file fetch ───────────────────────────────────────────────────────────

/**
 * GitHub の raw ファイル URL からテキストを取得して返す。
 * 取得に失敗した場合は null を返す。
 */
export async function fetchRawGithub(
  org: string,
  repo: string,
  ref: string,
  path: string
): Promise<string | null> {
  const url = `https://github.com/${org}/${repo}/raw/${ref}/${path}`
  const result = await bgFetch(url)
  return result.ok && result.text ? result.text : null
}
