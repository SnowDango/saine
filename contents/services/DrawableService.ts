import {
  bgFetch,
  fetchRawGithub,
  fetchWebTree,
  getStoredPat,
  headRawGithub,
} from "../repositories/GitHubApi"
import type { WebTreeItem, WebTreeListing } from "../repositories/GitHubApi"

// ─── Drawable XML detection ───────────────────────────────────────────────────

const DRAWABLE_RE = /drawable/i

/**
 * ファイルパスが drawable ディレクトリ配下の .xml ファイルかどうかを判定する。
 */
export function isDrawableXml(path: string): boolean {
  return path.endsWith(".xml") && DRAWABLE_RE.test(path)
}

// ─── Android selector helpers ─────────────────────────────────────────────────

/**
 * XML 文字列が Android の `<selector>` リソースかどうかを判定する。
 */
export function isAndroidSelector(xml: string): boolean {
  return /<selector[\s>]/i.test(xml) && /android:/i.test(xml)
}

export interface ParsedSelectorItem {
  drawableName: string
  stateLabel: string
}

/**
 * `<item>` タグの属性文字列から状態ラベルを生成する。
 * 例: `android:state_pressed="true"` → `"pressed"`、なければ `"default"`。
 */
function inferSelectorStateLabel(attrs: string): string {
  const states: string[] = []
  const stateRe = /android:(state_\w+)="(true|false)"/g
  let m: RegExpExecArray | null
  while ((m = stateRe.exec(attrs)) !== null) {
    const name = m[1].replace("state_", "")
    states.push(m[2] === "true" ? name : `!${name}`)
  }
  return states.length > 0 ? states.join(", ") : "default"
}

/**
 * Android Selector XML を解析して、各 `<item>` の drawable 名と状態ラベルの一覧を返す。
 */
export function parseSelectorItems(xml: string): ParsedSelectorItem[] {
  const items: ParsedSelectorItem[] = []
  const itemRe = /<item([^>]*?)(?:\/?>)/gs
  let m: RegExpExecArray | null
  while ((m = itemRe.exec(xml)) !== null) {
    const attrs = m[1]
    const drawableMatch = attrs.match(/android:drawable="@drawable\/([^"]+)"/)
    if (!drawableMatch) continue
    items.push({
      drawableName: drawableMatch[1],
      stateLabel: inferSelectorStateLabel(attrs),
    })
  }
  return items
}

/**
 * ファイルパスから `src/main/res/` までのプレフィックスを抽出する。
 * 例: "app/src/main/res/drawable/foo.xml" → "app/src/main/res/"
 * 見つからない場合はファイルが属するディレクトリを返す。
 */
export function extractModuleResPrefix(filePath: string): string {
  const drawableMatch = filePath.match(/^(.*\/)drawable[^/]*\/[^/]+$/)
  if (drawableMatch) return drawableMatch[1]

  const resMatch = filePath.match(/^(.*\/src\/main\/res[^/]*\/)/)
  if (resMatch) return resMatch[1]

  const lastSlash = filePath.lastIndexOf("/")
  return lastSlash >= 0 ? filePath.slice(0, lastSlash + 1) : ""
}

// ─── GitHub Web tree (ログインセッション) ─────────────────────────────────────

const webTreeCache = new Map<string, Promise<WebTreeListing | null>>()

/**
 * ツリー画面の JSON でディレクトリ一覧を取得してキャッシュする。
 * ログインセッションで取得するため PAT は不要。
 */
function fetchWebTreeCached(
  org: string,
  repo: string,
  ref: string,
  dirPath: string
): Promise<WebTreeListing | null> {
  const key = `${org}/${repo}/${ref}/${dirPath}`
  if (!webTreeCache.has(key)) {
    webTreeCache.set(key, fetchWebTree(org, repo, ref, dirPath).catch(() => null))
  }
  return webTreeCache.get(key)!
}

