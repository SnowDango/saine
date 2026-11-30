import { describe, it, expect, vi } from "vitest"
import {
  CLASSIC_PAT_CREATE_URL,
  FINE_GRAINED_PAT_CREATE_URL,
  PAT_CAPTURE_KEY,
  PAT_CAPTURE_WINDOW_MS,
  PAT_MESSAGE,
  PAT_STORAGE_KEY,
} from "~lib/pat"
import {
  armPatCapture,
  handlePatCaptureMessage,
  isPatCaptureArmedForTab,
  saveCapturedPat,
  type PatCaptureDeps,
} from "~lib/patCapture"

const EXTENSION_ID = "saine-extension-id"
const EXTENSION_ORIGIN = `chrome-extension://${EXTENSION_ID}/`
const NOW = 1_700_000_000_000
const OPENED_TAB = 42
const OTHER_TAB = 99
// トークン形式の文字列は実行時に組み立てる（ソースにトークン風のリテラルを置かない）
const TOKEN = "github_pat_" + "11ABCDEFG0" + "a".repeat(12) + "_" + "b".repeat(59)
const OTHER_TOKEN = "ghp_" + "c".repeat(36)

// ─── Helpers ──────────────────────────────────────────────────────────────────

type Area = PatCaptureDeps["session"]

function createArea(initial: Record<string, unknown> = {}) {
  const data: Record<string, unknown> = { ...initial }
  const area = {
    get: vi.fn(async (key: string) => (key in data ? { [key]: data[key] } : {})),
    set: vi.fn(async (items: Record<string, unknown>) => {
      Object.assign(data, items)
    }),
    remove: vi.fn(async (key: string) => {
      delete data[key]
    }),
  }
  return { data, area: area as unknown as Area }
}

function createDeps(now = NOW) {
  const session = createArea()
  const local = createArea()
  const createTab = vi.fn(async (_url: string) => ({ id: OPENED_TAB }))
  const deps: PatCaptureDeps = {
    session: session.area,
    local: local.area,
    createTab,
    extensionId: EXTENSION_ID,
    extensionOrigin: EXTENSION_ORIGIN,
    now: () => now,
  }
  return { deps, session: session.data, local: local.data, createTab }
}

function optionsPageSender(): chrome.runtime.MessageSender {
  return { id: EXTENSION_ID, url: `${EXTENSION_ORIGIN}options.html` }
}

function tokenPageSender(
  tabId: number,
  url = "https://github.com/settings/tokens/123"
): chrome.runtime.MessageSender {
  return { id: EXTENSION_ID, url, tab: { id: tabId } as chrome.tabs.Tab }
}

const start = (url: string = CLASSIC_PAT_CREATE_URL) => ({ type: PAT_MESSAGE.START_CAPTURE, url })
const getState = { type: PAT_MESSAGE.GET_CAPTURE_STATE }
const save = (token: unknown) => ({ type: PAT_MESSAGE.SAVE_CAPTURED, token })

/** 設定画面から作成ボタンを押した状態を作る */
async function started(now = NOW) {
  const ctx = createDeps(now)
  await handlePatCaptureMessage(start(), optionsPageSender(), ctx.deps)
  return ctx
}

// ─── State ────────────────────────────────────────────────────────────────────

describe("armPatCapture / isPatCaptureArmedForTab", () => {
  it("開いたタブだけが自動取得の対象になる", async () => {
    const { area } = createArea()
    await armPatCapture(area, OPENED_TAB, NOW)

    expect(await isPatCaptureArmedForTab(area, OPENED_TAB, NOW)).toBe(true)
    expect(await isPatCaptureArmedForTab(area, OTHER_TAB, NOW)).toBe(false)
  })

  it("期限を過ぎると対象外になる", async () => {
    const { area } = createArea()
    await armPatCapture(area, OPENED_TAB, NOW)

    expect(await isPatCaptureArmedForTab(area, OPENED_TAB, NOW + PAT_CAPTURE_WINDOW_MS - 1)).toBe(true)
    expect(await isPatCaptureArmedForTab(area, OPENED_TAB, NOW + PAT_CAPTURE_WINDOW_MS)).toBe(false)
  })

  it("記録がない・壊れている場合は対象外", async () => {
    expect(await isPatCaptureArmedForTab(createArea().area, OPENED_TAB, NOW)).toBe(false)
    // 以前の形式（期限だけの数値）や型の違う値
    const legacy = createArea({ [PAT_CAPTURE_KEY]: NOW + 1000 })
    expect(await isPatCaptureArmedForTab(legacy.area, OPENED_TAB, NOW)).toBe(false)
    const broken = createArea({ [PAT_CAPTURE_KEY]: { tabId: String(OPENED_TAB), expiresAt: NOW + 1000 } })
    expect(await isPatCaptureArmedForTab(broken.area, OPENED_TAB, NOW)).toBe(false)
  })
})

