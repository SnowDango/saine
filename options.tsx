import { useEffect, useState } from "react"

import { t } from "~lib/i18n"
import { isValidPat, maskPat, PAT_CAPTURE_KEY, PAT_CAPTURE_WINDOW_MS, PAT_STORAGE_KEY } from "~lib/pat"

const CLASSIC_PAT_CREATE_URL = "https://github.com/settings/tokens/new"
const FINE_GRAINED_PAT_CREATE_URL = "https://github.com/settings/personal-access-tokens/new"

// ─── Types ────────────────────────────────────────────────────────────────────

type Status = "loading" | "connected" | "disconnected"

// ─── Styles ──────────────────────────────────────────────────────────────────

const s = {
  page: {
    fontFamily: "-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif",
    maxWidth: 600,
    margin: "0 auto",
    padding: "32px 24px",
    color: "#24292f",
    fontSize: 14,
    lineHeight: 1.5,
  } as React.CSSProperties,
  h1: { fontSize: 20, fontWeight: 700, marginBottom: 8 } as React.CSSProperties,
  lead: { color: "#656d76", marginBottom: 28, fontSize: 13 } as React.CSSProperties,
  card: {
    border: "1px solid #d0d7de",
    borderRadius: 8,
    padding: "20px 24px",
    marginBottom: 20,
  } as React.CSSProperties,
  h2: { fontSize: 15, fontWeight: 600, marginBottom: 6, marginTop: 0 } as React.CSSProperties,
  sub: { color: "#656d76", fontSize: 13, marginBottom: 16 } as React.CSSProperties,
  badgeGreen: {
    display: "flex",
    alignItems: "center",
    gap: 8,
    padding: "10px 14px",
    background: "#dafbe1",
    border: "1px solid #82cfaa",
    borderRadius: 6,
    marginBottom: 14,
    fontSize: 13,
  } as React.CSSProperties,
  badgeYellow: {
    padding: "10px 14px",
    background: "#fff8c5",
    border: "1px solid #d4a017",
    borderRadius: 6,
    marginBottom: 16,
    fontSize: 13,
    color: "#633c01",
  } as React.CSSProperties,
  btnPrimary: {
    fontSize: 13,
    padding: "8px 16px",
    borderRadius: 6,
    border: "1px solid #6e40c9",
    background: "#6e40c9",
    color: "#fff",
    cursor: "pointer",
    fontWeight: 600,
  } as React.CSSProperties,
  btnSecondary: {
    fontSize: 13,
    padding: "8px 16px",
    borderRadius: 6,
    border: "1px solid #6e40c9",
    background: "#fff",
    color: "#6e40c9",
    cursor: "pointer",
    fontWeight: 600,
  } as React.CSSProperties,
  btnDanger: {
    fontSize: 13,
    padding: "6px 12px",
    borderRadius: 6,
    border: "1px solid #d0d7de",
    background: "#fff",
    cursor: "pointer",
    color: "#cf222e",
  } as React.CSSProperties,
  guideCard: {
    border: "1px solid #d0d7de",
    borderRadius: 8,
    padding: "20px 24px",
    background: "#f6f8fa",
  } as React.CSSProperties,
  permBox: {
    margin: "6px 0 0",
    padding: "10px 12px",
    background: "#f6f1ff",
    border: "1px solid #d2b4f5",
    borderRadius: 6,
    fontSize: 12,
  } as React.CSSProperties,
  badge: (bg: string) => ({
    display: "inline-block",
    padding: "1px 6px",
    borderRadius: 4,
    background: bg,
    color: "#fff",
    fontSize: 11,
    fontWeight: 600,
    marginLeft: 4,
  } as React.CSSProperties),
  code: {
    background: "#f6f8fa",
    border: "1px solid #d0d7de",
    borderRadius: 4,
    padding: "1px 6px",
    fontSize: 11,
    fontFamily: "ui-monospace,SFMono-Regular,monospace",
  } as React.CSSProperties,
}

// ─── Component ────────────────────────────────────────────────────────────────

function ManualPatForm() {
  const [manualPat, setManualPat] = useState<string>("")
  const [manualError, setManualError] = useState<string>("")

  const savePat = () => {
    const trimmed = manualPat.trim()
    if (!trimmed) {
      setManualError(t("patErrorEmpty"))
      return
    }
    if (!isValidPat(trimmed)) {
      setManualError(t("patErrorFormat"))
      return
    }
    setManualError("")
    chrome.storage.local.set({ [PAT_STORAGE_KEY]: trimmed })
    setManualPat("")
  }

  return (
    <div style={{ marginTop: 16, paddingTop: 16, borderTop: "1px solid #d0d7de" }}>
      <p style={{ margin: "0 0 8px", fontSize: 13, color: "#24292f", fontWeight: 600 }}>
        {t("patManualTitle")}
      </p>
      <p style={{ margin: "0 0 10px", fontSize: 12, color: "#656d76" }}>{t("patManualDescription")}</p>
      <div style={{ display: "flex", gap: 8 }}>
        <input
          type="password"
          value={manualPat}
          onChange={(e) => {
            setManualPat(e.target.value)
            setManualError("")
          }}
          onKeyDown={(e) => e.key === "Enter" && savePat()}
          placeholder="ghp_... / github_pat_..."
          style={{
            flex: 1,
            fontSize: 13,
            padding: "7px 10px",
            borderRadius: 6,
            border: manualError ? "1px solid #cf222e" : "1px solid #d0d7de",
            fontFamily: "ui-monospace, SFMono-Regular, monospace",
            outline: "none",
          }}
        />
        <button style={s.btnPrimary} onClick={savePat}>
          {t("patSave")}
        </button>
      </div>
      {manualError && <p style={{ margin: "6px 0 0", fontSize: 12, color: "#cf222e" }}>{manualError}</p>}
    </div>
  )
}