/**
 * ファイル名から拡張子を除いた部分を返す。
 */
function baseName(fileName: string): string {
  const dot = fileName.lastIndexOf(".")
  return dot >= 0 ? fileName.slice(0, dot) : fileName
}

type WebLookup =
  | { status: "found"; file: WebTreeItem }
  | { status: "not-found" }
  | { status: "unknown" }

/**
 * ツリー画面の JSON を使って drawable ファイルを検索する。
 * resPrefix 直下の drawable* ディレクトリを列挙し、その中から drawableName を探す。
 * 一覧がすべて取れたうえで見つからなければ "not-found"、
 * 取得失敗や打ち切りで判断できなければ "unknown" を返す。
 */
async function findDrawableViaWebTree(
  org: string,
  repo: string,
  ref: string,
  resPrefix: string,
  drawableName: string
): Promise<WebLookup> {
  const prefixPath = resPrefix.replace(/\/$/, "")
  const root = await fetchWebTreeCached(org, repo, ref, prefixPath)
  if (!root) return { status: "unknown" }

  const drawableDirs = root.items.filter((item) => item.type === "dir" && /^drawable/i.test(item.name))
  const listings = await Promise.all(
    drawableDirs.map((dir) => fetchWebTreeCached(org, repo, ref, dir.path))
  )

  for (const listing of listings) {
    const file = listing?.items.find((f) => f.type === "file" && baseName(f.name) === drawableName)
    if (file) return { status: "found", file }
  }

  const allComplete = root.complete && listings.every((l) => l !== null && l.complete)
  return allComplete ? { status: "not-found" } : { status: "unknown" }
}

// ─── GitHub Contents API ──────────────────────────────────────────────────────

interface GHContentItem {
  name: string
  path: string
  type: "file" | "dir" | "symlink" | "submodule"
}

// キャッシュキーに認証状態を含めることで PAT の有無による結果の混在を防ぐ
const contentsListCache = new Map<string, Promise<GHContentItem[] | null>>()

/**
 * GitHub Contents API でディレクトリ内のファイル一覧を取得してキャッシュする。
 * PAT の有無をキャッシュキーに含めることで認証状態の混在を防ぐ。
 */
function fetchContentsList(
  org: string,
  repo: string,
  ref: string,
  dirPath: string,
  pat: string | null
): Promise<GHContentItem[] | null> {
  const key = `${org}/${repo}/${ref}/${dirPath}:${pat ? "auth" : "noauth"}`
  if (!contentsListCache.has(key)) {
    contentsListCache.set(key, (async () => {
      const headers: Record<string, string> = { Accept: "application/vnd.github.v3+json" }
      if (pat) headers["Authorization"] = `Bearer ${pat}`
      try {
        const result = await bgFetch(
          `https://api.github.com/repos/${org}/${repo}/contents/${dirPath}?ref=${encodeURIComponent(ref)}`,
          { headers }
        )
        if (!result.ok || !result.data) return null
        return result.data as GHContentItem[]
      } catch {
        return null
      }
    })())
  }
  return contentsListCache.get(key)!
}

// ─── Git Trees API ────────────────────────────────────────────────────────────

/**
 * Git Trees API でコミット SHA 時点の drawable 関連パスをすべて取得してキャッシュ。
 * 同一 SHA に対する複数 drawable 検索でキャッシュを再利用するため、
 * Contents API が使えない環境でも HEAD 総当たりより大幅に少ないリクエストで済む。
 */
const gitTreeCache = new Map<string, Promise<string[] | null>>()

/**
 * Git Trees API でコミット SHA 時点のリポジトリ全ファイルツリーを取得し、
 * drawable 関連パスのみフィルタしてキャッシュする。
 * 同一 SHA への複数 drawable 検索でキャッシュを再利用できるため、
 * HEAD 総当たりより大幅にリクエスト数を削減できる。
 */
