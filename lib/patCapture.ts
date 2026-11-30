// ─── PAT capture (background) ─────────────────────────────────────────────────
//
// GitHub のトークンページに表示されたトークンを自動保存してよいのは、
// 設定画面の作成ボタンから開いたタブだけ。
// 同じ時間帯に別のタブで他の用途（CI 用など）のトークンを作っても保存しないように、
// background が「開いたタブの ID」と期限を chrome.storage.session に記録し、
// content script からの問い合わせと保存依頼をそのタブ・期限内・1 回限りに制限する。

import {
  isCaptureArmed,
  isTokenSettingsUrl,
  isValidPat,
  PAT_CAPTURE_KEY,
  PAT_CAPTURE_WINDOW_MS,
  PAT_CREATE_URLS,
  PAT_MESSAGE,
  PAT_STORAGE_KEY,
} from "./pat"

export interface PatCaptureTarget {
  tabId: number
  expiresAt: number
}

type StorageArea = Pick<chrome.storage.StorageArea, "get" | "set" | "remove">

// ─── State ────────────────────────────────────────────────────────────────────

/** 指定タブを自動取得の対象にする（既存の対象は置き換える） */
export async function armPatCapture(
  session: StorageArea,
  tabId: number,
  now: number = Date.now()
): Promise<void> {
  const target: PatCaptureTarget = { tabId, expiresAt: now + PAT_CAPTURE_WINDOW_MS }
  await session.set({ [PAT_CAPTURE_KEY]: target })
}

/** 指定タブが期限内の自動取得の対象かを判定する */
export async function isPatCaptureArmedForTab(
  session: StorageArea,
  tabId: number,
  now: number = Date.now()
): Promise<boolean> {
  const result = await session.get(PAT_CAPTURE_KEY)
  const target = result[PAT_CAPTURE_KEY] as Partial<PatCaptureTarget> | undefined
  return target?.tabId === tabId && isCaptureArmed(target.expiresAt, now)
}

/**
 * 自動取得の対象タブで見つかったトークンを保存する。
 * 保存できるのは 1 回だけで、保存後は自動取得を終了する。
 */
export async function saveCapturedPat(
  session: StorageArea,
  local: StorageArea,
  tabId: number,
  token: unknown,
  now: number = Date.now()
): Promise<boolean> {
  if (typeof token !== "string" || !isValidPat(token)) return false
  if (!(await isPatCaptureArmedForTab(session, tabId, now))) return false
  await session.remove(PAT_CAPTURE_KEY)
  await local.set({ [PAT_STORAGE_KEY]: token })
  return true
}

// ─── Message handling ─────────────────────────────────────────────────────────

export interface PatCaptureDeps {
  /** 自動取得の対象タブの保存先（chrome.storage.session） */
  session: StorageArea
  /** PAT の保存先（chrome.storage.local） */
  local: StorageArea
  createTab: (url: string) => Promise<{ id?: number }>
  /** chrome.runtime.id */
  extensionId: string
  /** chrome.runtime.getURL("") — 拡張機能ページの URL の接頭辞 */
  extensionOrigin: string
  now?: () => number
}

interface PatCaptureMessage {
  type?: unknown
  url?: unknown
  token?: unknown
}

/**
 * トークン自動取得のメッセージを処理して応答を返す。
 * 対象外のメッセージなら undefined を返す（他のハンドラに任せる）。
 */
export function handlePatCaptureMessage(
  message: unknown,
  sender: chrome.runtime.MessageSender,
  deps: PatCaptureDeps
): Promise<unknown> | undefined {
  const msg = (message ?? {}) as PatCaptureMessage
  const now = deps.now ?? Date.now

  switch (msg.type) {
    case PAT_MESSAGE.START_CAPTURE:
      return startCapture(msg.url, sender, deps, now())

    case PAT_MESSAGE.GET_CAPTURE_STATE: {
      const tabId = tokenPageTabId(sender, deps)
      if (tabId === null) return Promise.resolve({ armed: false })
      return isPatCaptureArmedForTab(deps.session, tabId, now())
        .then((armed) => ({ armed }))
        .catch(() => ({ armed: false }))
    }

    case PAT_MESSAGE.SAVE_CAPTURED: {
      const tabId = tokenPageTabId(sender, deps)
      if (tabId === null) return Promise.resolve({ ok: false })
      return saveCapturedPat(deps.session, deps.local, tabId, msg.token, now())
        .then((ok) => ({ ok }))
        .catch(() => ({ ok: false }))
    }

    default:
      return undefined
  }
}

async function startCapture(
  url: unknown,
  sender: chrome.runtime.MessageSender,
  deps: PatCaptureDeps,
  now: number
): Promise<{ ok: boolean }> {
  // 設定画面など拡張機能のページからだけ受け付ける（content script からは開始させない）
  const fromExtensionPage =
    sender.id === deps.extensionId && !!sender.url?.startsWith(deps.extensionOrigin)
  if (!fromExtensionPage || typeof url !== "string" || !PAT_CREATE_URLS.includes(url)) {
    return { ok: false }
  }

  try {
    const tab = await deps.createTab(url)
    if (tab.id !== undefined) await armPatCapture(deps.session, tab.id, now)
    return { ok: true }
  } catch {
    return { ok: false }
  }
}

/** GitHub のトークン設定ページで動く自拡張の content script なら、そのタブ ID を返す */
function tokenPageTabId(sender: chrome.runtime.MessageSender, deps: PatCaptureDeps): number | null {
  if (sender.id !== deps.extensionId || !isTokenSettingsUrl(sender.url)) return null
  return sender.tab?.id ?? null
}
