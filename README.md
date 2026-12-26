# Mercury AI

Chrome extension (Manifest V3) that adds inline AI code review suggestions on GitHub and GitHub Enterprise Server. It is inspired by [nit](https://github.com/sidwebworks/nit): quiet notes sit under the lines you are reading, and nothing is posted to GitHub unless you copy a suggestion yourself.

The AI provider is configurable. You can use LiteLLM, any OpenAI-compatible endpoint, OpenAI, Anthropic, or Grok.

## Install locally

You can load a pre-built `dist/` folder, or build that folder from source. Either way, Chrome loads the **unpacked `dist/` directory**, not the repository root.

### Option A: Load a pre-built `dist/` folder

Use this if you already have a built extension.

1. If you received `mercury-ai-chrome-extension.zip`, unzip it. The unzipped folder is the unpacked extension and should contain `manifest.json`.
2. If this repository already contains a `dist/` folder with `manifest.json`, use that folder.
3. Open Chrome and go to `chrome://extensions`.
4. Turn on **Developer mode** (top-right).
5. Click **Load unpacked**.
6. Select the unzipped folder, or the repository `dist/` folder.
7. Pin **Mercury AI** from the puzzle-piece menu if you want the popup on the toolbar.

Do **not** select the repository root. Chrome needs the built files in `dist/` (`manifest.json`, `background.js`, `content.js`, `popup.html`, `options.html`, and `icons/`).

### Option B: Build from source

Requirements: Node.js 18+ and npm.

```sh
git clone <this-repository-url>
cd mercury
npm install
npm run build
```

`npm run build` writes a loadable extension to `dist/`.

Then load it in Chrome:

1. Open `chrome://extensions`.
2. Turn on **Developer mode**.
3. Click **Load unpacked**.
4. Select the `dist/` folder inside the repository.

After you change source files, run `npm run build` again, then click the reload icon on the Mercury AI card in `chrome://extensions`.

## Configure the AI provider

Open the Mercury AI popup, or click **Settings** to open the options page. After saving, Chrome asks for permission to reach the provider host. Click **Allow**, then **Test connection**.

### LiteLLM / OpenAI-compatible (default)

1. Start LiteLLM, for example:

   ```sh
   litellm --port 4000
   ```

2. In Mercury AI, set:
   - **Provider:** `LiteLLM / OpenAI-compatible`
   - **Base URL:** `http://localhost:4000/v1` (or your LiteLLM / proxy URL)
   - **API key:** your LiteLLM or upstream provider key
   - **Model:** any LiteLLM alias, for example `gpt-4o-mini`, `claude-sonnet`, or a local model name
3. Click **Save**, allow host access, then **Test connection**.

The same OpenAI-compatible path works for other gateways. Set **Provider** to **Custom**, keep **API style** on **OpenAI-compatible**, and enter that gateway’s Base URL, key, and model.

### OpenAI

1. Set **Provider** to **OpenAI**.
2. Leave **Base URL** as `https://api.openai.com/v1`.
3. Paste your OpenAI API key.
4. Set **Model** to a Chat Completions model such as `gpt-4o-mini`.
5. Click **Save**, allow host access, then **Test connection**.

### Grok (xAI, OpenAI-compatible)

Grok uses an OpenAI-compatible Chat Completions API.

1. Set **Provider** to **Custom**.
2. Set **API style** to **OpenAI-compatible**.
3. Set **Base URL** to `https://api.x.ai/v1`.
4. Paste your xAI / Grok API key.
5. Set **Model** to a Grok model name, for example `grok-3` or `grok-2-latest`.
6. Click **Save**, allow access to `https://api.x.ai`, then **Test connection**.

You can also keep **Provider** on **LiteLLM / OpenAI-compatible** and point **Base URL** at `https://api.x.ai/v1` if you prefer that preset’s OpenAI-compatible request path.

### Anthropic

1. Set **Provider** to **Anthropic**.
2. Leave **Base URL** as `https://api.anthropic.com`.
3. Paste your Anthropic API key.
4. Set **Model** to a Messages API model such as `claude-3-5-sonnet-latest`.
5. Click **Save**, allow host access, then **Test connection**.

Review language (`Auto` / `中文` / `English`), extra review instructions, the per-file size limit, optional GitHub / GHES personal access tokens, cross-repo MCP context, and the repository cache live on the options page.

By default Mercury reuses your signed-in GitHub or GHES browser session, so private repositories work without a token. Add a PAT if you want the official REST API, higher rate limits, and easier cross-repo reads. During review, Mercury can call built-in `read`, `glob`, `rg`, and virtual `write` tools. `write` never changes GitHub; it only stores a local patch you can copy, export as `.patch`, or paste as a GitHub suggestion.

API keys are stored in `chrome.storage.local` on this browser profile. LLM requests run in the extension background service worker.

## Add a GitHub Enterprise Server hostname

`https://github.com/*` works out of the box. For GitHub Enterprise Server:

1. Open the Mercury AI popup or the options page.
2. Under **GitHub Enterprise**, enter only the hostname, for example `git.company.com`.
   - A full URL is also accepted and normalized, for example `https://git.company.com/`.
   - Do not add `github.com`; that host is already enabled.
3. Click **Add** (popup) or **Add host** (options).
4. When Chrome asks for permission to access that host, click **Allow**.
5. Reload any open tab on that GHES domain.

To remove a host, click **Remove** next to it. After adding or removing a host, reload GHES tabs so the content script can inject.

## Use it on GitHub

Open a pull request **Files changed** view or a repository **blob** view.

- **Mercury** on a file header analyzes that file.
- **Analyze visible** reviews the files currently on screen.
- Select a range and press **Alt+I**, or use **Analyze selection**.
- **Alt+]** / **Alt+[** move between findings. **Esc** dismisses the focused card.
- Optional **Auto-analyze** reviews visible files as you navigate.

Each card shows a severity tag, an explanation, and a concrete suggestion. On diffs you can copy a GitHub <code>```suggestion</code> block or prefill the inline comment box. If a review produced a virtual patch, the toolbar can copy or export that `.patch` file.

GitHub’s Turbo navigation is handled, so moving between files or pull requests does not require a full reload.

## Chat

Open **Chat** from the popup, or the **Chat** button on the Mercury AI toolbar. Mercury opens a Chrome side panel, with **Open in full tab** when you want a wider thread sidebar. Chat can answer questions about the bound repository and propose local virtual edits with the same `read`, `glob`, `rg`, and `write` tools used during review. Threads, messages, and virtual patches are stored in IndexedDB. Slash commands: `/new`, `/clear`, `/context`, and `/patch`.

## Development

```sh
npm install
npm run typecheck
npm test
npm run build
```

`npm run build` writes a loadable extension to `dist/`.