describe("saveCapturedPat", () => {
  it("対象タブのトークンを保存し、自動取得を終了する", async () => {
    const session = createArea()
    const local = createArea()
    await armPatCapture(session.area, OPENED_TAB, NOW)

    expect(await saveCapturedPat(session.area, local.area, OPENED_TAB, TOKEN, NOW)).toBe(true)
    expect(local.data[PAT_STORAGE_KEY]).toBe(TOKEN)
    expect(session.data[PAT_CAPTURE_KEY]).toBeUndefined()
  })

  it("保存できるのは 1 回だけ", async () => {
    const session = createArea()
    const local = createArea()
    await armPatCapture(session.area, OPENED_TAB, NOW)
    await saveCapturedPat(session.area, local.area, OPENED_TAB, TOKEN, NOW)

    expect(await saveCapturedPat(session.area, local.area, OPENED_TAB, OTHER_TOKEN, NOW)).toBe(false)
    expect(local.data[PAT_STORAGE_KEY]).toBe(TOKEN)
  })

  it("他のタブのトークンは保存せず、既存のトークンも上書きしない", async () => {
    const session = createArea()
    const local = createArea({ [PAT_STORAGE_KEY]: OTHER_TOKEN })
    await armPatCapture(session.area, OPENED_TAB, NOW)

    expect(await saveCapturedPat(session.area, local.area, OTHER_TAB, TOKEN, NOW)).toBe(false)
    expect(local.data[PAT_STORAGE_KEY]).toBe(OTHER_TOKEN)
    expect(session.data[PAT_CAPTURE_KEY]).toBeDefined()
  })

  it("形式が不正なトークンは保存しない", async () => {
    const session = createArea()
    const local = createArea()
    await armPatCapture(session.area, OPENED_TAB, NOW)

    expect(await saveCapturedPat(session.area, local.area, OPENED_TAB, "not-a-token", NOW)).toBe(false)
    expect(await saveCapturedPat(session.area, local.area, OPENED_TAB, 123, NOW)).toBe(false)
    expect(local.data[PAT_STORAGE_KEY]).toBeUndefined()
  })
})

// ─── handlePatCaptureMessage ──────────────────────────────────────────────────

