import type { PrRefs } from "../models/types"
import { clearSessionRouteCache, fetchGitHubApi, fetchWebTree } from "../repositories/GitHubApi"
import {
  extractPrOidsFromPage,
  findMergeCommitShaFromDom,
  isPrMergedInDom,
  readBranchLabelsFromDom,
} from "../repositories/PageDomReader"
import { clearDrawableServiceCaches } from "./DrawableService"

// ─── Private helpers ──────────────────────────────────────────────────────────

const SHA_RE = /^[0-9a-f]{40}$/

function asSha(value: unknown): string | null {
  return typeof value === "string" && SHA_RE.test(value) ? value : null
}

interface ApiPrRefs {
  base: string | null
  head: string | null
  baseSha: string | null
  headSha: string | null
  /** head が別リポジトリ（fork）にあるか */
  headIsFork: boolean
  merged: boolean | null
  mergeCommitSha: string | null
}

/**
 * ブランチの最新 HEAD コミット SHA を取得する。PR API が使えない場合の補助に使う。
 * まずログインセッションでツリー画面の JSON から取り、取れなければ Git Refs API を使う。
 */
async function fetchBranchHeadSha(org: string, repo: string, branchName: string): Promise<string | null> {
  return (await fetchBranchHeadShaViaWeb(org, repo, branchName)) ?? fetchBranchHeadShaViaApi(org, repo, branchName)
}

/**
 * ツリー画面の JSON (refInfo) からブランチの最新 HEAD コミット SHA を取得する。
 * ブランチ名にスラッシュを含む場合、GitHub が別のブランチ + パスと解釈することがあるため、
 * 返ってきた ref 名が一致するときだけ採用する。
 */
async function fetchBranchHeadShaViaWeb(org: string, repo: string, branchName: string): Promise<string | null> {
  try {
    const listing = await fetchWebTree(org, repo, branchName, "")
    if (!listing || listing.refType !== "branch" || listing.refName !== branchName) return null
    return listing.currentOid
  } catch {
    return null
  }
}

/**
 * Git Refs API でブランチの最新 HEAD コミット SHA を取得する。
 * Contents: Read-only の PAT でも動作する。
 */
async function fetchBranchHeadShaViaApi(org: string, repo: string, branchName: string): Promise<string | null> {
  const encodedBranch = branchName.split("/").map(encodeURIComponent).join("/")
  const result = await fetchGitHubApi(`/repos/${org}/${repo}/git/ref/heads/${encodedBranch}`)
  if (!result.ok) return null
  const object = (result.data as { object?: { sha?: unknown } } | null)?.object
  return asSha(object?.sha)
}

/**
 * Compare API で 2 つのコミットの merge base（共通祖先）を取得する。
 * GitHub の PR の差分は merge base と head の比較なので、Before はこのコミットの内容になる。
 */
async function fetchMergeBase(org: string, repo: string, base: string, head: string): Promise<string | null> {
  const result = await fetchGitHubApi(`/repos/${org}/${repo}/compare/${base}...${head}?per_page=1`)
  if (!result.ok) return null
  const mergeBase = (result.data as { merge_base_commit?: { sha?: unknown } } | null)?.merge_base_commit
  return asSha(mergeBase?.sha)
}

/**
 * GitHub Pulls API から PR の base/head ブランチ名・commit SHA・マージ状態を取得する。
 * PAT がなければ private リポジトリでは失敗する。
 */
async function fetchPrRefsFromApi(org: string, repo: string, prNumber: string): Promise<ApiPrRefs | null> {
  const result = await fetchGitHubApi(`/repos/${org}/${repo}/pulls/${prNumber}`)
  if (!result.ok || !result.data) return null

  const data = result.data as Record<string, unknown>
  const base = data.base as Record<string, unknown> | undefined
  const head = data.head as Record<string, unknown> | undefined
  const headRepo = head?.repo as { full_name?: unknown } | null | undefined
  const headRepoName = typeof headRepo?.full_name === "string" ? headRepo.full_name : null

  return {
    base: typeof base?.ref === "string" ? base.ref : null,
    head: typeof head?.ref === "string" ? head.ref : null,
    baseSha: asSha(base?.sha),
    headSha: asSha(head?.sha),
    // head.repo が null になるのは fork が削除された場合
    headIsFork: headRepoName === null || headRepoName.toLowerCase() !== `${org}/${repo}`.toLowerCase(),
    merged: typeof data.merged === "boolean" ? data.merged : typeof data.merged_at === "string" ? true : null,
    mergeCommitSha: asSha(data.merge_commit_sha),
  }
}

/**
 * head の表示名（"branch" または fork の "owner:branch"）を分解する。
 */