function fetchGitTreePaths(
  org: string,
  repo: string,
  sha: string,
  pat: string | null
): Promise<string[] | null> {
  const cacheKey = `${org}/${repo}/${sha}`
  if (!gitTreeCache.has(cacheKey)) {
    gitTreeCache.set(cacheKey, (async () => {
      try {
        const headers: Record<string, string> = { Accept: "application/vnd.github.v3+json" }
        if (pat) headers["Authorization"] = `Bearer ${pat}`
        const result = await bgFetch(
          `https://api.github.com/repos/${org}/${repo}/git/trees/${sha}?recursive=1`,
          { headers }
        )
        if (!result.ok || !result.data) return null
        const data = result.data as { truncated?: boolean; tree?: Array<{ path: string; type: string }> }
        if (data.truncated) return null
        const items = data.tree ?? []
        return items
          .filter((i) => i.type === "blob" && /\/drawable/i.test(i.path))
          .map((i) => i.path)
      } catch {
        return null
      }
    })())
  }
  return gitTreeCache.get(cacheKey)!
}

// ─── HEAD リクエスト総当たり (ログインセッション使用の最終フォールバック) ──────

const XML_DIR_VARIANTS = ["drawable", "drawable-v21", "drawable-v24", "drawable-night"]
const IMAGE_DIR_VARIANTS = ["drawable", "drawable-night", "drawable-hdpi", "drawable-xhdpi", "drawable-xxhdpi", "drawable-xxxhdpi"]
const IMAGE_EXTENSIONS = ["png", "jpg", "jpeg", "webp"]

/**
 * HEAD リクエストで URL の存在確認をする。存在すれば URL を、なければ null を返す。
 */
async function checkHead(org: string, repo: string, url: string): Promise<string | null> {
  return (await headRawGithub(org, repo, url)) ? url : null
}

type DrawableCandidate = { url: string; isXml: boolean }

/**
 * 候補 URL を並行して HEAD チェックし、最初に存在が確認できた候補を返す。
 */
async function findFirstCandidate(
  org: string,
  repo: string,
  candidates: DrawableCandidate[]
): Promise<DrawableCandidate | null> {
  const results = await Promise.all(
    candidates.map(async (c) => {
      const found = await checkHead(org, repo, c.url)
      return found !== null ? c : null
    })
  )
  return results.find((r) => r !== null) ?? null
}

/**
 * 同一 resPrefix+ref で最初に成功したディレクトリ・拡張子をキャッシュ。
 * key: `${org}/${repo}/${ref}/${resPrefix}`
 */
interface DrawableDirHint { dir: string; ext: string }
const drawableDirHintCache = new Map<string, DrawableDirHint>()

/**
 * 成功した drawable ディレクトリと拡張子を hint キャッシュに保存する。
 * 次回以降の検索で同じディレクトリを優先して試すことで HEAD リクエスト数を削減する。
 */
function saveHint(key: string, dir: string, foundUrl: string): void {
  const ext = foundUrl.split(".").pop() ?? "xml"
  drawableDirHintCache.set(key, { dir, ext })
}

// ─── Public API ───────────────────────────────────────────────────────────────

export interface DrawableResult {
  xml: string | null
  imageUrl: string | null
}

/**
 * GitHub Contents API を使って drawable ファイルを検索する。
 * resPrefix 配下のディレクトリ一覧を取得し、drawable* ディレクトリ内でファイルを特定する。
 * PAT がなければ private リポジトリでは失敗する。
 */