describe("handlePatCaptureMessage", () => {
  it("自動取得以外のメッセージは処理しない", () => {
    const { deps } = createDeps()
    expect(handlePatCaptureMessage({ type: "CHECK_UPDATE" }, optionsPageSender(), deps)).toBeUndefined()
    expect(handlePatCaptureMessage(undefined, optionsPageSender(), deps)).toBeUndefined()
  })

  describe("START_CAPTURE", () => {
    it("設定画面からの依頼で作成ページを開き、そのタブを記録する", async () => {
      const { deps, session, createTab } = createDeps()

      expect(await handlePatCaptureMessage(start(), optionsPageSender(), deps)).toEqual({ ok: true })
      expect(createTab).toHaveBeenCalledWith(CLASSIC_PAT_CREATE_URL)
      expect(session[PAT_CAPTURE_KEY]).toEqual({
        tabId: OPENED_TAB,
        expiresAt: NOW + PAT_CAPTURE_WINDOW_MS,
      })
    })

    it("Fine-grained token の作成ページも開ける", async () => {
      const { deps, createTab } = createDeps()

      const result = await handlePatCaptureMessage(start(FINE_GRAINED_PAT_CREATE_URL), optionsPageSender(), deps)

      expect(result).toEqual({ ok: true })
      expect(createTab).toHaveBeenCalledWith(FINE_GRAINED_PAT_CREATE_URL)
    })

    it("作成ページ以外の URL は開かない", async () => {
      const { deps, session, createTab } = createDeps()

      const result = await handlePatCaptureMessage(start("https://evil.example/"), optionsPageSender(), deps)

      expect(result).toEqual({ ok: false })
      expect(createTab).not.toHaveBeenCalled()
      expect(session[PAT_CAPTURE_KEY]).toBeUndefined()
    })

    it("content script からの依頼は受け付けない", async () => {
      const { deps, session, createTab } = createDeps()

      const result = await handlePatCaptureMessage(
        start(),
        tokenPageSender(7, CLASSIC_PAT_CREATE_URL),
        deps
      )

      expect(result).toEqual({ ok: false })
      expect(createTab).not.toHaveBeenCalled()
      expect(session[PAT_CAPTURE_KEY]).toBeUndefined()
    })

    it("他の拡張機能からの依頼は受け付けない", async () => {
      const { deps, createTab } = createDeps()
      const sender = { id: "other-extension", url: "chrome-extension://other-extension/x.html" }

      expect(await handlePatCaptureMessage(start(), sender, deps)).toEqual({ ok: false })
      expect(createTab).not.toHaveBeenCalled()
    })

    it("タブを開けなかった場合は ok: false を返す", async () => {
      const { deps, session, createTab } = createDeps()
      createTab.mockRejectedValueOnce(new Error("failed"))

      expect(await handlePatCaptureMessage(start(), optionsPageSender(), deps)).toEqual({ ok: false })
      expect(session[PAT_CAPTURE_KEY]).toBeUndefined()
    })
  })

  describe("GET_CAPTURE_STATE", () => {
    it("設定画面から開いたタブでは armed: true", async () => {
      const { deps } = await started()
      expect(await handlePatCaptureMessage(getState, tokenPageSender(OPENED_TAB), deps)).toEqual({ armed: true })
    })

    it("期限内でも、他のタブでは armed: false", async () => {
      const { deps } = await started()
      expect(await handlePatCaptureMessage(getState, tokenPageSender(OTHER_TAB), deps)).toEqual({ armed: false })
    })

    it("トークン設定ページ以外からの問い合わせは armed: false", async () => {
      const { deps } = await started()
      const sender = tokenPageSender(OPENED_TAB, "https://github.com/SnowDango/saine")
      expect(await handlePatCaptureMessage(getState, sender, deps)).toEqual({ armed: false })
    })
  })

  describe("SAVE_CAPTURED", () => {
    it("設定画面から開いたタブで見つかったトークンを保存する", async () => {
      const { deps, local } = await started()

      expect(await handlePatCaptureMessage(save(TOKEN), tokenPageSender(OPENED_TAB), deps)).toEqual({ ok: true })
      expect(local[PAT_STORAGE_KEY]).toBe(TOKEN)
    })

    it("期限内でも、他のタブで作成したトークンは保存しない", async () => {
      const { deps, local } = await started()

      expect(await handlePatCaptureMessage(save(TOKEN), tokenPageSender(OTHER_TAB), deps)).toEqual({ ok: false })
      expect(local[PAT_STORAGE_KEY]).toBeUndefined()
    })

    it("作成ボタンを押していなければ保存しない", async () => {
      const { deps, local } = createDeps()

      expect(await handlePatCaptureMessage(save(TOKEN), tokenPageSender(OPENED_TAB), deps)).toEqual({ ok: false })
      expect(local[PAT_STORAGE_KEY]).toBeUndefined()
    })

    it("期限切れなら保存しない", async () => {
      const ctx = await started()
      const deps = { ...ctx.deps, now: () => NOW + PAT_CAPTURE_WINDOW_MS + 1 }

      expect(await handlePatCaptureMessage(save(TOKEN), tokenPageSender(OPENED_TAB), deps)).toEqual({ ok: false })
      expect(ctx.local[PAT_STORAGE_KEY]).toBeUndefined()
    })

    it("トークン設定ページ以外からの依頼は保存しない", async () => {
      const { deps, local } = await started()
      const sender = tokenPageSender(OPENED_TAB, "https://github.com/SnowDango/saine/pull/1")

      expect(await handlePatCaptureMessage(save(TOKEN), sender, deps)).toEqual({ ok: false })
      expect(local[PAT_STORAGE_KEY]).toBeUndefined()
    })
  })
})
