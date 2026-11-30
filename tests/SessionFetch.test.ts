import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import {
  buildWebTreeUrl,
  clearSessionRouteCache,
  fetchRawGithub,
  parseWebTreePayload,
} from "~contents/repositories/GitHubApi"
import type { BgFetchResult } from "~contents/repositories/GitHubApi"
import { clearDrawableServiceCaches, findDrawableInModule } from "~contents/services/DrawableService"
import { clearPrRefsCache, resolvePrRefs } from "~contents/services/PrRefsService"
import { validateFetchRequest } from "~lib/fetchPolicy"

// ─── Test helpers ─────────────────────────────────────────────────────────────

interface SentMessage {
  type: string
  url: string
  method: string
}

const SHA = "0123456789abcdef0123456789abcdef01234567"
const OTHER_SHA = "89abcdef0123456789abcdef0123456789abcdef"

let routes: Record<string, BgFetchResult> = {}
let sent: SentMessage[] = []

function ok(data: unknown = null, text = ""): BgFetchResult {
  return { ok: true, status: 200, text: text || (data ? JSON.stringify(data) : ""), data }
}

function treeJson(
  items: Array<[name: string, path: string, contentType: string]>,
  opts: { totalCount?: number | null; refName?: string; refType?: string; currentOid?: string } = {}
): unknown {
  const tree: Record<string, unknown> = {
    items: items.map(([name, path, contentType]) => ({ name, path, contentType })),
  }
  if (opts.totalCount !== null) tree.totalCount = opts.totalCount ?? items.length
  return {
    payload: {
      codeViewTreeRoute: {
        path: "",
        refInfo: {
          name: opts.refName ?? SHA,
          refType: opts.refType ?? "tree",
          currentOid: opts.currentOid ?? SHA,
        },
        tree,
      },
    },
  }
}

/** routes に "METHOD url" または "url" (GET) で登録した結果を返す。未登録は 404。 */
function respond(msg: SentMessage): BgFetchResult {
  return routes[`${msg.method} ${msg.url}`] ?? routes[msg.url] ?? { ok: false, status: 404, text: "", data: null }
}

beforeEach(() => {
  routes = { "HEAD https://github.com/org/repo": ok() }
  sent = []
  vi.stubGlobal("chrome", {
    runtime: {
      lastError: undefined,
      sendMessage: (msg: SentMessage, cb: (r: BgFetchResult) => void) => {
        sent.push(msg)
        cb(respond(msg))
      },
    },
  })
  clearSessionRouteCache()
  clearDrawableServiceCaches()
  clearPrRefsCache()
})

afterEach(() => {
  vi.unstubAllGlobals()
  document.body.innerHTML = ""
})

const apiCalls = () => sent.filter((m) => m.url.startsWith("https://api.github.com/"))
const githubCalls = () => sent.filter((m) => m.url.startsWith("https://github.com/"))

// ─── buildWebTreeUrl ──────────────────────────────────────────────────────────

describe("buildWebTreeUrl", () => {
  it("ref とパスをセグメントごとにエンコードする", () => {
    expect(buildWebTreeUrl("org", "repo", "feature/a b", "app/src/main/res/"))
      .toBe("https://github.com/org/repo/tree/feature/a%20b/app/src/main/res")
  })

  it("パスが空ならルートを指す", () => {
    expect(buildWebTreeUrl("org", "repo", "main", "")).toBe("https://github.com/org/repo/tree/main")
  })

  it("# や ? を含む名前もエンコードする", () => {
    expect(buildWebTreeUrl("org", "repo", "fix#1", "dir?x")).toBe("https://github.com/org/repo/tree/fix%231/dir%3Fx")
  })
})

// ─── parseWebTreePayload ──────────────────────────────────────────────────────

