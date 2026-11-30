import { describe, it, expect } from "vitest"
import { isAndroidVectorDrawable, vectorDrawableToSvg } from "~lib/vectorDrawable"

// ─── Sample VD XML ────────────────────────────────────────────────────────────

const SIMPLE_VD = `
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="24dp"
    android:height="24dp"
    android:viewportWidth="24"
    android:viewportHeight="24">
  <path
      android:fillColor="#FF0000"
      android:pathData="M12,2L2,22h20z"/>
</vector>`

const VD_WITH_GROUP = `
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="48dp"
    android:height="48dp"
    android:viewportWidth="48"
    android:viewportHeight="48"
    android:alpha="0.8">
  <group
      android:rotation="45"
      android:pivotX="24"
      android:pivotY="24"
      android:scaleX="1.5"
      android:scaleY="1.5"
      android:translateX="2"
      android:translateY="3">
    <path
        android:fillColor="#00FF00"
        android:pathData="M0,0h48v48H0z"/>
  </group>
</vector>`

const VD_WITH_CLIP_PATH = `
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="24dp"
    android:height="24dp"
    android:viewportWidth="24"
    android:viewportHeight="24">
  <group>
    <clip-path android:pathData="M0,0h24v24H0z"/>
    <path
        android:fillColor="#0000FF"
        android:pathData="M12,2L2,22h20z"/>
  </group>
</vector>`

const VD_WITH_STROKE = `
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="24dp"
    android:height="24dp"
    android:viewportWidth="24"
    android:viewportHeight="24">
  <path
      android:fillColor="#FF000000"
      android:strokeColor="#80FFFFFF"
      android:strokeWidth="2"
      android:strokeAlpha="0.5"
      android:strokeLineCap="round"
      android:strokeLineJoin="bevel"
      android:strokeMiterLimit="4"
      android:fillAlpha="0.9"
      android:fillType="evenOdd"
      android:pathData="M12,2L2,22h20z"/>
</vector>`

const VD_ARGB_SHORTHAND = `
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="24dp"
    android:height="24dp"
    android:viewportWidth="24"
    android:viewportHeight="24">
  <path
      android:fillColor="#F00"
      android:pathData="M0,0h24v24H0z"/>
</vector>`

// ─── isAndroidVectorDrawable ──────────────────────────────────────────────────

describe("isAndroidVectorDrawable", () => {
  it("正しい VD XML を検出する", () => {
    expect(isAndroidVectorDrawable(SIMPLE_VD)).toBe(true)
  })

  it("android: 名前空間がなければ false", () => {
    const xml = `<vector><path pathData="M0,0h24v24H0z"/></vector>`
    expect(isAndroidVectorDrawable(xml)).toBe(false)
  })

  it("<vector> タグがなければ false", () => {
    const xml = `<LinearLayout android:layout_width="match_parent"/>`
    expect(isAndroidVectorDrawable(xml)).toBe(false)
  })

  it("空文字列は false", () => {
    expect(isAndroidVectorDrawable("")).toBe(false)
  })

  it("通常の Android レイアウト XML は false", () => {
    const xml = `
      <LinearLayout xmlns:android="http://schemas.android.com/apk/res/android"
          android:layout_width="match_parent"
          android:layout_height="match_parent"/>`
    expect(isAndroidVectorDrawable(xml)).toBe(false)
  })
})

// ─── vectorDrawableToSvg ──────────────────────────────────────────────────────

