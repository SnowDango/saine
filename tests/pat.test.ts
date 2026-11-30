import { describe, it, expect } from "vitest"
import { findPatInText, isTokenResultPath, isTokenSettingsUrl, isValidPatFormat } from "~lib/pat"

// トークン形式の文字列は実行時に組み立てる (ソースにトークン風のリテラルを置かない)
const CLASSIC = "ghp_" + "a1B2".repeat(9)
const OAUTH = "gho_" + "Z9y8".repeat(10)
const APP = "ghs_" + "0".repeat(36)
const FINE_GRAINED = "github_pat_" + "11ABCDEFG0" + "a".repeat(12) + "_" + "Xy9".repeat(19) + "zz"

// ─── isValidPatFormat ─────────────────────────────────────────────────────────

describe("isValidPatFormat", () => {
  it("Classic token (ghp_) を受け付ける", () => {
    expect(isValidPatFormat(CLASSIC)).toBe(true)
  })

  it("gho_ / ghs_ トークンも受け付ける", () => {
    expect(isValidPatFormat(OAUTH)).toBe(true)
    expect(isValidPatFormat(APP)).toBe(true)
  })

  it("Fine-grained PAT (github_pat_) を受け付ける", () => {
    expect(FINE_GRAINED).toHaveLength(93)
    expect(isValidPatFormat(FINE_GRAINED)).toBe(true)
  })

  it("Fine-grained PAT は本体にアンダースコアを含んでよい", () => {
    expect(isValidPatFormat("github_pat_" + "a_b".repeat(10))).toBe(true)
  })

  it("短すぎるトークンは拒否する", () => {
    expect(isValidPatFormat("ghp_" + "a".repeat(35))).toBe(false)
    expect(isValidPatFormat("github_pat_" + "a".repeat(21))).toBe(false)
    expect(isValidPatFormat("github_pat_")).toBe(false)
  })

  it("未知のプレフィックスや不正な文字を含むトークンは拒否する", () => {
    expect(isValidPatFormat("ghx_" + "a".repeat(36))).toBe(false)
    expect(isValidPatFormat("ghp_" + "a".repeat(20) + "_" + "a".repeat(20))).toBe(false)
    expect(isValidPatFormat("github_pat_" + "a".repeat(30) + "-" + "a".repeat(30))).toBe(false)
    expect(isValidPatFormat("token " + CLASSIC)).toBe(false)
    expect(isValidPatFormat(FINE_GRAINED + " ")).toBe(false)
    expect(isValidPatFormat("")).toBe(false)
  })
})

// ─── findPatInText ────────────────────────────────────────────────────────────

describe("findPatInText", () => {
  it("テキスト中の Fine-grained PAT を見つける", () => {
    const text = `Make sure to copy your token now.\n${FINE_GRAINED}\nCopy`
    expect(findPatInText(text)).toBe(FINE_GRAINED)
  })

  it("テキスト中の Classic token を見つける", () => {
    expect(findPatInText(`token: ${CLASSIC} (copy)`)).toBe(CLASSIC)
  })

  it("トークンが無ければ null を返す", () => {
    expect(findPatInText("Personal access tokens (classic)")).toBeNull()
    expect(findPatInText("")).toBeNull()
  })

  it("単語の途中から始まる文字列はトークンとして扱わない", () => {
    expect(findPatInText("x" + CLASSIC)).toBeNull()
  })
})

// ─── isTokenSettingsUrl ───────────────────────────────────────────────────────

describe("isTokenSettingsUrl", () => {
  it("GitHub のトークン設定ページを検出する", () => {
    expect(isTokenSettingsUrl("https://github.com/settings/tokens")).toBe(true)
    expect(isTokenSettingsUrl("https://github.com/settings/tokens/new")).toBe(true)
    expect(isTokenSettingsUrl("https://github.com/settings/tokens/123")).toBe(true)
    expect(isTokenSettingsUrl("https://github.com/settings/tokens?type=beta")).toBe(true)
    expect(isTokenSettingsUrl("https://github.com/settings/personal-access-tokens/new")).toBe(true)
  })

  it("トークン設定ページ以外は false を返す", () => {
    expect(isTokenSettingsUrl("https://github.com/settings/profile")).toBe(false)
    expect(isTokenSettingsUrl("https://github.com/settings/tokensfoo")).toBe(false)
    expect(isTokenSettingsUrl("http://github.com/settings/tokens")).toBe(false)
    expect(isTokenSettingsUrl("https://github.com.evil.example/settings/tokens")).toBe(false)
    expect(isTokenSettingsUrl("https://evil.example/settings/tokens")).toBe(false)
    expect(isTokenSettingsUrl("not a url")).toBe(false)
    expect(isTokenSettingsUrl(undefined)).toBe(false)
  })
})

// ─── isTokenResultPath ────────────────────────────────────────────────────────

describe("isTokenResultPath", () => {
  it("トークン生成後のページを検出する", () => {
    expect(isTokenResultPath("/settings/tokens/123")).toBe(true)
    expect(isTokenResultPath("/settings/personal-access-tokens/456")).toBe(true)
  })

  it("作成ページや一覧ページは false を返す", () => {
    expect(isTokenResultPath("/settings/tokens/new")).toBe(false)
    expect(isTokenResultPath("/settings/tokens")).toBe(false)
  })
})