async function findDrawableViaContentsApi(
  org: string,
  repo: string,
  ref: string,
  resPrefix: string,
  drawableName: string,
  pat: string | null
): Promise<DrawableResult | null> {
  const prefixPath = resPrefix.replace(/\/$/, "")

  const items = await fetchContentsList(org, repo, ref, prefixPath, pat)
  if (!items) return null

  const drawableDirs = items.filter((item) => item.type === "dir" && /^drawable/i.test(item.name))
  if (drawableDirs.length === 0) return null

  const fileResults = await Promise.all(
    drawableDirs.map(async (dir) => {
      const files = await fetchContentsList(org, repo, ref, dir.path, pat)
      if (!files) return null
      return (
        files.find((f) => {
          if (f.type !== "file") return false
          const dot = f.name.lastIndexOf(".")
          return (dot >= 0 ? f.name.slice(0, dot) : f.name) === drawableName
        }) ?? null
      )
    })
  )

  const found = fileResults.find((r) => r !== null)
  if (!found) return null

  if (found.name.endsWith(".xml")) {
    const xml = await fetchRawGithub(org, repo, ref, found.path)
    return { xml, imageUrl: null }
  }
  return { xml: null, imageUrl: `https://github.com/${org}/${repo}/raw/${ref}/${found.path}` }
}

/**
 * Git Trees API を使って drawable ファイルを検索する。
 * コミット SHA 時点のツリー全体を一度取得してキャッシュし、パスマッチで特定する。
 * Contents API より少ないリクエスト数で済むが、ツリーが truncated の場合は失敗する。
 */
async function findDrawableViaGitTree(
  org: string,
  repo: string,
  ref: string,
  resPrefix: string,
  drawableName: string,
  pat: string | null
): Promise<DrawableResult | null> {
  const paths = await fetchGitTreePaths(org, repo, ref, pat)
  if (!paths) return null

  const resPrefixNorm = resPrefix.replace(/\/$/, "")
  const prefix = resPrefixNorm + "/"

  for (const filePath of paths) {
    if (!filePath.startsWith(prefix)) continue
    const rest = filePath.slice(prefix.length)
    const slashIdx = rest.indexOf("/")
    if (slashIdx < 0) continue
    const dir = rest.slice(0, slashIdx)
    const filename = rest.slice(slashIdx + 1)
    if (!dir || filename.includes("/")) continue
    if (!/^drawable/i.test(dir)) continue
    const dot = filename.lastIndexOf(".")
    const name = dot >= 0 ? filename.slice(0, dot) : filename
    if (name !== drawableName) continue

    if (filename.endsWith(".xml")) {
      const xml = await fetchRawGithub(org, repo, ref, filePath)
      return { xml, imageUrl: null }
    }
    return { xml: null, imageUrl: `https://github.com/${org}/${repo}/raw/${ref}/${filePath}` }
  }
  return null
}

/**
 * HEAD リクエストの総当たりで drawable ファイルを検索する。
 * ログインセッションでアクセスするため SAML SSO 環境や PAT 未設定でも動作する。
 * drawableDirHintCache を使って前回成功したディレクトリを優先的に試す。
 */