describe("vectorDrawableToSvg", () => {
  it("シンプルな VD を SVG に変換する", () => {
    const svg = vectorDrawableToSvg(SIMPLE_VD)
    expect(svg).not.toBeNull()
    expect(svg).toContain("<svg")
    expect(svg).toContain('viewBox="0 0 24 24"')
    expect(svg).toContain('width="24"')
    expect(svg).toContain('height="24"')
    expect(svg).toContain("<path")
    expect(svg).toContain('fill="#FF0000"')
    expect(svg).toContain('d="M12,2L2,22h20z"')
  })

  it("group の transform を Android と同じ順序（pivot 基準の scale / rotate）で変換する", () => {
    const svg = vectorDrawableToSvg(VD_WITH_GROUP)
    expect(svg).not.toBeNull()
    expect(svg).toContain("<g")
    expect(svg).toContain('transform="translate(26 27) rotate(45) scale(1.5 1.5) translate(-24 -24)"')
    expect(svg).toContain('opacity="0.8"')
    expect(svg).toContain('width="48"')
  })

  it("pivot を指定した scale では pivot の位置が動かない", () => {
    const xml = `
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="24dp" android:height="24dp"
    android:viewportWidth="24" android:viewportHeight="24">
  <group android:pivotX="12" android:pivotY="12" android:scaleX="0.5" android:scaleY="0.5">
    <path android:fillColor="#FF0000" android:pathData="M0,0h24v24h-24z"/>
  </group>
</vector>`
    const svg = vectorDrawableToSvg(xml)!
    const transform = svg.match(/transform="([^"]+)"/)![1]
    expect(transform).toBe("translate(12 12) scale(0.5 0.5) translate(-12 -12)")

    // 行列として評価して、pivot (12,12) が不動点になり (0,0) が (6,6) に移ることを確認する
    const apply = (x: number, y: number) => {
      let px = x
      let py = y
      for (const [, fn, args] of [...transform.matchAll(/(\w+)\(([^)]*)\)/g)].reverse()) {
        const [a, b] = args.split(" ").map(Number)
        if (fn === "translate") { px += a; py += b }
        if (fn === "scale") { px *= a; py *= b }
      }
      return [px, py]
    }
    expect(apply(12, 12)).toEqual([12, 12])
    expect(apply(0, 0)).toEqual([6, 6])
  })

  it("translate のみの group は translate だけを出力する", () => {
    const xml = `
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="24dp" android:height="24dp"
    android:viewportWidth="24" android:viewportHeight="24">
  <group android:pivotX="12" android:pivotY="12" android:translateX="4">
    <path android:fillColor="#FF0000" android:pathData="M0,0h24v24h-24z"/>
  </group>
</vector>`
    expect(vectorDrawableToSvg(xml)).toContain('transform="translate(4 0)"')
  })

  it("clip-path を defs に変換する", () => {
    const svg = vectorDrawableToSvg(VD_WITH_CLIP_PATH)
    expect(svg).not.toBeNull()
    expect(svg).toContain("<clipPath")
    expect(svg).toContain("<defs")
    expect(svg).toContain("url(#")
  })

  it("<vector> 直下の clip-path も適用し、それ以降の要素だけをクリップする", () => {
    const xml = `
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="24dp" android:height="24dp"
    android:viewportWidth="24" android:viewportHeight="24">
  <path android:fillColor="#00FF00" android:pathData="M0,0h4v4H0z"/>
  <clip-path android:pathData="M0,0h12v12H0z"/>
  <path android:fillColor="#0000FF" android:pathData="M0,0h24v24H0z"/>
</vector>`
    const doc = new DOMParser().parseFromString(vectorDrawableToSvg(xml)!, "image/svg+xml")
    const clipped = doc.querySelector("g[clip-path]")!
    expect(clipped).not.toBeNull()
    expect(clipped.parentElement!.tagName).toBe("svg")
    const paths = Array.from(doc.documentElement.children).filter((c) => c.tagName === "path")
    expect(paths.map((p) => p.getAttribute("fill"))).toEqual(["#00FF00"])
    expect(clipped.querySelector("path")!.getAttribute("fill")).toBe("#0000FF")
  })

  it("複数の clip-path は入れ子にして交差させる", () => {
    const xml = `
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="24dp" android:height="24dp"
    android:viewportWidth="24" android:viewportHeight="24">
  <group>
    <clip-path android:pathData="M0,0h12v24H0z"/>
    <clip-path android:pathData="M0,0h24v12H0z"/>
    <path android:fillColor="#0000FF" android:pathData="M0,0h24v24H0z"/>
  </group>
</vector>`
    const doc = new DOMParser().parseFromString(vectorDrawableToSvg(xml)!, "image/svg+xml")
    expect(doc.querySelectorAll("clipPath")).toHaveLength(2)
    expect(doc.querySelector("g[clip-path] > g[clip-path] > path")).not.toBeNull()
  })

  it("stroke 属性を変換する", () => {
    const svg = vectorDrawableToSvg(VD_WITH_STROKE)
    expect(svg).not.toBeNull()
    // AARRGGBB: #FF000000 → alpha=1.0, color=#000000
    expect(svg).toContain('fill="#000000"')
    // #80FFFFFF → alpha ≈ 0.502, color=#FFFFFF
    expect(svg).toContain('stroke="#FFFFFF"')
    expect(svg).toContain('stroke-width="2"')
    // 色の alpha (0x80 ≈ 0.502) と strokeAlpha (0.5) は掛け合わせる
    expect(svg).toContain('stroke-opacity="0.251"')
    expect(svg).toContain('stroke-linecap="round"')
    expect(svg).toContain('stroke-linejoin="bevel"')
    expect(svg).toContain('stroke-miterlimit="4"')
    expect(svg).toContain('fill-opacity="0.9"')
    expect(svg).toContain('fill-rule="evenodd"')
  })

  it("3桁カラーコードに対応する", () => {
    const svg = vectorDrawableToSvg(VD_ARGB_SHORTHAND)
    expect(svg).not.toBeNull()
    expect(svg).toContain('fill="#FF0000"')
  })

  it("fillColor がない path は塗らない (Android の既定値は透明)", () => {
    const xml = `
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="24dp" android:height="24dp"
    android:viewportWidth="24" android:viewportHeight="24">
  <path android:pathData="M0,0h24v24H0z"/>
</vector>`
    const svg = vectorDrawableToSvg(xml)
    expect(svg).toContain('fill="none"')
  })

  it("stroke だけの path は塗りつぶさない", () => {
    const xml = `
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="24dp" android:height="24dp"
    android:viewportWidth="24" android:viewportHeight="24">
  <path android:strokeColor="#FF0000" android:strokeWidth="2" android:pathData="M4,4L20,20"/>
</vector>`
    const svg = vectorDrawableToSvg(xml)
    expect(svg).toContain('fill="none"')
    expect(svg).toContain('stroke="#FF0000"')
  })

  it("リソース参照カラー (@color/) は currentColor で描画する", () => {
    const xml = `
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="24dp" android:height="24dp"
    android:viewportWidth="24" android:viewportHeight="24">
  <path android:fillColor="@color/primary" android:pathData="M0,0h24v24H0z"/>
</vector>`
    const svg = vectorDrawableToSvg(xml)
    expect(svg).toContain('fill="currentColor"')
  })

  it("テーマ属性参照 (?attr/) は currentColor で描画する", () => {
    const xml = `
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="24dp" android:height="24dp"
    android:viewportWidth="24" android:viewportHeight="24">
  <path android:fillColor="?attr/colorPrimary" android:pathData="M0,0h24v24H0z"/>
</vector>`
    const svg = vectorDrawableToSvg(xml)
    expect(svg).toContain('fill="currentColor"')
  })

  it("@android:color/white・black・transparent は固定色に変換する", () => {
    const xml = `
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="24dp" android:height="24dp"
    android:viewportWidth="24" android:viewportHeight="24">
  <path android:fillColor="@android:color/white" android:pathData="M0,0h8v8H0z"/>
  <path android:fillColor="@android:color/black" android:pathData="M8,0h8v8H8z"/>
  <path android:fillColor="@android:color/transparent" android:pathData="M16,0h8v8h-8z"/>
</vector>`
    const doc = new DOMParser().parseFromString(vectorDrawableToSvg(xml)!, "image/svg+xml")
    expect(Array.from(doc.querySelectorAll("path")).map((p) => p.getAttribute("fill"))).toEqual([
      "#FFFFFF",
      "#000000",
      "none",
    ])
  })

  it("Android Studio の Material アイコン (white + ?attr tint) は currentColor で見える", () => {
    const xml = `
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="24dp" android:height="24dp"
    android:viewportWidth="24" android:viewportHeight="24"
    android:tint="?attr/colorControlNormal">
  <path android:fillColor="@android:color/white" android:pathData="M12,2L2,22h20z"/>
</vector>`
    const svg = vectorDrawableToSvg(xml)
    expect(svg).toContain('fill="currentColor"')
    expect(svg).not.toContain('fill="none"')
  })

  it("16 進の tint は色を置き換え、tint の alpha を全体に掛ける", () => {
    const xml = `
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="24dp" android:height="24dp"
    android:viewportWidth="24" android:viewportHeight="24"
    android:tint="#80FF0000">
  <path android:fillColor="#000000" android:fillAlpha="0.5" android:pathData="M0,0h24v24H0z"/>
  <path android:pathData="M0,0h4v4H0z"/>
</vector>`
    const doc = new DOMParser().parseFromString(vectorDrawableToSvg(xml)!, "image/svg+xml")
    const paths = doc.querySelectorAll("path")
    expect(paths[0].getAttribute("fill")).toBe("#FF0000")
    expect(paths[0].getAttribute("fill-opacity")).toBe("0.5")
    expect(paths[1].getAttribute("fill")).toBe("none")
    expect(doc.documentElement.getAttribute("opacity")).toBe("0.502")
  })

  it("tintMode が src_in / src_atop 以外なら tint を無視する", () => {
    const xml = `
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="24dp" android:height="24dp"
    android:viewportWidth="24" android:viewportHeight="24"
    android:tint="#FF0000" android:tintMode="multiply">
  <path android:fillColor="#00FF00" android:pathData="M0,0h24v24H0z"/>
</vector>`
    expect(vectorDrawableToSvg(xml)).toContain('fill="#00FF00"')
  })

  it("aapt:attr の linear gradient を linearGradient に変換する", () => {
    const xml = `
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    xmlns:aapt="http://schemas.android.com/aapt"
    android:width="24dp" android:height="24dp"
    android:viewportWidth="24" android:viewportHeight="24">
  <path android:pathData="M0,0h24v24H0z">
    <aapt:attr name="android:fillColor">
      <gradient android:type="linear" android:startX="0" android:startY="0"
          android:endX="24" android:endY="24" android:tileMode="mirror">
        <item android:offset="0" android:color="#FFFF0000"/>
        <item android:offset="1" android:color="#800000FF"/>
      </gradient>
    </aapt:attr>
  </path>
</vector>`
    const doc = new DOMParser().parseFromString(vectorDrawableToSvg(xml)!, "image/svg+xml")
    const grad = doc.querySelector("linearGradient")!
    expect(grad).not.toBeNull()
    expect(grad.getAttribute("x2")).toBe("24")
    expect(grad.getAttribute("spreadMethod")).toBe("reflect")
    const stops = grad.querySelectorAll("stop")
    expect(stops[0].getAttribute("stop-color")).toBe("#FF0000")
    expect(stops[1].getAttribute("stop-color")).toBe("#0000FF")
    expect(stops[1].getAttribute("stop-opacity")).toBe("0.502")
    expect(doc.querySelector("path:not(clipPath path)")!.getAttribute("fill")).toBe(
      `url(#${grad.getAttribute("id")})`
    )
  })

  it("radial gradient は start/center/endColor から stop を作る", () => {
    const xml = `
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    xmlns:aapt="http://schemas.android.com/aapt"
    android:width="24dp" android:height="24dp"
    android:viewportWidth="24" android:viewportHeight="24">
  <path android:pathData="M0,0h24v24H0z">
    <aapt:attr name="android:fillColor">
      <gradient android:type="radial" android:centerX="12" android:centerY="12"
          android:gradientRadius="12" android:startColor="#FF0000"
          android:centerColor="#00FF00" android:endColor="#0000FF"/>
    </aapt:attr>
  </path>
</vector>`
    const doc = new DOMParser().parseFromString(vectorDrawableToSvg(xml)!, "image/svg+xml")
    const grad = doc.querySelector("radialGradient")!
    expect(grad.getAttribute("r")).toBe("12")
    expect(Array.from(grad.querySelectorAll("stop")).map((s) => s.getAttribute("offset"))).toEqual([
      "0",
      "0.5",
      "1",
    ])
  })

  it("viewport を width/height に引き伸ばすため preserveAspectRatio=none を付ける", () => {
    expect(vectorDrawableToSvg(SIMPLE_VD)).toContain('preserveAspectRatio="none"')
  })

  it("<animated-vector> のインライン <vector> を変換できる", () => {
    const xml = `
<animated-vector xmlns:android="http://schemas.android.com/apk/res/android"
    xmlns:aapt="http://schemas.android.com/aapt">
  <aapt:attr name="android:drawable">
    <vector
        android:width="24dp"
        android:height="24dp"
        android:viewportWidth="24"
        android:viewportHeight="24">
      <path android:fillColor="#FF0000" android:pathData="M12,2L2,22h20z"/>
    </vector>
  </aapt:attr>
</animated-vector>`
    expect(isAndroidVectorDrawable(xml)).toBe(true)
    const svg = vectorDrawableToSvg(xml)
    expect(svg).not.toBeNull()
    expect(svg).toContain('viewBox="0 0 24 24"')
    expect(svg).toContain('width="24"')
    expect(svg).toContain('height="24"')
    expect(svg).toContain('fill="#FF0000"')
  })

  it("不正な XML は null を返す", () => {
    expect(vectorDrawableToSvg("not xml at all")).toBeNull()
  })

  it("<vector> がない XML は null を返す", () => {
    const xml = `<svg xmlns="http://www.w3.org/2000/svg"><rect/></svg>`
    expect(vectorDrawableToSvg(xml)).toBeNull()
  })

  it("width/height が px 単位でも動作する", () => {
    const xml = `
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="32px" android:height="32px"
    android:viewportWidth="32" android:viewportHeight="32">
  <path android:fillColor="#000" android:pathData="M0,0h32v32H0z"/>
</vector>`
    const svg = vectorDrawableToSvg(xml)
    expect(svg).toContain('width="32"')
    expect(svg).toContain('height="32"')
  })

  it("viewportWidth/Height がなければ width/height をフォールバックに使う", () => {
    const xml = `
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="16dp" android:height="16dp">
  <path android:fillColor="#000" android:pathData="M0,0z"/>
</vector>`
    const svg = vectorDrawableToSvg(xml)
    expect(svg).toContain('viewBox="0 0 16 16"')
  })
})

