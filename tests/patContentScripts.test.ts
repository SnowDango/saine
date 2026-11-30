import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { PAT_MESSAGE } from "~lib/pat"

// content script はモジュール読み込み時に動き出すため、
// テストごとに chrome をスタブしてから読み込み直す。

const TOKEN = "github_pat_" + "11ABCDEFG0" + "a".repeat(12) + "_" + "b".repeat(59)

interface Responses {
  active: boolean
  saved?: boolean
}

function stubChrome({ active, saved = true }: Responses) {
  const sendMessage = vi.fn(async (message: { type: string }) => {
    if (message.type === PAT_MESSAGE.FLOW_STATUS) return { active }
    if (message.type === PAT_MESSAGE.CAPTURED) {
      return saved ? { saved: true } : { saved: false, reason: "no-flow" }
    }
    return undefined
  })
  vi.stubGlobal("chrome", { runtime: { sendMessage } })
  return sendMessage
}

function sentTypes(sendMessage: ReturnType<typeof stubChrome>): string[] {
  return sendMessage.mock.calls.map(([message]) => message.type)
}

async function flush(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0))
}

beforeEach(() => {
  vi.resetModules()
  document.body.innerHTML = ""
})

afterEach(() => {
  vi.unstubAllGlobals()
  document.body.innerHTML = ""
})

// ─── pat-capture ──────────────────────────────────────────────────────────────

describe("contents/pat-capture", () => {
  it("Saine の作成フロー外のタブではトークンを保存しない", async () => {
    document.body.innerHTML = `<input value="${TOKEN}">`
    const sendMessage = stubChrome({ active: false })

    await import("~contents/pat-capture")
    await vi.waitFor(() => expect(sendMessage).toHaveBeenCalled())
    await flush()

    expect(sentTypes(sendMessage)).toEqual([PAT_MESSAGE.FLOW_STATUS])
    expect(document.getElementById("saine-pat-banner")).toBeNull()
    expect(document.getElementById("saine-manual-banner")).toBeNull()
  })

  it("フロー中のタブでは Fine-grained PAT の保存を background に依頼する", async () => {
    document.body.innerHTML = `<input value="${TOKEN}">`
    const sendMessage = stubChrome({ active: true })

    await import("~contents/pat-capture")

    await vi.waitFor(() => expect(document.getElementById("saine-pat-banner")).not.toBeNull())
    expect(sendMessage).toHaveBeenCalledWith({ type: PAT_MESSAGE.CAPTURED, token: TOKEN })
  })

  it("後から表示されたトークンも検出する", async () => {
    document.body.innerHTML = `<div id="result"></div>`
    const sendMessage = stubChrome({ active: true })

    await import("~contents/pat-capture")
    await vi.waitFor(() => expect(sendMessage).toHaveBeenCalled())
    await flush()
    expect(sentTypes(sendMessage)).toEqual([PAT_MESSAGE.FLOW_STATUS])

    document.getElementById("result")!.textContent = `Your new token: ${TOKEN}`

    await vi.waitFor(() =>
      expect(sendMessage).toHaveBeenCalledWith({ type: PAT_MESSAGE.CAPTURED, token: TOKEN })
    )
  })

  it("background が保存を拒否した場合は手動入力を促す", async () => {
    document.body.innerHTML = `<input value="${TOKEN}">`
    stubChrome({ active: true, saved: false })

    await import("~contents/pat-capture")

    await vi.waitFor(() => expect(document.getElementById("saine-manual-banner")).not.toBeNull())
    expect(document.getElementById("saine-pat-banner")).toBeNull()
  })
})

// ─── pat-guide ────────────────────────────────────────────────────────────────

describe("contents/pat-guide", () => {
  const FORM = `
    <input id="oauth_access_description" name="oauth_access[description]" value="">
    <input type="checkbox" id="repo" value="repo">
  `

  it("Saine の作成フロー外のタブではガイドも自動入力も行わない", async () => {
    document.body.innerHTML = FORM
    const sendMessage = stubChrome({ active: false })

    await import("~contents/pat-guide")
    await vi.waitFor(() => expect(sendMessage).toHaveBeenCalled())
    await flush()

    expect(document.getElementById("saine-pat-guide")).toBeNull()
    expect(document.querySelector<HTMLInputElement>("#oauth_access_description")!.value).toBe("")
    expect(document.querySelector<HTMLInputElement>("#repo")!.checked).toBe(false)
  })

  it("フロー中のタブではガイドを表示し、Note と repo スコープを設定する", async () => {
    document.body.innerHTML = FORM
    stubChrome({ active: true })

    await import("~contents/pat-guide")

    await vi.waitFor(() => expect(document.getElementById("saine-pat-guide")).not.toBeNull())
    expect(document.querySelector<HTMLInputElement>("#oauth_access_description")!.value).toBe(
      "Saine Extension"
    )
    expect(document.querySelector<HTMLInputElement>("#repo")!.checked).toBe(true)
  })
})
