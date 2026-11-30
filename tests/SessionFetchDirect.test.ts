// @vitest-environment-options { "url": "https://github.com/org/repo/pull/1" }
//
// github.com のページ上で動いている状態を再現し、background の fetch に Cookie が届かない
// (サードパーティ Cookie をブロックしている等) 場合に content script からの直接 fetch に
// 切り替わることを確かめる。

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { clearSessionRouteCache, fetchRawGithub } from "~contents/repositories/GitHubApi"
import type { BgFetchResult } from "~contents/repositories/GitHubApi"

const NOT_FOUND: BgFetchResult = { ok: false, status: 404, text: "", data: null }

let bgMessages: Array<{ url: string; method: string }> = []
let directFetch: ReturnType<typeof vi.fn>

beforeEach(() => {
  bgMessages = []
  vi.stubGlobal("chrome", {
    runtime: {
      // background からは常に 404 (= Cookie が届いていない)
      sendMessage: (msg: { url: string; method: string }, cb: (r: BgFetchResult) => void) => {
        bgMessages.push(msg)
        cb(NOT_FOUND)
      },
    },
  })
  clearSessionRouteCache()
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe("セッション経路の自動切り替え", () => {
  it("background で読めず直接なら読める場合、以降は直接 fetch を使う", async () => {
    directFetch = vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === "HEAD" && url === "https://github.com/org/repo") return new Response(null, { status: 200 })
      if (url === "https://github.com/org/repo/raw/main/a.xml") return new Response("<vector/>", { status: 200 })
      return new Response("", { status: 404 })
    })
    vi.stubGlobal("fetch", directFetch)

    expect(await fetchRawGithub("org", "repo", "main", "a.xml")).toBe("<vector/>")

    const rawCall = directFetch.mock.calls.find(([url]) => url === "https://github.com/org/repo/raw/main/a.xml")
    expect(rawCall?.[1]?.credentials).toBe("same-origin")
    // background に送ったのは経路判定の HEAD 1 回だけ
    expect(bgMessages).toEqual([expect.objectContaining({ url: "https://github.com/org/repo", method: "HEAD" })])
  })

  it("どちらでも読めない場合は background を使い続ける", async () => {
    directFetch = vi.fn(async () => new Response("", { status: 404 }))
    vi.stubGlobal("fetch", directFetch)

    expect(await fetchRawGithub("org", "repo", "main", "a.xml")).toBeNull()

    // 直接 fetch は経路判定の 1 回だけで、raw の取得は background に送る
    expect(directFetch).toHaveBeenCalledTimes(1)
    expect(bgMessages.map((m) => m.url)).toContain("https://github.com/org/repo/raw/main/a.xml")
  })
})