describe("parseWebTreePayload", () => {
  it("一覧と ref 情報を取り出す", () => {
    const result = parseWebTreePayload(
      treeJson(
        [
          ["drawable", "res/drawable", "directory"],
          ["ic.xml", "res/ic.xml", "file"],
          ["link", "res/link", "symlink_file"],
        ],
        { refName: "main", refType: "branch", currentOid: SHA }
      )
    )
    expect(result).toEqual({
      items: [
        { name: "drawable", path: "res/drawable", type: "dir" },
        { name: "ic.xml", path: "res/ic.xml", type: "file" },
        { name: "link", path: "res/link", type: "other" },
      ],
      complete: true,
      refName: "main",
      refType: "branch",
      currentOid: SHA,
    })
  })

  it("totalCount より少なければ打ち切りとみなす", () => {
    const result = parseWebTreePayload(treeJson([["a.xml", "a.xml", "file"]], { totalCount: 1500 }))
    expect(result?.complete).toBe(false)
  })

  it("totalCount が無ければ complete にしない", () => {
    const result = parseWebTreePayload(treeJson([["a.xml", "a.xml", "file"]], { totalCount: null }))
    expect(result?.complete).toBe(false)
  })

  it("SHA 形式でない currentOid は null にする", () => {
    const result = parseWebTreePayload(treeJson([], { currentOid: "not-a-sha" }))
    expect(result?.currentOid).toBeNull()
  })

  it("想定外の形なら null を返す", () => {
    expect(parseWebTreePayload(null)).toBeNull()
    expect(parseWebTreePayload({})).toBeNull()
    expect(parseWebTreePayload({ payload: { blobRoute: {} } })).toBeNull()
    expect(parseWebTreePayload({ payload: { codeViewTreeRoute: { tree: {} } } })).toBeNull()
  })
})

// ─── Session fetch (background route) ────────────────────────────────────────

describe("fetchRawGithub", () => {
  it("background 経由で取得し、ヘッダーや Cookie の指定は送らない（background が URL から決める）", async () => {
    routes["https://github.com/org/repo/raw/main/a.xml"] = ok(null, "<vector/>")
    expect(await fetchRawGithub("org", "repo", "main", "a.xml")).toBe("<vector/>")
    const raw = sent.find((m) => m.url.endsWith("/raw/main/a.xml"))
    expect(raw).toEqual({ type: "FETCH_REQUEST", url: "https://github.com/org/repo/raw/main/a.xml", method: "GET" })
  })

  it("background で取得できれば経路確認の HEAD は送らない", async () => {
    routes["https://github.com/org/repo/raw/main/a.xml"] = ok(null, "a")
    routes["https://github.com/org/repo/raw/main/b.xml"] = ok(null, "b")
    await fetchRawGithub("org", "repo", "main", "a.xml")
    await fetchRawGithub("org", "repo", "main", "b.xml")
    expect(sent.filter((m) => m.url === "https://github.com/org/repo")).toEqual([])
  })

  it("失敗したときの経路確認はリポジトリごとに 1 回だけ行う", async () => {
    await Promise.all([
      fetchRawGithub("org", "repo", "main", "missing1.xml"),
      fetchRawGithub("org", "repo", "main", "missing2.xml"),
    ])
    await fetchRawGithub("org", "repo", "main", "missing3.xml")
    expect(sent.filter((m) => m.url === "https://github.com/org/repo").length).toBe(1)
  })
})

// ─── findDrawableInModule ─────────────────────────────────────────────────────