function parseHeadLabel(label: string | null, org: string): { branch: string | null; isFork: boolean } {
  if (!label) return { branch: null, isFork: false }
  const idx = label.indexOf(":")
  if (idx < 0) return { branch: label, isFork: false }
  const owner = label.slice(0, idx)
  return { branch: label.slice(idx + 1) || null, isFork: owner.toLowerCase() !== org.toLowerCase() }
}

/**
 * PR の base/head SHA を解決する内部実装。
 *
 * GitHub が表示している差分は「merge base（共通祖先）… head コミット」なので、
 * Before / After もその 2 点の内容にする。解決順序:
 *   1. ページ埋め込み JSON の diff 両端（GitHub が実際に表示している差分そのもの）
 *   2. head: Pulls API の head.sha → (マージ済みのみ) マージコミット → head ブランチの tip
 *   3. base: base の tip と head の merge base（Compare API）→ base の tip
 * base ブランチの現在の tip はマージ済み PR では変更を含んでしまうので、オープン中の PR でだけ使う。
 */
async function doResolvePrRefs(org: string, repo: string, prNumber: string): Promise<PrRefs> {
  const page = extractPrOidsFromPage(prNumber)
  const labels = readBranchLabelsFromDom(org, repo)

  if (page.baseOid && page.headOid) {
    const { branch, isFork } = parseHeadLabel(labels.head, org)
    return { base: labels.base, head: isFork ? null : branch, baseSha: page.baseOid, headSha: page.headOid }
  }

  const api = await fetchPrRefsFromApi(org, repo, prNumber)
  const merged = api?.merged ?? page.merged ?? isPrMergedInDom()
  const headLabel = parseHeadLabel(labels.head, org)
  const headIsFork = api ? api.headIsFork : headLabel.isFork
  const baseBranch = api?.base ?? labels.base
  // fork の head ブランチはこのリポジトリには存在しないので、ブランチ名では解決しない
  const headBranch = headIsFork ? null : (api?.head ?? headLabel.branch)

  // ── head ──
  // PR の head コミットはブランチ削除後も PR の ref として残るので、raw ファイルを取得できる
  let headSha = page.headOid ?? api?.headSha ?? null
  if (!headSha && merged === true) {
    headSha = page.mergeCommitOid ?? api?.mergeCommitSha ?? findMergeCommitShaFromDom(org, repo)
  }
  if (!headSha && headBranch) headSha = await fetchBranchHeadSha(org, repo, headBranch)

  // ── base ──
  let baseSha = page.baseOid
  if (!baseSha) {
    let baseTip = api?.baseSha ?? page.baseRefOid ?? null
    if (!baseTip && merged !== true && baseBranch) baseTip = await fetchBranchHeadSha(org, repo, baseBranch)
    const mergeBase = baseTip && headSha ? await fetchMergeBase(org, repo, baseTip, headSha) : null
    // merge base が head 自身になる（= base に取り込み済み）場合は差分が消えるので使わない
    baseSha = mergeBase && mergeBase !== headSha ? mergeBase : baseTip
  }

  return {
    // マージ済み PR の base ブランチは変更を含んでいるので、ブランチ名でのフォールバックはさせない
    base: merged === true ? null : baseBranch,
    head: headBranch,
    baseSha,
    headSha,
  }
}

// ─── Public API ───────────────────────────────────────────────────────────────

const prRefsCache = new Map<string, Promise<PrRefs>>()

/**
 * PR の base/head commit SHA を解決して返す。同一 PR への重複リクエストはキャッシュで抑制する。
 * どちらの SHA も解決できなかった結果はキャッシュせず、次の呼び出しで再試行する。
 */
export function resolvePrRefs(org: string, repo: string, prNumber: string): Promise<PrRefs> {
  const cacheKey = `${org}/${repo}/${prNumber}`
  const cached = prRefsCache.get(cacheKey)
  if (cached) return cached

  const promise = doResolvePrRefs(org, repo, prNumber).then(
    (refs) => {
      if (!refs.baseSha && !refs.headSha && prRefsCache.get(cacheKey) === promise) prRefsCache.delete(cacheKey)
      return refs
    },
    (err) => {
      if (prRefsCache.get(cacheKey) === promise) prRefsCache.delete(cacheKey)
      throw err
    }
  )
  prRefsCache.set(cacheKey, promise)
  return promise
}

/**
 * PR refs のキャッシュをクリアする。
 * key を指定すると該当 PR のみ、省略すると全キャッシュと DrawableService・セッション経路のキャッシュも合わせてクリアする。
 */
export function clearPrRefsCache(key?: string): void {
  if (key) {
    prRefsCache.delete(key)
  } else {
    prRefsCache.clear()
    clearDrawableServiceCaches()
    clearSessionRouteCache()
  }
}
