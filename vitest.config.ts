import { defineConfig } from "vitest/config"
import { resolve } from "path"

export default defineConfig({
  test: {
    environment: "jsdom",
    // content script は github.com 上で動くので、URL 判定を実際と同じオリジンで試せるようにする
    environmentOptions: { jsdom: { url: "https://github.com/" } },
    globals: true,
    include: ["tests/**/*.test.ts"],
  },
  resolve: {
    alias: [
      { find: /^~(.+)/, replacement: resolve(__dirname, "./$1") },
    ],
  },
})
