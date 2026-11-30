const GITHUB_REPO = "SnowDango/saine"
const CHECK_INTERVAL_HOURS = 6

interface UpdateInfo {
  hasUpdate: boolean
  latestVersion: string | null
  currentVersion: string
  releaseUrl: string | null
}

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
    const resp = await fetch(
      `https://api.github.com/repos/${GITHUB_REPO}/releases/latest`,
      { headers: { Accept: "application/vnd.github.v3+json" } }
    )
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

// 定期チェック用アラーム
chrome.alarms.create("check-update", { periodInMinutes: CHECK_INTERVAL_HOURS * 60 })

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === "check-update") {
    checkForUpdate()
  }
})

// インストール・更新時に即チェック
chrome.runtime.onInstalled.addListener(() => {
  checkForUpdate()
})

// popup / content script からのメッセージに応答
chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message.type === "CHECK_UPDATE") {
    checkForUpdate().then(sendResponse)
    return true
  }
  if (message.type === "GET_UPDATE_INFO") {
    chrome.storage.local.get(["updateInfo"]).then((result) => {
      sendResponse(result.updateInfo ?? null)
    })
    return true
  }
  if (message.type === "OPEN_OPTIONS") {
    chrome.runtime.openOptionsPage()
    sendResponse({})
  }
  // content script のネットワークリクエストを background で実行する。
  // background の fetch はページの DevTools コンソールに表示されないため、
  // 404 等のエラーがユーザーのコンソールを汚染しない。
  if (message.type === "FETCH_REQUEST") {
    const { url, method = "GET", headers = {}, credentials } = message as {
      url: string
      method?: string
      headers?: Record<string, string>
      credentials?: RequestCredentials
    }
    // github.com のログインセッション (Cookie) を使うリクエストは credentials: "include" で届く。
    // 想定外の値は無視して fetch の既定値に任せる。
    const init: RequestInit = { method, headers }
    if (credentials === "include" || credentials === "omit" || credentials === "same-origin") {
      init.credentials = credentials
    }
    fetch(url, init)
      .then(async (resp) => {
        if (method === "HEAD") {
          sendResponse({ ok: resp.ok, status: resp.status })
          return
        }
        const text = resp.ok ? await resp.text() : ""
        let data: unknown = null
        if (resp.ok && text) {
          try { data = JSON.parse(text) } catch { /* text/xml 等 */ }
        }
        sendResponse({ ok: resp.ok, status: resp.status, text, data })
      })
      .catch(() => sendResponse({ ok: false, status: 0, text: "", data: null }))
    return true
  }
})

