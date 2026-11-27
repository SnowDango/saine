import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { clearPrRefsCache, resolvePrRefs } from "~contents/services/PrRefsService"

const sha = (c: string) => c.repeat(40)
const BASE_TIP = sha("b")
const HEAD = sha("c")
const MERGE_BASE = sha("d")
const MERGE_COMMIT = sha("e")

type Route = (url: string) => { ok: boolean; status: number; data?: unknown } | undefined

let route: Route
let requested: string[]

beforeEach(() => {
  requested = []
  route = () => undefined
  vi.stubGlobal("chrome", {
    runtime: {
      lastError: undefined,
      sendMessage: (msg: { url: string }, cb: (r: unknown) => void) => {
        requested.push(msg.url)
        const res = route(msg.url) ?? { ok: false, status: 404 }
        queueMicrotask(() => cb({ text: "", data: null, ...res }))
      },
    },
  })
  document.head.innerHTML = ""
  document.body.innerHTML = ""
  clearPrRefsCache()
})

afterEach(() => {
  vi.unstubAllGlobals()
})

function addPayload(payload: unknown): void {
  const script = document.createElement("script")
  script.type = "application/json"
  script.textContent = JSON.stringify({ payload })
  document.head.appendChild(script)
}

function pullsResponse(overrides: Record<string, unknown> = {}) {
  return {
    ok: true,
    status: 200,
    data: {
      merged: false,
      merge_commit_sha: MERGE_COMMIT,
      base: { ref: "main", sha: BASE_TIP },
      head: { ref: "feature", sha: HEAD, repo: { full_name: "org/repo" } },
      ...overrides,
    },
  }
}

describe("resolvePrRefs", () => {
  it("ページ埋め込み JSON に diff の両端があれば API を呼ばずにそれを使う", async () => {
    addPayload({
      pullRequestsChangesRoute: { comparison: { fullDiff: { baseOid: MERGE_BASE, headOid: HEAD } } },
    })
    const refs = await resolvePrRefs("org", "repo", "1")
    expect(refs.baseSha).toBe(MERGE_BASE)
    expect(refs.headSha).toBe(HEAD)
    expect(requested).toEqual([])
  })

  it("オープン中の PR では base の tip と head の merge base を Before にする", async () => {
    route = (url) => {
      if (url.endsWith("/pulls/1")) return pullsResponse()
      if (url.includes(`/compare/${BASE_TIP}...${HEAD}`)) {
        return { ok: true, status: 200, data: { merge_base_commit: { sha: MERGE_BASE } } }
      }
    }
    const refs = await resolvePrRefs("org", "repo", "1")
    expect(refs.baseSha).toBe(MERGE_BASE)
    expect(refs.headSha).toBe(HEAD)
    expect(refs.base).toBe("main")
    expect(refs.head).toBe("feature")
  })

  it("マージ済み PR では head コミットを After にし、base ブランチ名へのフォールバックを無効にする", async () => {
    route = (url) => {
      if (url.endsWith("/pulls/1")) return pullsResponse({ merged: true })
      if (url.includes("/compare/")) {
        return { ok: true, status: 200, data: { merge_base_commit: { sha: MERGE_BASE } } }
      }
    }
    const refs = await resolvePrRefs("org", "repo", "1")
    expect(refs.headSha).toBe(HEAD)
    expect(refs.baseSha).toBe(MERGE_BASE)
    expect(refs.base).toBeNull()
    // base ブランチの現在の tip は参照しない
    expect(requested.some((u) => u.includes("/git/ref/heads/main"))).toBe(false)
  })

  it("merge base が head 自身になる場合は PR の base SHA を使う", async () => {
    route = (url) => {
      if (url.endsWith("/pulls/1")) return pullsResponse({ merged: true })
      if (url.includes("/compare/")) return { ok: true, status: 200, data: { merge_base_commit: { sha: HEAD } } }
    }
    const refs = await resolvePrRefs("org", "repo", "1")
    expect(refs.baseSha).toBe(BASE_TIP)
  })

  it("API が使えないオープン中の PR では commit リンクをマージコミットとみなさず、ブランチの tip を使う", async () => {
    document.body.innerHTML = `
      <span class="State State--open">Open</span>
      <span class="base-ref">main</span><span class="head-ref">feature</span>
      <div class="TimelineItem">merged commit <a href="/org/repo/commit/${MERGE_COMMIT}">eeeeeee</a></div>
      <a href="/org/repo/commit/${sha("f")}">fffffff</a>`
    route = (url) => {
      if (url.endsWith("/git/ref/heads/feature")) return { ok: true, status: 200, data: { object: { sha: HEAD } } }
      if (url.endsWith("/git/ref/heads/main")) return { ok: true, status: 200, data: { object: { sha: BASE_TIP } } }
    }
    const refs = await resolvePrRefs("org", "repo", "1")
    expect(refs.headSha).toBe(HEAD)
    expect(refs.baseSha).toBe(BASE_TIP)
  })

  it("API が使えないマージ済み PR ではタイムラインのマージコミットを After にする", async () => {
    document.body.innerHTML = `
      <span class="State State--merged">Merged</span>
      <div class="TimelineItem">user merged commit <a href="/org/repo/commit/${MERGE_COMMIT}">eeeeeee</a> into main</div>`
    const refs = await resolvePrRefs("org", "repo", "1")
    expect(refs.headSha).toBe(MERGE_COMMIT)
  })

  it("fork からの PR では head ブランチ名をこのリポジトリで解決しない", async () => {
    document.body.innerHTML = `<span class="base-ref">main</span><span class="head-ref">someone:main</span>`
    const refs = await resolvePrRefs("org", "repo", "1")
    expect(refs.head).toBeNull()
    expect(refs.headSha).toBeNull()
    expect(requested.filter((u) => u.includes("/git/ref/heads/"))).toEqual([
      "https://api.github.com/repos/org/repo/git/ref/heads/main",
    ])
  })

  it("API の head.repo が別リポジトリなら fork とみなす", async () => {
    route = (url) => {
      if (url.endsWith("/pulls/1")) {
        return pullsResponse({ head: { ref: "main", sha: HEAD, repo: { full_name: "someone/repo" } } })
      }
    }
    const refs = await resolvePrRefs("org", "repo", "1")
    expect(refs.head).toBeNull()
    expect(refs.headSha).toBe(HEAD)
  })

  it("何も解決できなかった結果はキャッシュせずに再試行する", async () => {
    await resolvePrRefs("org", "repo", "1")
    const first = requested.length
    await resolvePrRefs("org", "repo", "1")
    expect(requested.length).toBeGreaterThan(first)
  })

  it("解決できた結果はキャッシュする", async () => {
    route = (url) => (url.endsWith("/pulls/1") ? pullsResponse() : undefined)
    await resolvePrRefs("org", "repo", "1")
    const first = requested.length
    await resolvePrRefs("org", "repo", "1")
    expect(requested.length).toBe(first)
  })
})
