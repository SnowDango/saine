import { describe, expect, it } from "vitest"

import { buildRequestCredentials, buildRequestHeaders, validateFetchRequest } from "~lib/fetchPolicy"

describe("validateFetchRequest", () => {
  it("github.com / api.github.com への https の GET / HEAD を許可する", () => {
    expect(validateFetchRequest({ url: "https://github.com/o/r/raw/main/a.xml" })?.method).toBe("GET")
    expect(validateFetchRequest({ url: "https://github.com/o/r/raw/main/a.xml", method: "HEAD" })?.method).toBe("HEAD")
    expect(validateFetchRequest({ url: "https://api.github.com/repos/o/r/pulls/1" })?.url.hostname).toBe(
      "api.github.com"
    )
  })

  it("許可していないホストは拒否する", () => {
    expect(validateFetchRequest({ url: "https://example.com/" })).toBeNull()
    expect(validateFetchRequest({ url: "https://github.com.evil.example/" })).toBeNull()
    expect(validateFetchRequest({ url: "https://evil.example/?https://github.com/" })).toBeNull()
    expect(validateFetchRequest({ url: "https://gist.github.com/" })).toBeNull()
  })

  it("https 以外・認証情報やポート付きの URL は拒否する", () => {
    expect(validateFetchRequest({ url: "http://github.com/" })).toBeNull()
    expect(validateFetchRequest({ url: "https://user:pass@github.com/" })).toBeNull()
    expect(validateFetchRequest({ url: "https://github.com:8443/" })).toBeNull()
    expect(validateFetchRequest({ url: "not a url" })).toBeNull()
  })

  it("GET / HEAD 以外のメソッドや不正なメッセージは拒否する", () => {
    expect(validateFetchRequest({ url: "https://api.github.com/x", method: "POST" })).toBeNull()
    expect(validateFetchRequest({ url: "https://api.github.com/x", method: "DELETE" })).toBeNull()
    expect(validateFetchRequest({ url: 1 })).toBeNull()
    expect(validateFetchRequest(null)).toBeNull()
  })
})

describe("buildRequestHeaders", () => {
  it("api.github.com にだけ PAT を付与する", () => {
    expect(buildRequestHeaders(new URL("https://api.github.com/repos/o/r"), "ghp_x")).toEqual({
      Accept: "application/vnd.github+json",
      Authorization: "Bearer ghp_x",
    })
    expect(buildRequestHeaders(new URL("https://github.com/o/r/raw/main/a.xml"), "ghp_x")).toEqual({})
  })

  it("github.com のツリー画面にだけ Accept: application/json を付け、PAT は付けない", () => {
    expect(buildRequestHeaders(new URL("https://github.com/o/r/tree/main/app/src"), "ghp_x")).toEqual({
      Accept: "application/json",
    })
    expect(buildRequestHeaders(new URL("https://github.com/o/r/tree/main"), "ghp_x")).toEqual({
      Accept: "application/json",
    })
    expect(buildRequestHeaders(new URL("https://github.com/o/r"), "ghp_x")).toEqual({})
    expect(buildRequestHeaders(new URL("https://github.com/o/r/blob/main/tree/a.xml"), "ghp_x")).toEqual({})
    expect(buildRequestHeaders(new URL("https://github.com/o/r/treehouse"), "ghp_x")).toEqual({})
  })

  it("PAT がなければ Authorization を付けない", () => {
    expect(buildRequestHeaders(new URL("https://api.github.com/repos/o/r"), null)).toEqual({
      Accept: "application/vnd.github+json",
    })
  })
})

describe("buildRequestCredentials", () => {
  it("github.com にはログインセッションの Cookie を送り、api.github.com には送らない", () => {
    expect(buildRequestCredentials(new URL("https://github.com/o/r/raw/main/a.xml"))).toBe("include")
    expect(buildRequestCredentials(new URL("https://api.github.com/repos/o/r"))).toBe("omit")
  })
})
