// ─── PAT capture flow (background) ────────────────────────────────────────────
//
// GitHub のトークンページに表示されたトークンを自動保存してよいのは、
// Saine の設定画面の「GitHub でトークンを作成する」から開いたタブだけ。
// 他の用途 (CI 用など) で作成したトークンを誤って保存しないように、
// background が「Saine が開いたタブ ID」と有効期限を記録し、
// content script からの保存依頼をそのタブ・期限内・1 回限りに制限する。

import type { PatCaptureResponse, PatFlowStatusResponse } from "./pat"
import {
  isTokenSettingsUrl,
  isValidPatFormat,
  PAT_CREATE_URL,
  PAT_MESSAGE,
  PAT_STORAGE_KEY,
} from "./pat"

/** フロー情報の保存キー (chrome.storage.session) */
export const PAT_FLOW_KEY = "pat_capture_flow"

/** フローの有効期限 */
export const PAT_FLOW_TTL_MS = 30 * 60 * 1000

export interface PatFlow {
  tabId: number
  expiresAt: number
}

type StorageArea = Pick<chrome.storage.StorageArea, "get" | "set" | "remove">

// ─── Flow state ───────────────────────────────────────────────────────────────

/** 指定タブを自動取得の対象として記録する (既存のフローは置き換える) */
export async function startPatFlow(
  session: StorageArea,
  tabId: number,
  now: number = Date.now()
): Promise<void> {
  const flow: PatFlow = { tabId, expiresAt: now + PAT_FLOW_TTL_MS }
  await session.set({ [PAT_FLOW_KEY]: flow })
}

async function readPatFlow(session: StorageArea): Promise<PatFlow | null> {
  const result = await session.get(PAT_FLOW_KEY)
  const flow = result[PAT_FLOW_KEY] as Partial<PatFlow> | undefined
  if (typeof flow?.tabId !== "number" || typeof flow.expiresAt !== "number") return null
  return { tabId: flow.tabId, expiresAt: flow.expiresAt }
}

/** 指定タブが期限内のフロー対象かを判定する */
export async function isPatFlowActive(
  session: StorageArea,
  tabId: number,
  now: number = Date.now()
): Promise<boolean> {
  const flow = await readPatFlow(session)
  return flow !== null && flow.tabId === tabId && now < flow.expiresAt
}

/**
 * フロー対象のタブから届いたトークンを保存する。
 * 保存できるのは 1 回だけで、保存後はフローを終了する。
 */
export async function savePatFromFlow(
  session: StorageArea,
  local: StorageArea,
  tabId: number,
  token: string,
  now: number = Date.now()
): Promise<PatCaptureResponse> {
  if (!isValidPatFormat(token)) return { saved: false, reason: "invalid-format" }
  if (!(await isPatFlowActive(session, tabId, now))) return { saved: false, reason: "no-flow" }

  await session.remove(PAT_FLOW_KEY)
  await local.set({ [PAT_STORAGE_KEY]: token })
  return { saved: true }
}

// ─── Message handling ─────────────────────────────────────────────────────────

export interface PatFlowDeps {
  /** フロー情報の保存先 (chrome.storage.session) */
  session: StorageArea
  /** PAT の保存先 (chrome.storage.local) */
  local: StorageArea
  createTab: (url: string) => Promise<{ id?: number }>
  /** chrome.runtime.id */
  extensionId: string
  /** chrome.runtime.getURL("") — 拡張機能ページの URL プレフィックス */
  extensionOrigin: string
  now?: () => number
}

interface PatMessage {
  type?: unknown
  token?: unknown
}

/**
 * PAT フロー関連のメッセージを処理する。
 * 対象外のメッセージなら undefined を返す (他のハンドラに任せる)。
 */
export function handlePatFlowMessage(
  message: unknown,
  sender: chrome.runtime.MessageSender,
  deps: PatFlowDeps
): Promise<unknown> | undefined {
  const msg = (message ?? {}) as PatMessage
  const now = deps.now ?? Date.now

  switch (msg.type) {
    case PAT_MESSAGE.START_FLOW:
      return startFlowFromExtensionPage(sender, deps, now())

    case PAT_MESSAGE.FLOW_STATUS: {
      const tabId = tokenPageTabId(sender, deps)
      if (tabId === null) return Promise.resolve<PatFlowStatusResponse>({ active: false })
      return isPatFlowActive(deps.session, tabId, now()).then(
        (active): PatFlowStatusResponse => ({ active })
      )
    }

    case PAT_MESSAGE.CAPTURED: {
      const tabId = tokenPageTabId(sender, deps)
      if (tabId === null || typeof msg.token !== "string") {
        return Promise.resolve<PatCaptureResponse>({ saved: false, reason: "no-flow" })
      }
      return savePatFromFlow(deps.session, deps.local, tabId, msg.token, now())
    }

    default:
      return undefined
  }
}

async function startFlowFromExtensionPage(
  sender: chrome.runtime.MessageSender,
  deps: PatFlowDeps,
  now: number
): Promise<{ ok: boolean }> {
  // content script からは開始させない (options ページなど拡張機能ページのみ)
  const fromExtensionPage =
    sender.id === deps.extensionId && !!sender.url?.startsWith(deps.extensionOrigin)
  if (!fromExtensionPage) return { ok: false }

  try {
    const tab = await deps.createTab(PAT_CREATE_URL)
    if (tab.id !== undefined) await startPatFlow(deps.session, tab.id, now)
    return { ok: true }
  } catch {
    return { ok: false }
  }
}

/** GitHub のトークン設定ページで動く自拡張の content script ならタブ ID を返す */
function tokenPageTabId(sender: chrome.runtime.MessageSender, deps: PatFlowDeps): number | null {
  if (sender.id !== deps.extensionId) return null
  if (!isTokenSettingsUrl(sender.url)) return null
  return sender.tab?.id ?? null
}
