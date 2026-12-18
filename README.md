**English** · [简体中文](README.zh-CN.md)　|　**[Homepage ↗](https://bassshang.github.io/EventGuard/)** · [Live interception test](https://bassshang.github.io/EventGuard/test.html) · [Watch the demos](https://bassshang.github.io/EventGuard/#watch)

[![EventGuard — Decide what pages can listen for](preview.png)](https://bassshang.github.io/EventGuard/)

<p align="center">
  <a href="#install"><img src=".github/badges/beta.svg" alt="Beta v1.0.1" /></a>
  <a href="extension/manifest.json"><img src=".github/badges/chrome.svg" alt="Chrome Manifest V3" /></a>
  <a href="extension/src/shared/event-catalog.js"><img src=".github/badges/rules.svg" alt="48 event presets" /></a>
  <a href="README.zh-CN.md"><img src=".github/badges/language.svg" alt="Switch to Chinese" /></a>
  <br />
  <a href="extension/src/shared/event-catalog.js"><img src=".github/badges/block.svg" alt="6 blocked" /></a>
  <a href="extension/src/shared/event-catalog.js"><img src=".github/badges/ask.svg" alt="14 ask" /></a>
  <a href="extension/src/shared/event-catalog.js"><img src=".github/badges/allow.svg" alt="28 allowed" /></a>
  <a href="CHECKS.md"><img src=".github/badges/test.svg" alt="Local test run: 32/32 passed" /></a>
</p>

# EventGuard

Control **JavaScript event listeners** in desktop Chrome, one URL at a time. Let an editor handle `copy` to preserve formatting, but stop another page’s `copy` handler from rewriting the text. Blocking a listener does **not** disable the browser’s Copy command.

**v1.0.1 beta** · Manifest V3 · [Install](#install) · [Download ZIP](https://bassshang.github.io/EventGuard/EventGuard-v1.0.1.zip) · [Tests & limitations](CHECKS.md) · [Source](extension/)

## See a listener before you allow it

![The local test page registers a copy listener. Block it once and a simulated copy leaves its callback count at zero.](docs/assets/usage.gif)

1. **Choose the URL.** With the master switch on, intercept a new page or bypass it. Remember the choice only for URLs you want stored.
2. **Inspect the request.** When the page registers an Ask listener, check its event, target and source. Look for the red outline.
3. **Block or allow.** Decide for the current group of requests, remember for this URL or apply globally. Allowing a listener covers future events; earlier ones are not replayed.

| Preset | Count | Examples |
| --- | ---: | --- |
| Block | 6 | Tab visibility, window blur, leaving the page |
| Ask | 14 | Copy, paste, context menu, key presses |
| Allow | 28 | Clicks, typing into a field, scrolling, resizing |

Field blur is allowed by default. Unlisted events default to Ask. [Browse all rules](extension/src/shared/event-catalog.js) or [preview the defaults](https://bassshang.github.io/EventGuard/#demo) without installing anything.

After installation, open the [live test](https://bassshang.github.io/EventGuard/test.html) in intercept mode and choose bypass for the comparison tab. Switch tabs, paste harmless text and use **Reload and measure** on each page. Compare callback counts, not just zeros: Chrome may skip some events even on bypass. When the v1.0.1 ZIP asks about paste, choose Block listener on the intercept page.

## Install

![Unzip, open chrome://extensions, enable Developer mode, load the folder and turn on EventGuard.](docs/assets/install.gif)

1. [Download EventGuard-v1.0.1.zip](https://bassshang.github.io/EventGuard/EventGuard-v1.0.1.zip) ([alternate download](https://raw.githubusercontent.com/BassShang/EventGuard/main/docs/EventGuard-v1.0.1.zip)) and extract it, or use [extension/](extension/) from a local checkout. Try a separate Chrome profile first.
2. Paste `chrome://extensions` into Chrome and turn on **Developer mode**.
3. Click **Load unpacked** and select the folder directly containing `manifest.json`. Keep the folder in place.
4. Open the black cat from Chrome’s Extensions menu. Turn on the master switch and visit a test URL.

**Language.** The extension follows Chrome’s UI language initially (Chinese or English, with English as fallback). Switch via **中文 / English** in the popup, URL gate or settings. The local preference also updates open prompts and logs without reloading a site. Chrome controls the language of its own extension listing.

**If a site breaks**, save your work, bypass that URL and reload. Switching back to interception covers new listeners immediately; listeners added during bypass need a reload. The first tab at startup can also open before the extension is ready. Check the popup for a reload notice.

## Permissions and boundaries

- `<all_urls>` and `scripting` enable early handling in permitted pages and frames. This is broad site access. EventGuard does not block all tracking, scripts or network traffic.
- `declarativeNetRequest` gates mainly top-level HTTP(S) GET navigations. Browser pages, form submissions and client-side routes may skip the gate. File access follows a separate path.
- `tabs` and `webNavigation` identify tabs and navigations. `storage` holds local preferences, URL policies and tab sessions. Saved URLs include non-default ports, paths and **query strings**, not fragments. Uncheck Remember for links containing personal data or tokens. Delete saved entries in settings.
- Visibility spoofing is on by default and may affect automatic pausing. You can disable it in settings. [Read the test notes](CHECKS.md#known) before relying on the beta.

## Local development

Use Node.js 22.12+ and Info-ZIP. No npm dependencies are needed for unit tests or packaging.

```sh
npm test
npm run test:known
npm run build
```

The build refreshes `docs/catalog.js` from the extension presets and creates the versioned extension ZIP in `docs/`. Serve `docs/` as a static root or open `docs/index.html` directly. The [browser fixture](tests/lab/) is separate from the public live test.

For browser tests (including language switching), run `npm ci`, set `CHROME_PATH` to Chrome for Testing, then run `npm run test:browser`. Alternatively, run `npx playwright-core install chromium` and omit `CHROME_PATH`. Run `npm run test:site` to test the bilingual homepage and live test pages. The extension suite uses loopback and a temporary profile, including a full restart. Use `EG_COLD_START=1 npm run test:browser` to exercise opening a tab immediately after restart.
