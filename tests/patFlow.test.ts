import { describe, it, expect, vi } from "vitest"
import { PAT_CREATE_URL, PAT_MESSAGE, PAT_STORAGE_KEY } from "~lib/pat"
import {
  handlePatFlowMessage,
  isPatFlowActive,
  PAT_FLOW_KEY,
  PAT_FLOW_TTL_MS,
  savePatFromFlow,
  startPatFlow,
  type PatFlowDeps,
} from "~lib/patFlow"

const EXTENSION_ID = "saine-extension-id"
const EXTENSION_ORIGIN = `chrome-extension://${EXTENSION_ID}/`
const NOW = 1_700_000_000_000
const FLOW_TAB = 42
const TOKEN = "github_pat_" + "11ABCDEFG0" + "a".repeat(12) + "_" + "b".repeat(59)

// ─── Helpers ──────────────────────────────────────────────────────────────────

type Area = PatFlowDeps["session"]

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
  const createTab = vi.fn(async (_url: string) => ({ id: FLOW_TAB }))
  const deps: PatFlowDeps = {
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

// ─── Flow state ───────────────────────────────────────────────────────────────

describe("startPatFlow / isPatFlowActive", () => {
  it("開始したタブだけがフロー中になる", async () => {
    const { area } = createArea()
    await startPatFlow(area, FLOW_TAB, NOW)

    expect(await isPatFlowActive(area, FLOW_TAB, NOW)).toBe(true)
    expect(await isPatFlowActive(area, FLOW_TAB + 1, NOW)).toBe(false)
  })

  it("有効期限を過ぎるとフロー外になる", async () => {
    const { area } = createArea()
    await startPatFlow(area, FLOW_TAB, NOW)

    expect(await isPatFlowActive(area, FLOW_TAB, NOW + PAT_FLOW_TTL_MS - 1)).toBe(true)
    expect(await isPatFlowActive(area, FLOW_TAB, NOW + PAT_FLOW_TTL_MS)).toBe(false)
  })

  it("フローを開始していなければフロー外", async () => {
    const { area } = createArea()
    expect(await isPatFlowActive(area, FLOW_TAB, NOW)).toBe(false)
  })

  it("壊れたフロー情報はフロー外として扱う", async () => {
    const { area } = createArea({ [PAT_FLOW_KEY]: { tabId: "42" } })
    expect(await isPatFlowActive(area, FLOW_TAB, NOW)).toBe(false)
  })
})

describe("savePatFromFlow", () => {
  it("フロー中のタブのトークンを保存し、フローを終了する", async () => {
    const session = createArea()
    const local = createArea()
    await startPatFlow(session.area, FLOW_TAB, NOW)

    const result = await savePatFromFlow(session.area, local.area, FLOW_TAB, TOKEN, NOW)

    expect(result).toEqual({ saved: true })
    expect(local.data[PAT_STORAGE_KEY]).toBe(TOKEN)
    expect(session.data[PAT_FLOW_KEY]).toBeUndefined()
  })

  it("保存できるのは 1 回だけ", async () => {
    const session = createArea()
    const local = createArea()
    await startPatFlow(session.area, FLOW_TAB, NOW)
    await savePatFromFlow(session.area, local.area, FLOW_TAB, TOKEN, NOW)

    const other = "ghp_" + "c".repeat(36)
    const result = await savePatFromFlow(session.area, local.area, FLOW_TAB, other, NOW)

    expect(result).toEqual({ saved: false, reason: "no-flow" })
    expect(local.data[PAT_STORAGE_KEY]).toBe(TOKEN)
  })

  it("フロー外のタブのトークンは保存せず、既存のトークンも上書きしない", async () => {
    const session = createArea()
    const existing = "ghp_" + "e".repeat(36)
    const local = createArea({ [PAT_STORAGE_KEY]: existing })
    await startPatFlow(session.area, FLOW_TAB, NOW)

    const result = await savePatFromFlow(session.area, local.area, FLOW_TAB + 1, TOKEN, NOW)

    expect(result).toEqual({ saved: false, reason: "no-flow" })
    expect(local.data[PAT_STORAGE_KEY]).toBe(existing)
    expect(session.data[PAT_FLOW_KEY]).toBeDefined()
  })

  it("形式が不正なトークンは保存しない", async () => {
    const session = createArea()
    const local = createArea()
    await startPatFlow(session.area, FLOW_TAB, NOW)

    const result = await savePatFromFlow(session.area, local.area, FLOW_TAB, "not-a-token", NOW)

    expect(result).toEqual({ saved: false, reason: "invalid-format" })
    expect(local.data[PAT_STORAGE_KEY]).toBeUndefined()
  })
})

// ─── handlePatFlowMessage ─────────────────────────────────────────────────────

describe("handlePatFlowMessage", () => {
  it("PAT フロー以外のメッセージは処理しない", () => {
    const { deps } = createDeps()
    expect(handlePatFlowMessage({ type: "CHECK_UPDATE" }, optionsPageSender(), deps)).toBeUndefined()
    expect(handlePatFlowMessage(undefined, optionsPageSender(), deps)).toBeUndefined()
  })

  describe("START_FLOW", () => {
    it("options ページからの依頼で作成タブを開き、そのタブを記録する", async () => {
      const { deps, session, createTab } = createDeps()

      const result = await handlePatFlowMessage({ type: PAT_MESSAGE.START_FLOW }, optionsPageSender(), deps)

      expect(result).toEqual({ ok: true })
      expect(createTab).toHaveBeenCalledWith(PAT_CREATE_URL)
      expect(session[PAT_FLOW_KEY]).toEqual({ tabId: FLOW_TAB, expiresAt: NOW + PAT_FLOW_TTL_MS })
    })

    it("content script からの依頼は拒否する", async () => {
      const { deps, session, createTab } = createDeps()

      const result = await handlePatFlowMessage(
        { type: PAT_MESSAGE.START_FLOW },
        tokenPageSender(7, "https://github.com/settings/tokens/new"),
        deps
      )

      expect(result).toEqual({ ok: false })
      expect(createTab).not.toHaveBeenCalled()
      expect(session[PAT_FLOW_KEY]).toBeUndefined()
    })

    it("他の拡張機能からの依頼は拒否する", async () => {
      const { deps, createTab } = createDeps()
      const sender = { id: "other-extension", url: "chrome-extension://other-extension/x.html" }

      const result = await handlePatFlowMessage({ type: PAT_MESSAGE.START_FLOW }, sender, deps)

      expect(result).toEqual({ ok: false })
      expect(createTab).not.toHaveBeenCalled()
    })

    it("タブを開けなかった場合は ok: false を返す", async () => {
      const { deps, session, createTab } = createDeps()
      createTab.mockRejectedValueOnce(new Error("failed"))

      const result = await handlePatFlowMessage({ type: PAT_MESSAGE.START_FLOW }, optionsPageSender(), deps)

      expect(result).toEqual({ ok: false })
      expect(session[PAT_FLOW_KEY]).toBeUndefined()
    })
  })

  describe("FLOW_STATUS", () => {
    async function started() {
      const ctx = createDeps()
      await handlePatFlowMessage({ type: PAT_MESSAGE.START_FLOW }, optionsPageSender(), ctx.deps)
      return ctx
    }

    it("Saine が開いたタブではフロー中を返す", async () => {
      const { deps } = await started()
      const result = await handlePatFlowMessage({ type: PAT_MESSAGE.FLOW_STATUS }, tokenPageSender(FLOW_TAB), deps)
      expect(result).toEqual({ active: true })
    })

    it("ユーザーが自分で開いたタブではフロー外を返す", async () => {
      const { deps } = await started()
      const result = await handlePatFlowMessage({ type: PAT_MESSAGE.FLOW_STATUS }, tokenPageSender(99), deps)
      expect(result).toEqual({ active: false })
    })

    it("トークン設定ページ以外からの問い合わせはフロー外を返す", async () => {
      const { deps } = await started()
      const result = await handlePatFlowMessage(
        { type: PAT_MESSAGE.FLOW_STATUS },
        tokenPageSender(FLOW_TAB, "https://github.com/SnowDango/saine"),
        deps
      )
      expect(result).toEqual({ active: false })
    })
  })

  describe("CAPTURED", () => {
    async function started(now = NOW) {
      const ctx = createDeps(now)
      await handlePatFlowMessage({ type: PAT_MESSAGE.START_FLOW }, optionsPageSender(), ctx.deps)
      return ctx
    }

    it("Saine が開いたタブで見つかったトークンを保存する", async () => {
      const { deps, local } = await started()

      const result = await handlePatFlowMessage(
        { type: PAT_MESSAGE.CAPTURED, token: TOKEN },
        tokenPageSender(FLOW_TAB),
        deps
      )

      expect(result).toEqual({ saved: true })
      expect(local[PAT_STORAGE_KEY]).toBe(TOKEN)
    })

    it("他のタブで作成したトークンは保存しない", async () => {
      const { deps, local } = await started()

      const result = await handlePatFlowMessage(
        { type: PAT_MESSAGE.CAPTURED, token: TOKEN },
        tokenPageSender(99),
        deps
      )

      expect(result).toEqual({ saved: false, reason: "no-flow" })
      expect(local[PAT_STORAGE_KEY]).toBeUndefined()
    })

    it("フローを開始していなければ保存しない", async () => {
      const { deps, local } = createDeps()

      const result = await handlePatFlowMessage(
        { type: PAT_MESSAGE.CAPTURED, token: TOKEN },
        tokenPageSender(FLOW_TAB),
        deps
      )

      expect(result).toEqual({ saved: false, reason: "no-flow" })
      expect(local[PAT_STORAGE_KEY]).toBeUndefined()
    })

    it("有効期限切れのフローでは保存しない", async () => {
      const ctx = await started()
      const deps = { ...ctx.deps, now: () => NOW + PAT_FLOW_TTL_MS + 1 }

      const result = await handlePatFlowMessage(
        { type: PAT_MESSAGE.CAPTURED, token: TOKEN },
        tokenPageSender(FLOW_TAB),
        deps
      )

      expect(result).toEqual({ saved: false, reason: "no-flow" })
      expect(ctx.local[PAT_STORAGE_KEY]).toBeUndefined()
    })

    it("トークン設定ページ以外からの依頼は保存しない", async () => {
      const { deps, local } = await started()

      const result = await handlePatFlowMessage(
        { type: PAT_MESSAGE.CAPTURED, token: TOKEN },
        tokenPageSender(FLOW_TAB, "https://github.com/SnowDango/saine/pull/1"),
        deps
      )

      expect(result).toEqual({ saved: false, reason: "no-flow" })
      expect(local[PAT_STORAGE_KEY]).toBeUndefined()
    })

    it("token が文字列でなければ保存しない", async () => {
      const { deps, local } = await started()

      const result = await handlePatFlowMessage(
        { type: PAT_MESSAGE.CAPTURED, token: 123 },
        tokenPageSender(FLOW_TAB),
        deps
      )

      expect(result).toEqual({ saved: false, reason: "no-flow" })
      expect(local[PAT_STORAGE_KEY]).toBeUndefined()
    })
  })
})
