import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { PAT_MESSAGE } from "~lib/pat"

// content script はモジュール読み込み時に動き出すため、
// テストごとに chrome をスタブしてから読み込み直す。
// 判定は background（lib/patCapture.ts）が行うので、ここでは応答に従って動くことを確かめる。

const TOKEN = "github_pat_" + "11ABCDEFG0" + "a".repeat(12) + "_" + "b".repeat(59)

function stubChrome({ armed, saved = true }: { armed: boolean; saved?: boolean }) {
  const sendMessage = vi.fn(async (message: { type: string }) => {
    if (message.type === PAT_MESSAGE.GET_CAPTURE_STATE) return { armed }
    if (message.type === PAT_MESSAGE.SAVE_CAPTURED) return { ok: saved }
    return undefined
  })
  vi.stubGlobal("chrome", {
    runtime: { sendMessage },
    i18n: { getMessage: (key: string) => key },
  })
  return sendMessage
}

function sentTypes(sendMessage: ReturnType<typeof stubChrome>): string[] {
  return sendMessage.mock.calls.map(([message]) => message.type)
}

/** content script の非同期処理（メッセージ応答・requestAnimationFrame）を待つ */
async function settle(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 50))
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
  it("自動取得の対象でないタブではトークンを保存しない", async () => {
    document.body.innerHTML = `<input value="${TOKEN}">`
    const sendMessage = stubChrome({ armed: false })

    await import("~contents/pat-capture")
    await settle()

    expect(sentTypes(sendMessage)).toEqual([PAT_MESSAGE.GET_CAPTURE_STATE])
    expect(document.getElementById("saine-pat-banner")).toBeNull()
    expect(document.getElementById("saine-manual-banner")).toBeNull()
  })

  it("対象のタブでは Fine-grained PAT の保存を background に依頼する", async () => {
    document.body.innerHTML = `<input value="${TOKEN}">`
    const sendMessage = stubChrome({ armed: true })

    await import("~contents/pat-capture")

    await vi.waitFor(() => expect(document.getElementById("saine-pat-banner")).not.toBeNull())
    expect(sendMessage).toHaveBeenCalledWith({ type: PAT_MESSAGE.SAVE_CAPTURED, token: TOKEN })
  })

  it("後から表示されたトークンも検出する", async () => {
    document.body.innerHTML = `<div id="result"></div>`
    const sendMessage = stubChrome({ armed: true })

    await import("~contents/pat-capture")
    await settle()
    expect(sentTypes(sendMessage)).toEqual([PAT_MESSAGE.GET_CAPTURE_STATE])

    const input = document.createElement("input")
    input.value = TOKEN
    document.getElementById("result")!.appendChild(input)

    await vi.waitFor(() =>
      expect(sendMessage).toHaveBeenCalledWith({ type: PAT_MESSAGE.SAVE_CAPTURED, token: TOKEN })
    )
  })

  it("background が保存を断った場合は手動入力を促す", async () => {
    document.body.innerHTML = `<input value="${TOKEN}">`
    stubChrome({ armed: true, saved: false })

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

  it("自動取得の対象でないタブではガイドも自動入力も行わない", async () => {
    document.body.innerHTML = FORM
    stubChrome({ armed: false })

    await import("~contents/pat-guide")
    await settle()

    expect(document.getElementById("saine-pat-guide")).toBeNull()
    expect(document.querySelector<HTMLInputElement>("#oauth_access_description")!.value).toBe("")
    expect(document.querySelector<HTMLInputElement>("#repo")!.checked).toBe(false)
  })

  it("対象のタブではガイドを表示し、Note と repo スコープを設定する", async () => {
    document.body.innerHTML = FORM
    stubChrome({ armed: true })

    await import("~contents/pat-guide")

    await vi.waitFor(() => expect(document.getElementById("saine-pat-guide")).not.toBeNull())
    expect(document.querySelector<HTMLInputElement>("#oauth_access_description")!.value).toBe("Saine Extension")
    expect(document.querySelector<HTMLInputElement>("#repo")!.checked).toBe(true)
  })
})
