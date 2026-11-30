import { buildRequestHeaders, validateFetchRequest } from "~lib/fetchPolicy"
import { isCaptureArmed, isValidPat, PAT_CAPTURE_KEY, PAT_STORAGE_KEY } from "~lib/pat"

const GITHUB_REPO = "SnowDango/saine"
const CHECK_INTERVAL_HOURS = 6
const UPDATE_ALARM = "check-update"

interface UpdateInfo {
  hasUpdate: boolean
  latestVersion: string | null
  currentVersion: string
  releaseUrl: string | null
}

// ─── Storage access ───────────────────────────────────────────────────────────

// PAT を保存している storage.local を content script から読めないようにする。
// content script は storage を使わず、必要な情報はすべてメッセージで受け取る。
// 対応していない Chrome では例外になるので無視する（その場合も content script は PAT を読まない）。
try {
  chrome.storage.local.setAccessLevel?.({ accessLevel: "TRUSTED_CONTEXTS" })?.catch?.(() => {})
} catch {
  /* unsupported */
}

async function getStoredPat(): Promise<string | null> {
  try {
    const result = await chrome.storage.local.get(PAT_STORAGE_KEY)
    const pat = result[PAT_STORAGE_KEY]
    return typeof pat === "string" && pat ? pat : null
  } catch {
    return null
  }
}

// ─── Update check ─────────────────────────────────────────────────────────────

function compareVersions(current: string, latest: string): boolean {
  const c = current.split(".").map(Number)
  const l = latest.split(".").map(Number)
  for (let i = 0; i < Math.max(c.length, l.length); i++) {
    const cv = c[i] ?? 0
    const lv = l[i] ?? 0
    if (lv > cv) return true
    if (lv < cv) return false
  }
  return false
}

async function checkForUpdate(): Promise<UpdateInfo> {
  const currentVersion = chrome.runtime.getManifest().version

  try {
    const resp = await fetch(`https://api.github.com/repos/${GITHUB_REPO}/releases/latest`, {
      headers: { Accept: "application/vnd.github+json" },
    })
    if (!resp.ok) {
      return { hasUpdate: false, latestVersion: null, currentVersion, releaseUrl: null }
    }

    const data = await resp.json()
    const tagName: string = data.tag_name ?? ""
    const latestVersion = tagName.replace(/^v/, "").replace(/-\d+$/, "")
    const releaseUrl: string = data.html_url ?? `https://github.com/${GITHUB_REPO}/releases/latest`

    const hasUpdate = compareVersions(currentVersion, latestVersion)

    await chrome.storage.local.set({
      updateInfo: { hasUpdate, latestVersion, currentVersion, releaseUrl },
      lastUpdateCheck: Date.now(),
    })

    return { hasUpdate, latestVersion, currentVersion, releaseUrl }
  } catch {
    return { hasUpdate: false, latestVersion: null, currentVersion, releaseUrl: null }
  }
}

/**
 * 定期チェック用アラームを、まだ存在しない場合だけ作成する。
 * service worker は頻繁に再起動するため、毎回 create すると周期がリセットされて発火しなくなる。
 */
function ensureUpdateAlarm(): void {
  chrome.alarms.get(UPDATE_ALARM, (alarm) => {
    if (!alarm) chrome.alarms.create(UPDATE_ALARM, { periodInMinutes: CHECK_INTERVAL_HOURS * 60 })
  })
}

ensureUpdateAlarm()

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === UPDATE_ALARM) {
    checkForUpdate()
  }
})

// インストール・更新時に即チェック
chrome.runtime.onInstalled.addListener(() => {
  ensureUpdateAlarm()
  checkForUpdate()
})

// ─── PAT change broadcast ─────────────────────────────────────────────────────

// content script は storage を読まないので、PAT の変更は GitHub のタブへメッセージで知らせる
chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== "local" || !(PAT_STORAGE_KEY in changes)) return
  chrome.tabs.query({ url: "https://github.com/*" }, (tabs) => {
    for (const tab of tabs) {
      if (tab.id === undefined) continue
      chrome.tabs.sendMessage(tab.id, { type: "PAT_CHANGED" }, () => {
        // content script がないタブでは失敗するので無視する
        void chrome.runtime.lastError
      })
    }
  })
})

// ─── PAT capture ──────────────────────────────────────────────────────────────

async function isPatCaptureArmed(): Promise<boolean> {
  const result = await chrome.storage.local.get(PAT_CAPTURE_KEY)
  return isCaptureArmed(result[PAT_CAPTURE_KEY])
}

/**
 * トークン作成ページで見つかったトークンを保存する。
 * 設定画面から自動取得を有効にした直後（PAT_CAPTURE_KEY の期限内）だけ受け付ける。
 */
async function saveCapturedPat(token: unknown): Promise<boolean> {
  if (typeof token !== "string" || !isValidPat(token)) return false
  if (!(await isPatCaptureArmed())) return false
  await chrome.storage.local.set({ [PAT_STORAGE_KEY]: token })
  await chrome.storage.local.remove(PAT_CAPTURE_KEY)
  return true
}

// ─── Background fetch ─────────────────────────────────────────────────────────

/**
 * content script から依頼された fetch を実行する。
 * background の fetch はページの DevTools コンソールに表示されないため、
 * 404 等のエラーがユーザーのコンソールを汚染しない。
 * 宛先とメソッドは lib/fetchPolicy.ts で制限し、PAT は api.github.com にだけ付与する。
 */
async function handleFetchRequest(message: unknown): Promise<unknown> {
  const request = validateFetchRequest(message)
  if (!request) return { ok: false, status: 0, text: "", data: null }

  try {
    const pat = await getStoredPat()
    const resp = await fetch(request.url.href, {
      method: request.method,
      headers: buildRequestHeaders(request.url, pat),
    })
    if (request.method === "HEAD") return { ok: resp.ok, status: resp.status }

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
    return { ok: false, status: 0, text: "", data: null }
  }
}

// ─── Message handler ──────────────────────────────────────────────────────────

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  switch (message?.type) {
    case "CHECK_UPDATE":
      checkForUpdate().then(sendResponse)
      return true
    case "GET_UPDATE_INFO":
      chrome.storage.local.get(["updateInfo"]).then((result) => {
        sendResponse(result.updateInfo ?? null)
      })
      return true
    case "OPEN_OPTIONS":
      chrome.runtime.openOptionsPage()
      sendResponse({})
      return false
    case "GET_PAT_CAPTURE_STATE":
      isPatCaptureArmed()
        .then((armed) => sendResponse({ armed }))
        .catch(() => sendResponse({ armed: false }))
      return true
    case "SAVE_CAPTURED_PAT":
      saveCapturedPat(message.token)
        .then((ok) => sendResponse({ ok }))
        .catch(() => sendResponse({ ok: false }))
      return true
    case "FETCH_REQUEST":
      handleFetchRequest(message).then(sendResponse)
      return true
    default:
      return false
  }
})
