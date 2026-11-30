import { isAndroidVectorDrawable, vectorDrawableToSvg } from "~lib/vectorDrawable"

import { parseVersionsFromDiff } from "../utils/DiffParser"
import { fetchRawGithub } from "../repositories/GitHubApi"
import { findHeadShaFromContainer, getDiffContent, getFilePath } from "../repositories/PageDomReader"
import {
  extractModuleResPrefix,
  findDrawableInModule,
  isAndroidSelector,
  isDrawableXml,
  parseSelectorItems,
} from "../services/DrawableService"
import { clearPrRefsCache, resolvePrRefs } from "../services/PrRefsService"
import { parsePrUrlInfo } from "../utils/UrlUtils"
import type { ChangeType, PreviewData, SelectorStateItem } from "../models/types"
import {
  hasPanel,
  removeOrphanPanels,
  removePanel,
  renderPanel,
  renderSelectorPanel,
} from "../views/PreviewPanelView"

// ─── Constants ────────────────────────────────────────────────────────────────

/** 処理済みのファイルコンテナに付ける属性。値は処理の世代番号 */
const PROCESSED_ATTR = "data-vdp-done"
export const FILE_CONTAINER_SELECTOR = ".file, [data-tagsearch-path], [data-diff-anchor]"

let processSeq = 0

// ─── File container processing ────────────────────────────────────────────────

/**
 * 処理済みのコンテナのパネルが消えていれば（GitHub の再描画でコンテナが付け替えられた場合など）、
 * diff の表示を戻して未処理の状態に戻す。
 */
function resetIfPanelLost(container: Element): void {
  if (!container.hasAttribute(PROCESSED_ATTR) || hasPanel(container) !== false) return
  container.removeAttribute(PROCESSED_ATTR)
  removePanel(container, getDiffContent(container))
}

/**
 * 単一のファイルコンテナを処理してプレビューパネルを挿入する。
 * drawable XML でなければ何もしない。二重処理防止のため PROCESSED_ATTR に世代番号を付与し、
 * 非同期処理の間に clearPanels などで世代が変わっていれば描画しない。
 * Vector Drawable と Selector XML の両方に対応し、before/after の差分を可視化する。
 */