async function findDrawableViaHeadRequests(
  org: string,
  repo: string,
  ref: string,
  resPrefix: string,
  drawableName: string
): Promise<DrawableResult> {
  const base = `https://github.com/${org}/${repo}/raw/${ref}/${resPrefix}`
  const hintKey = `${org}/${repo}/${ref}/${resPrefix}`

  const hint = drawableDirHintCache.get(hintKey)
  if (hint) {
    const url = `${base}${hint.dir}/${drawableName}.${hint.ext}`
    if (await checkHead(org, repo, url)) {
      if (hint.ext === "xml") {
        const xml = await fetchRawGithub(org, repo, ref, `${resPrefix}${hint.dir}/${drawableName}.xml`)
        return { xml, imageUrl: null }
      }
      return { xml: null, imageUrl: url }
    }
    drawableDirHintCache.delete(hintKey)
  }

  const phase1: DrawableCandidate[] = [
    { url: `${base}drawable/${drawableName}.xml`, isXml: true },
    ...IMAGE_EXTENSIONS.map((ext) => ({ url: `${base}drawable/${drawableName}.${ext}`, isXml: false })),
  ]
  const found1 = await findFirstCandidate(org, repo, phase1)
  if (found1) {
    saveHint(hintKey, "drawable", found1.url)
    if (!found1.isXml) return { xml: null, imageUrl: found1.url }
    const xml = await fetchRawGithub(org, repo, ref, `${resPrefix}drawable/${drawableName}.xml`)
    return { xml, imageUrl: null }
  }

  const phase2: DrawableCandidate[] = [
    ...XML_DIR_VARIANTS.slice(1).map((dir) => ({ url: `${base}${dir}/${drawableName}.xml`, isXml: true })),
    ...IMAGE_DIR_VARIANTS.slice(1).flatMap((dir) =>
      IMAGE_EXTENSIONS.map((ext) => ({ url: `${base}${dir}/${drawableName}.${ext}`, isXml: false }))
    ),
  ]
  const found2 = await findFirstCandidate(org, repo, phase2)
  if (!found2) return { xml: null, imageUrl: null }

  const rawBase = `https://github.com/${org}/${repo}/raw/${ref}/${resPrefix}`
  const relativePath = found2.url.slice(rawBase.length)
  const dir = relativePath.split("/")[0]
  saveHint(hintKey, dir, found2.url)

  if (!found2.isXml) return { xml: null, imageUrl: found2.url }
  const rawPrefix = `https://github.com/${org}/${repo}/raw/${ref}/`
  const path = found2.url.slice(rawPrefix.length)
  const xml = await fetchRawGithub(org, repo, ref, path)
  return { xml, imageUrl: null }
}

/**
 * モジュール内の drawable ファイルを検索する。
 *
 * 解決順序:
 *   1. Web tree        : ログインセッション使用、ツリー画面の JSON でディレクトリ一覧 → ファイル特定
 *                        一覧が全件取れて見つからなければ、ここで「なし」と確定して終える
 *   2. Contents API    : PAT (任意) 使用、ディレクトリ一覧 → ファイル特定
 *   3. Git Trees API   : PAT (任意) 使用、SHA 全体を 1 回取得 → キャッシュから特定
 *   4. HEAD requests   : ログインセッション使用、パスを総当たり (dir hint cache で最適化済み)
 */
export async function findDrawableInModule(
  org: string,
  repo: string,
  ref: string,
  resPrefix: string,
  drawableName: string
): Promise<DrawableResult> {
  const web = await findDrawableViaWebTree(org, repo, ref, resPrefix, drawableName)
  if (web.status === "found") {
    const { file } = web
    if (file.name.endsWith(".xml")) {
      const xml = await fetchRawGithub(org, repo, ref, file.path)
      return { xml, imageUrl: null }
    }
    return { xml: null, imageUrl: `https://github.com/${org}/${repo}/raw/${ref}/${file.path}` }
  }
  if (web.status === "not-found") return { xml: null, imageUrl: null }

  const pat = await getStoredPat()

  const apiResult = await findDrawableViaContentsApi(org, repo, ref, resPrefix, drawableName, pat)
  if (apiResult) return apiResult

  const treeResult = await findDrawableViaGitTree(org, repo, ref, resPrefix, drawableName, pat)
  if (treeResult) return treeResult

  return findDrawableViaHeadRequests(org, repo, ref, resPrefix, drawableName)
}

// ─── Cache management ─────────────────────────────────────────────────────────

/**
 * Contents API のキャッシュのみをクリアする。PAT 変更時に呼ぶ。
 */
export function clearContentsListCache(): void {
  contentsListCache.clear()
}

/**
 * Web tree・Contents API・Git Trees API・dir hint の全キャッシュをクリアする。
 * PAT 変更時やパネルリセット時に呼ぶ。
 */
export function clearDrawableServiceCaches(): void {
  webTreeCache.clear()
  contentsListCache.clear()
  drawableDirHintCache.clear()
  gitTreeCache.clear()
}
