// ─── DOM reading helpers ──────────────────────────────────────────────────────
//
// GitHub のページ DOM からデータを読み取るユーティリティ群。
// Controller が Model に渡すデータを DOM から抽出する役割を担う。

const SHA_RE = /^[0-9a-f]{40}$/

// ─── File container helpers ───────────────────────────────────────────────────

/**
 * ファイルコンテナ要素から diff 対象のファイルパスを取得する。
 * data-diff-anchor の aria-label → .file-header の data-path → blob リンクの順で探す。
 */
export function getFilePath(container: Element): string | null {
  if (container.hasAttribute("data-diff-anchor")) {
    const label = container.getAttribute("aria-label")
    const m = label?.match(/Diff for:\s*(.+)/)
    return m ? m[1].trim() : null
  }

  const header = container.querySelector<HTMLElement>(".file-header")
  if (header?.dataset.path) return header.dataset.path

  const viewLink = container.querySelector<HTMLAnchorElement>("a[href*='/blob/']")
  if (viewLink) {
    const m = viewLink.href.match(/\/blob\/[^/]+\/(.+)/)
    return m ? m[1] : null
  }
  return null
}

/**
 * ファイルコンテナ要素から diff 内容を含む HTMLElement を取得する。
 * data-diff-anchor コンテナ自身 → .js-file-content → .diff-table → table の順で探す。
 */
export function getDiffContent(container: Element): HTMLElement | null {
  if (container.hasAttribute("data-diff-anchor")) {
    return container as HTMLElement
  }
  return (
    container.querySelector<HTMLElement>(".js-file-content") ??
    container.querySelector<HTMLElement>(".diff-table") ??
    container.querySelector<HTMLElement>("table") ??
    null
  )
}

// ─── HEAD ref heuristic from DOM blob links ───────────────────────────────────

/**
 * コンテナ内の blob リンクから HEAD commit SHA を探す。
 * GitHub PR の "Files changed" ビューでは "View file" リンク
 * (/blob/{headCommitSHA}/{path}) がコンテナ内に存在する。
 * private リポジトリなど API が利用できない場合の fallback として使用する。
 */