export default function OptionsPage() {
  const [status, setStatus] = useState<Status>("loading")
  const [maskedPat, setMaskedPat] = useState<string>("")

  useEffect(() => {
    const apply = (pat: unknown) => {
      if (typeof pat === "string" && pat) {
        setMaskedPat(maskPat(pat))
        setStatus("connected")
      } else {
        setMaskedPat("")
        setStatus("disconnected")
      }
    }

    chrome.storage.local.get(PAT_STORAGE_KEY, (result) => apply(result[PAT_STORAGE_KEY]))

    const listener = (changes: Record<string, chrome.storage.StorageChange>) => {
      if (PAT_STORAGE_KEY in changes) apply(changes[PAT_STORAGE_KEY].newValue)
    }
    chrome.storage.onChanged.addListener(listener)
    return () => chrome.storage.onChanged.removeListener(listener)
  }, [])

  /**
   * トークン作成ページを開く。開く前に自動取得を一定時間だけ有効にする。
   * 有効な間に GitHub で生成したトークンだけが pat-capture によって保存される。
   */
  const openPatCreation = async (url: string) => {
    await chrome.storage.local.set({ [PAT_CAPTURE_KEY]: Date.now() + PAT_CAPTURE_WINDOW_MS })
    chrome.tabs.create({ url })
  }

  const disconnect = () => {
    chrome.storage.local.remove(PAT_STORAGE_KEY)
  }

  if (status === "loading") {
    return <div style={s.page}>{t("loading")}</div>
  }

  const createButtons = (
    <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
      <button style={s.btnPrimary} onClick={() => openPatCreation(FINE_GRAINED_PAT_CREATE_URL)}>
        {t("patCreateFineGrained")}
      </button>
      <button style={s.btnSecondary} onClick={() => openPatCreation(CLASSIC_PAT_CREATE_URL)}>
        {t("patCreateClassic")}
      </button>
    </div>
  )

  return (
    <div style={s.page}>
      <h1 style={s.h1}>{t("optionsTitle")}</h1>
      <p style={s.lead}>{t("optionsLead")}</p>

      {/* ── PAT status card ── */}
      <div style={s.card}>
        <h2 style={s.h2}>GitHub Personal Access Token</h2>
        <p style={s.sub}>{t("patCardDescription")}</p>

        {status === "connected" ? (
          <>
            <div style={s.badgeGreen}>
              <span style={{ color: "#1a7f37", fontWeight: 700 }}>{t("patConnected")}</span>
              <code style={{ ...s.code, marginLeft: "auto" }}>{maskedPat}</code>
            </div>
            <button style={s.btnDanger} onClick={disconnect}>
              {t("patDelete")}
            </button>
            <p style={{ margin: "16px 0 8px", fontSize: 13, fontWeight: 600 }}>{t("patReplaceTitle")}</p>
            {createButtons}
          </>
        ) : (
          <>
            <div style={s.badgeYellow}>{t("patNotConnected")}</div>
            {createButtons}
          </>
        )}
        <p style={{ margin: "8px 0 0", fontSize: 12, color: "#656d76" }}>{t("patCaptureNote")}</p>
        <ManualPatForm />
      </div>

      {/* ── Setup guide ── */}
      <div style={s.guideCard}>
        <h2 style={s.h2}>{t("guideTitle")}</h2>
        <div style={s.permBox}>
          <div style={{ color: "#6e40c9", fontWeight: 700, marginBottom: 4 }}>{t("guideFineGrainedTitle")}</div>
          <div style={{ color: "#24292f" }}>{t("guideFineGrainedBody")}</div>
        </div>
        <div style={{ ...s.permBox, marginTop: 12 }}>
          <div style={{ color: "#6e40c9", fontWeight: 700, marginBottom: 4 }}>
            {t("guideClassicTitle")}
            <span style={s.badge("#1a7f37")}>repo</span>
          </div>
          <div style={{ color: "#24292f" }}>{t("guideClassicBody")}</div>
        </div>
        <p style={{ margin: "12px 0 0", fontSize: 12, color: "#656d76" }}>{t("guideSso")}</p>
      </div>
    </div>
  )
}
