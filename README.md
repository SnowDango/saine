[English](README.md) | [日本語](README.ja.md)

<div align="center">

# Saine

**Android Vector Drawable Preview on GitHub**

Preview Android Vector Drawable XML files directly in GitHub Pull Requests.

</div>

## ✨ Features

- 🖼️ **Inline Preview** — Automatically renders Vector Drawable XML as SVG images in PR diff views
- 🔀 **Before / After Comparison** — Shows base (before) and head (after) versions side by side
- 🌗 **Light & Dark Preview** — Displays each icon on both light and dark backgrounds
- 🔐 **Private Repositories** — Uses your signed-in GitHub browser session, so private repositories you can view (including SAML SSO organizations) work without a token
- 🔔 **Update Notifications** — Checks GitHub Releases for new versions and notifies you in the popup
- 🧹 **Cache Control** — Clear preview cache from the popup with one click
- 🌐 **Localization** — Supports English and Japanese (auto-detected from browser language)

## 📦 Install

### From GitHub Releases (Recommended)

1. Download the latest `saine-*.zip` from [Releases](../../releases/latest)
2. Extract the ZIP file
3. Open `chrome://extensions` in Chrome
4. Enable **Developer mode** (toggle in the top right)
5. Click **"Load unpacked"** and select the extracted folder

> **Note:** A `.crx` file is also available in Releases, but Chrome may block installation with `CRX_REQUIRED_PROOF_MISSING`. Use the ZIP method above if that happens.

### Build from Source

```bash
git clone https://github.com/SnowDango/saine.git
cd saine
pnpm install
pnpm build
```

Then load `build/chrome-mv3-prod` as an unpacked extension.

## 🚀 Usage

1. Navigate to any Pull Request on GitHub that contains Vector Drawable XML files (files in `drawable/` directories ending with `.xml`)
2. The extension automatically detects these files and replaces the code diff with a visual preview panel
3. The panel shows **Before (BASE)** and **After (HEAD)** images, each on light and dark backgrounds
4. Click **"Show code diff"** to toggle the original code diff view

### Popup Actions

Click the Saine extension icon to open the popup:

- **🗑 Clear Cache** — Clears cached branch refs and re-scans the page
- **Check for updates** — Manually checks for new versions on GitHub Releases

### Private repositories

No setup is needed: Saine reads files with your signed-in GitHub session in the browser, so any private repository you can view (including SAML SSO organizations) previews without a token.

A GitHub Personal Access Token is optional. It is only used as a GitHub API fallback when something can't be loaded with the session. To add one, open the extension settings and create one:

- **Fine-grained token** (recommended if your organization allows it) — set Repository permissions → Contents and Pull requests to Read-only
- **Classic token** — select the `repo` scope (works with SAML SSO organizations, but grants read and write access)

Saine saves the token you generate automatically, but only in the tab opened by a create button in the settings and only within 15 minutes (tokens created in other tabs are never saved). You can also paste a token manually. The token is stored only in your browser and is sent only to `api.github.com`.

## 🛠️ Development

```bash
pnpm install
pnpm dev
```

Load `build/chrome-mv3-dev` as an unpacked extension. Changes auto-reload.

### Commands

| Command | Description |
|---|---|
| `pnpm dev` | Start development server with hot reload |
| `pnpm build` | Production build |
| `pnpm package` | Package the production build as ZIP (run `pnpm build` first) |
| `pnpm test` | Run tests |
| `pnpm lint` | Run ESLint |
| `pnpm typecheck` | Run the TypeScript type check |

## 📄 License

MIT