export function findHeadShaFromContainer(container: Element, filePath: string | null): string | null {
  const blobLinks = container.querySelectorAll<HTMLAnchorElement>("a[href*='/blob/']")
  if (blobLinks.length === 0) {
    // リンクが0件の場合は data-* 属性や他の手がかりを探す
    const viewFileBtn = container.querySelector<HTMLAnchorElement>("a[data-hotkey], a[aria-label*='View']")
    if (viewFileBtn) {
      const href = viewFileBtn.getAttribute("href") ?? ""
      const blobIdx = href.indexOf("/blob/")
      if (blobIdx >= 0) {
        const afterBlob = href.slice(blobIdx + 6)
        const m = afterBlob.match(/^([0-9a-f]{7,40})\//)
        if (m?.[1] && m[1].length === 40) return m[1]
      }
    }
    return null
  }
  for (const a of blobLinks) {
    const href = a.getAttribute("href") ?? ""
    const blobIdx = href.indexOf("/blob/")
    if (blobIdx < 0) continue
    const afterBlob = href.slice(blobIdx + 6)

    if (filePath) {
      const suffix = "/" + filePath
      if (afterBlob.endsWith(suffix)) {
        const ref = afterBlob.slice(0, -suffix.length)
        if (SHA_RE.test(ref)) return ref
      }
      const encodedSuffix = "/" + filePath.split("/").map(encodeURIComponent).join("/")
      if (afterBlob.endsWith(encodedSuffix)) {
        const ref = afterBlob.slice(0, -encodedSuffix.length)
        if (SHA_RE.test(ref)) return ref
      }
    }
    const m = afterBlob.match(/^([0-9a-f]{40})\//)
    if (m?.[1]) return m[1]
  }
  return null
}

/**
 * PR のタイムライン DOM から マージコミット SHA を探す。
 * "merged commit {sha} into {branch}" という表示を含むマージイベントだけを見る。
 * PR がマージ済みとわかっている場合にだけ使うこと（オープン中の PR には該当がない）。
 */
export function findMergeCommitShaFromDom(org: string, repo: string): string | null {
  const commitPrefix = `/${org}/${repo}/commit/`

  for (const el of document.querySelectorAll<HTMLElement>(".TimelineItem, [data-testid*='merge']")) {
    const text = el.textContent ?? ""
    if (!/merged commit/i.test(text)) continue
    for (const a of el.querySelectorAll<HTMLAnchorElement>("a[href*='/commit/']")) {
      const href = a.getAttribute("href") ?? ""
      const idx = href.indexOf(commitPrefix)
      if (idx < 0) continue
      const sha = href.slice(idx + commitPrefix.length).split(/[/?#]/)[0]
      if (SHA_RE.test(sha)) return sha
    }
  }
  return null
}

/**
 * PR ヘッダーの状態ラベルからマージ済みかどうかを判定する。判定できなければ null を返す。
 */
export function isPrMergedInDom(): boolean | null {
  if (document.querySelector(".State--merged, [data-status='pullMerged'], .State[title='Status: Merged']")) {
    return true
  }
  if (document.querySelector(".State--open, .State--draft, .State--closed, [data-status='pullOpened'], [data-status='pullClosed'], [data-status='draft']")) {
    return false
  }
  return null
}

// ─── Branch labels ────────────────────────────────────────────────────────────

export interface BranchLabels {
  /** base ブランチ名 */
  base: string | null
  /** head ブランチの表示名。fork からの PR では "owner:branch" になる */
  head: string | null
}

function firstText(selectors: string[]): string | null {
  for (const sel of selectors) {
    for (const el of document.querySelectorAll<HTMLElement>(sel)) {
      const t = el.textContent?.trim()
      if (t && t.length < 300) return t
    }
  }
  return null
}

/**
 * PR ページの DOM から base / head ブランチの表示名を読む。
 * ヘッダーのブランチ表示 → compare リンクの順に探す。
 */
export function readBranchLabelsFromDom(org: string, repo: string): BranchLabels {
  let base = firstText([".base-ref .css-truncate-target", ".base-ref", "[data-testid='base-ref-name']"])
  let head = firstText([".head-ref .css-truncate-target", ".head-ref", "[data-testid='head-ref-name']"])
  if (base && head) return { base, head }

  const comparePrefix = `/${org}/${repo}/compare/`
  for (const a of document.querySelectorAll<HTMLAnchorElement>("a[href*='/compare/']")) {
    const href = a.getAttribute("href") ?? ""
    const idx = href.indexOf(comparePrefix)
    if (idx < 0) continue
    const compareSpec = href.slice(idx + comparePrefix.length).split("?")[0].split("#")[0]
    const dotsIdx = compareSpec.indexOf("...")
    if (dotsIdx < 0) continue
    const baseRaw = compareSpec.slice(0, dotsIdx)
    const headRaw = compareSpec.slice(dotsIdx + 3)
    if (!baseRaw || !headRaw) continue
    try {
      base ??= decodeURIComponent(baseRaw)
      head ??= decodeURIComponent(headRaw)
    } catch {
      continue
    }
    break
  }
  return { base, head }
}

// ─── Commit OID extraction from embedded page JSON ───────────────────────────

export interface PageOids {
  baseOid: string | null      // comparison の merge base (diff 計算用の共通祖先)
  headOid: string | null      // diff の head 側コミット
  mergeCommitOid: string | null
  baseRefOid: string | null   // pullRequest.baseRefOid: 実際の base ブランチ tip
  merged: boolean | null      // PR がマージ済みか（判定できなければ null）
}

function asSha(value: unknown): string | null {
  return typeof value === "string" && SHA_RE.test(value) ? value : null
}

/**
 * ページに埋め込まれた `application/json` スクリプトタグから PR の commit SHA を抽出する。
 * pullRequestsChangesRoute / pullRequestsFilesRoute / pullRequestsLayoutRoute の順で探す。
 * prNumber を指定すると、別の PR のデータ（SPA 遷移で残った古い埋め込み JSON など）は無視する。
 */
export function extractPrOidsFromPage(prNumber?: string): PageOids {
  let baseOid: string | null = null
  let headOid: string | null = null
  let mergeCommitOid: string | null = null
  let baseRefOid: string | null = null
  let merged: boolean | null = null

  const setDiffEnds = (b: unknown, h: unknown) => {
    const bs = asSha(b)
    const hs = asSha(h)
    if (bs && hs && !baseOid) {
      baseOid = bs
      headOid = hs
    }
  }

  for (const script of document.querySelectorAll<HTMLScriptElement>('script[type="application/json"]')) {
    try {
      const data = JSON.parse(script.textContent ?? "")
      const payload = data?.payload
      if (!payload) continue

      const changesRoute = payload.pullRequestsChangesRoute
      const filesRoute = payload.pullRequestsFilesRoute
      const layoutRoute = payload.pullRequestsLayoutRoute
      const pullRequests = [layoutRoute?.pullRequest, changesRoute?.pullRequest, filesRoute?.pullRequest].filter(
        (pr) => pr && typeof pr === "object"
      )

      // 別の PR のデータは使わない
      if (
        prNumber &&
        pullRequests.some((pr) => pr.number !== undefined && String(pr.number) !== prNumber)
      ) {
        continue
      }

      const changesDiff = changesRoute?.comparison?.fullDiff
      if (changesDiff) setDiffEnds(changesDiff.baseOid, changesDiff.headOid)

      const filesDiff = filesRoute?.comparison?.fullDiff
      if (filesDiff) setDiffEnds(filesDiff.baseOid, filesDiff.headOid)

      const pullRequest = layoutRoute?.pullRequest
      if (pullRequest?.comparison) setDiffEnds(pullRequest.comparison.baseOid, pullRequest.comparison.headOid)

      const firstDiff = changesRoute?.diffContents?.[0]
      if (firstDiff) setDiffEnds(firstDiff.oldCommitOid, firstDiff.newCommitOid)

      for (const pr of pullRequests) {
        baseRefOid ??= asSha(pr.baseRefOid ?? pr.baseRef?.target?.oid ?? pr.baseRef?.oid)

        if (!mergeCommitOid) {
          const mc = pr.mergeCommit ?? pr.mergedCommit
          mergeCommitOid = asSha(mc?.oid ?? mc?.sha ?? pr.mergeCommitSha ?? pr.merge_commit_sha)
        }

        if (merged === null) {
          if (typeof pr.state === "string") merged = pr.state.toUpperCase() === "MERGED"
          else if (typeof pr.merged === "boolean") merged = pr.merged
          else if (typeof pr.isMerged === "boolean") merged = pr.isMerged
          else if (typeof pr.mergedAt === "string") merged = true
        }
      }
    } catch { /* skip */ }
  }
  return { baseOid, headOid, mergeCommitOid, baseRefOid, merged }
}