describe("findDrawableInModule (ログインセッション)", () => {
  const RES = "app/src/main/res"
  const treeUrl = (path: string) => `https://github.com/org/repo/tree/${SHA}/${path}`

  it("ツリー一覧で見つけた XML を raw から取得し、API は呼ばない", async () => {
    routes[treeUrl(RES)] = ok(treeJson([
      ["drawable", `${RES}/drawable`, "directory"],
      ["values", `${RES}/values`, "directory"],
    ]))
    routes[treeUrl(`${RES}/drawable`)] = ok(treeJson([["ic_a.xml", `${RES}/drawable/ic_a.xml`, "file"]]))
    routes[`https://github.com/org/repo/raw/${SHA}/${RES}/drawable/ic_a.xml`] = ok(null, "<vector/>")

    const result = await findDrawableInModule("org", "repo", SHA, `${RES}/`, "ic_a")

    expect(result).toEqual({ xml: "<vector/>", imageUrl: null })
    expect(apiCalls()).toEqual([])
    // すべて background の fetch ポリシーを通る GET / HEAD
    expect(githubCalls().every((m) => validateFetchRequest(m) !== null)).toBe(true)
    // values ディレクトリは列挙しない
    expect(sent.some((m) => m.url === treeUrl(`${RES}/values`))).toBe(false)
  })

  it("画像ファイルなら raw の URL を返す", async () => {
    routes[treeUrl(RES)] = ok(treeJson([["drawable-xxhdpi", `${RES}/drawable-xxhdpi`, "directory"]]))
    routes[treeUrl(`${RES}/drawable-xxhdpi`)] = ok(
      treeJson([["ic_b.png", `${RES}/drawable-xxhdpi/ic_b.png`, "file"]])
    )

    const result = await findDrawableInModule("org", "repo", SHA, `${RES}/`, "ic_b")

    expect(result).toEqual({
      xml: null,
      imageUrl: `https://github.com/org/repo/raw/${SHA}/${RES}/drawable-xxhdpi/ic_b.png`,
    })
  })

  it("一覧が全件そろって見つからなければ、API や HEAD 総当たりをせずに終える", async () => {
    routes[treeUrl(RES)] = ok(treeJson([["drawable", `${RES}/drawable`, "directory"]]))
    routes[treeUrl(`${RES}/drawable`)] = ok(treeJson([["other.xml", `${RES}/drawable/other.xml`, "file"]]))

    const result = await findDrawableInModule("org", "repo", SHA, `${RES}/`, "ic_missing")

    expect(result).toEqual({ xml: null, imageUrl: null })
    expect(apiCalls()).toEqual([])
    expect(sent.some((m) => m.method === "HEAD" && m.url.includes("/raw/"))).toBe(false)
  })

  it("一覧が打ち切られていれば API にフォールバックする", async () => {
    routes[treeUrl(RES)] = ok(treeJson([["drawable", `${RES}/drawable`, "directory"]]))
    routes[treeUrl(`${RES}/drawable`)] = ok(
      treeJson([["other.xml", `${RES}/drawable/other.xml`, "file"]], { totalCount: 1200 })
    )

    await findDrawableInModule("org", "repo", SHA, `${RES}/`, "ic_late")

    expect(apiCalls().length).toBeGreaterThan(0)
  })

  it("ツリー一覧が取れなければ API → HEAD 総当たりの順にフォールバックする", async () => {
    const pngUrl = `https://github.com/org/repo/raw/${SHA}/${RES}/drawable/ic_c.png`
    routes[`HEAD ${pngUrl}`] = ok()

    const result = await findDrawableInModule("org", "repo", SHA, `${RES}/`, "ic_c")

    expect(result).toEqual({ xml: null, imageUrl: pngUrl })
    expect(apiCalls().length).toBeGreaterThan(0)
    expect(sent.some((m) => m.method === "HEAD" && m.url === pngUrl)).toBe(true)
  })
})

// ─── resolvePrRefs ────────────────────────────────────────────────────────────

describe("resolvePrRefs (ログインセッション)", () => {
  function setBranchesInDom(base: string, head: string): void {
    document.body.innerHTML = `
      <span class="base-ref">${base}</span>
      <span class="head-ref">${head}</span>
    `
  }

  it("ツリー画面の refInfo からブランチの最新 SHA を取得する", async () => {
    setBranchesInDom("main", "feature/icon")
    routes["https://github.com/org/repo/tree/main"] = ok(
      treeJson([], { refName: "main", refType: "branch", currentOid: OTHER_SHA })
    )
    routes["https://github.com/org/repo/tree/feature/icon"] = ok(
      treeJson([], { refName: "feature/icon", refType: "branch", currentOid: SHA })
    )

    const refs = await resolvePrRefs("org", "repo", "1")

    expect(refs).toEqual({ base: "main", head: "feature/icon", baseSha: OTHER_SHA, headSha: SHA })
    expect(sent.some((m) => m.url.includes("/git/ref/heads/"))).toBe(false)
  })

  it("返ってきた ref 名が違えば採用せず Git Refs API にフォールバックする", async () => {
    setBranchesInDom("main", "feature/icon")
    // ブランチ feature/icon が消えていて、GitHub が "feature" ブランチ + "icon" パスと解釈したケース
    routes["https://github.com/org/repo/tree/feature/icon"] = ok(
      treeJson([], { refName: "feature", refType: "branch", currentOid: OTHER_SHA })
    )
    routes["https://api.github.com/repos/org/repo/git/ref/heads/feature/icon"] = ok({ object: { sha: SHA } })

    const refs = await resolvePrRefs("org", "repo", "2")

    expect(refs.headSha).toBe(SHA)
  })
})