async function processFileContainer(container: Element): Promise<void> {
  resetIfPanelLost(container)
  if (container.hasAttribute(PROCESSED_ATTR)) return

  try {
    const filePath = getFilePath(container)
    if (!filePath || !isDrawableXml(filePath)) return

    const generation = String(++processSeq)
    container.setAttribute(PROCESSED_ATTR, generation)
    const isStale = () =>
      !document.contains(container) || container.getAttribute(PROCESSED_ATTR) !== generation

    let before: string | null = null
    let after: string | null = null
    let isComplete = true
    let resolvedBaseRef: string | null = null
    let resolvedHeadRef: string | null = null

    // 1. Primary: commit SHA でフルファイルを取得 (ブランチ削除後・private repo でも動作)
    const prInfo = parsePrUrlInfo(location.href)
    if (prInfo) {
      const prRefs = await resolvePrRefs(prInfo.org, prInfo.repo, prInfo.prNumber)
      resolvedBaseRef = prRefs.baseSha ?? prRefs.base
      // コンテナ内の "View file" リンクSHAを最優先する。
      // マージ済みPRではこのリンクがマージコミットSHAを指すため、
      // ブランチ削除後でも drawables を正確に解決できる。
      const containerHeadSha = findHeadShaFromContainer(container, filePath)
      resolvedHeadRef = containerHeadSha ?? prRefs.headSha ?? prRefs.head ?? null

      if ((resolvedBaseRef || resolvedHeadRef) && resolvedBaseRef !== resolvedHeadRef) {
        const [fetchedBefore, fetchedAfter] = await Promise.all([
          resolvedBaseRef
            ? fetchRawGithub(prInfo.org, prInfo.repo, resolvedBaseRef, filePath)
            : Promise.resolve(null),
          resolvedHeadRef
            ? fetchRawGithub(prInfo.org, prInfo.repo, resolvedHeadRef, filePath)
            : Promise.resolve(null),
        ])
        before = fetchedBefore
        after = fetchedAfter

        // 同じ内容しか取れなかった場合は ref の解決に失敗しているので、diff からの復元に任せる
        if (before !== null && after !== null && before === after) {
          before = null
          after = null
        }
      }
    }

    // 2. Fallback: diff から部分的に復元
    if (before === null && after === null) {
      const parsed = parseVersionsFromDiff(container)
      const isDiffBeforeVd = parsed.before ? isAndroidVectorDrawable(parsed.before) : false
      const isDiffAfterVd = parsed.after ? isAndroidVectorDrawable(parsed.after) : false
      if (isDiffBeforeVd || isDiffAfterVd) {
        before = isDiffBeforeVd ? parsed.before : null
        after = isDiffAfterVd ? parsed.after : null
        isComplete = parsed.isComplete
      }
    }

    if (isStale()) return
    if (before === null && after === null) return

    const changeType: ChangeType =
      before === null ? "added" : after === null ? "deleted" : "modified"
    const diffContent = getDiffContent(container)

    // 3. Selector preview
    if ((before && isAndroidSelector(before)) || (after && isAndroidSelector(after))) {
      if (!prInfo) return

      const resPrefix = extractModuleResPrefix(filePath)

      const buildStates = async (
        selectorXml: string | null,
        ref: string | null
      ): Promise<SelectorStateItem[] | null> => {
        if (!selectorXml || !ref) return null
        const parsed = parseSelectorItems(selectorXml)
        return Promise.all(
          parsed.map(async (item) => {
            const result = await findDrawableInModule(prInfo.org, prInfo.repo, ref, resPrefix, item.drawableName)
            const svg = result.xml && isAndroidVectorDrawable(result.xml) ? vectorDrawableToSvg(result.xml) : null
            return { stateLabel: item.stateLabel, svg, imageUrl: result.imageUrl }
          })
        )
      }

      const [baseStates, headStates] = await Promise.all([
        buildStates(before, resolvedBaseRef),
        buildStates(after, resolvedHeadRef),
      ])

      if (isStale()) return
      renderSelectorPanel(container, diffContent, { changeType, baseStates, headStates })
      return
    }

    // 4. Vector drawable preview
    const isBeforeVd = before !== null && isAndroidVectorDrawable(before)
    const isAfterVd = after !== null && isAndroidVectorDrawable(after)
    if (!isBeforeVd && !isAfterVd) return

    const baseSvg = isBeforeVd ? vectorDrawableToSvg(before!) : null
    const headSvg = isAfterVd ? vectorDrawableToSvg(after!) : null
    const data: PreviewData = { baseSvg, headSvg, changeType, isComplete }
    renderPanel(container, diffContent, data)
  } catch (err) {
    console.warn("[VDP] error:", err)
  }
}

// ─── Public API ───────────────────────────────────────────────────────────────

/**
 * ページ上のすべてのファイルコンテナを走査してプレビューを挿入する。
 * ページロード時や CLEAR_CACHE メッセージ受信後の再スキャンに使う。
 */
export function scanPage(): void {
  removeOrphanPanels()
  document.querySelectorAll<Element>(FILE_CONTAINER_SELECTOR).forEach((c) => {
    processFileContainer(c).catch((err) => console.warn("[VDP] scan error:", err))
  })
}

/**
 * MutationObserver のコールバック。新たに追加されたノードを検査し、
 * ファイルコンテナが含まれていればプレビューを挿入する。
 */
export function handleMutations(mutations: MutationRecord[]): void {
  if (mutations.some((m) => m.removedNodes.length > 0)) removeOrphanPanels()
  for (const mut of mutations) {
    for (const node of mut.addedNodes) {
      if (!(node instanceof HTMLElement)) continue
      if (node.matches(FILE_CONTAINER_SELECTOR)) {
        processFileContainer(node).catch((err) => console.warn("[VDP] observer error:", err))
      }
      node.querySelectorAll<Element>(FILE_CONTAINER_SELECTOR).forEach((c) => {
        processFileContainer(c).catch((err) => console.warn("[VDP] observer error:", err))
      })
    }
  }
}

/**
 * 挿入済みのすべてのプレビューパネルを削除し、処理済みフラグをリセットする。
 * PAT 変更時や CLEAR_CACHE メッセージ受信後に呼ばれる。
 */
export function clearPanels(): void {
  clearPrRefsCache()
  document.querySelectorAll<Element>(`[${PROCESSED_ATTR}]`).forEach((el) => {
    el.removeAttribute(PROCESSED_ATTR)
    const diffContent = getDiffContent(el)
    removePanel(el, diffContent)
  })
  removeOrphanPanels()
}
