import { describe, expect, it } from "vitest"

import { isCaptureArmed, isTokenSettingsUrl, isValidPat, maskPat, PAT_IN_TEXT_RE } from "~lib/pat"

const CLASSIC = "ghp_" + "A".repeat(36)
const FINE_GRAINED = "github_pat_" + "B".repeat(22) + "_" + "C".repeat(59)

describe("isValidPat", () => {
  it("Classic token と Fine-grained token を受け付ける", () => {
    expect(isValidPat(CLASSIC)).toBe(true)
    expect(isValidPat("gho_" + "a".repeat(36))).toBe(true)
    expect(isValidPat(FINE_GRAINED)).toBe(true)
  })

  it("形式が違うものは拒否する", () => {
    expect(isValidPat("")).toBe(false)
    expect(isValidPat("ghp_short")).toBe(false)
    expect(isValidPat("github_pat_short")).toBe(false)
    expect(isValidPat("ghs_" + "a".repeat(36))).toBe(false)
    expect(isValidPat(CLASSIC + " ")).toBe(false)
  })
})

describe("maskPat", () => {
  it("接頭辞と末尾 4 文字だけを見せる", () => {
    const token = "ghp_" + "x".repeat(32) + "1234"
    expect(maskPat(token)).toBe("ghp_••••••••1234")
    expect(maskPat(FINE_GRAINED)).toBe("github_pat_••••••••CCCC")
    expect(maskPat(token)).not.toContain("xxxx")
  })
})

describe("PAT_IN_TEXT_RE", () => {
  it("テキスト中の Classic / Fine-grained token を見つける", () => {
    expect(`token: ${CLASSIC} copied`.match(PAT_IN_TEXT_RE)?.[0]).toBe(CLASSIC)
    expect(`token: ${FINE_GRAINED}`.match(PAT_IN_TEXT_RE)?.[0]).toBe(FINE_GRAINED)
    expect("no token here".match(PAT_IN_TEXT_RE)).toBeNull()
  })
})

describe("isCaptureArmed", () => {
  it("期限内だけ true を返す", () => {
    expect(isCaptureArmed(2000, 1000)).toBe(true)
    expect(isCaptureArmed(1000, 2000)).toBe(false)
    expect(isCaptureArmed(undefined, 1000)).toBe(false)
    expect(isCaptureArmed("2000", 1000)).toBe(false)
  })
})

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
