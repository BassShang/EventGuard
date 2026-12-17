**English** · [简体中文 · detailed test log](CHECKS.zh-CN.md)

# EventGuard v1.0.1 · Test notes

<a id="known"></a>
## Fixes and limits

All six v1.0.0 issues have regression tests. **Save your work before reloading.** Switching from bypass to interception covers new registrations immediately, but existing listeners may require a reload. A tab opened very early at startup can also miss initialization. Check the popup for a reload notice.

| ID | Fix | Evidence |
| --- | --- | --- |
| 1 | Serialize policy writes in the [worker](extension/src/background/service-worker.js). | Concurrent gate decisions for two URLs both survive. |
| 2 | Reconcile early listeners when settings arrive in the [hook](extension/src/content/hook-main.js). | Custom window blur, default blocking and the input exception work. Earlier events cannot be replayed. |
| 3 | Update pending cards and counts when rules change. | Allow → Ask pauses callbacks; Block removes the request; returning to Ask permits a new decision. |
| 4 | Apply navigation rules before [saving](extension/src/shared/storage.js); roll back on failure. | Injected failures preserve previous settings. Popup and options display rejected writes. |
| 5 | Reinstate interception on live mode changes. | New copy registrations prompt immediately. Reload clears the stale-listener notice. |
| 6 | Preserve native property handler semantics. | Returning false from `onclick` cancels the default; returning false from an ordinary listener does not. |

## Bilingual build · local verification

- `npm test`: 32 passing tests, including the six original regressions. New coverage checks localized event descriptions, UI text references and upgrading previously registered scripts.
- `npm run test:site`: English and Chinese pages, six viewport widths (320–1280 px), 48 presets, both decisions and GIF controls with reduced motion.
- Chrome for Testing 145: normal and immediate-start browser suites passed using the extracted ZIP. The tests exercise switching from the popup, gate and settings, including a pending approval, validation messages, logs and a full browser restart. They hold the gate settings response to check that Remember cannot be submitted prematurely.
- To test a packaged copy, set `EG_EXTENSION_PATH` to the extracted folder when running `npm run test:browser`. No public deployment or Chrome Web Store installation is tested.

## Reproduce

See [setup](README.md#local-development). The original v1.0.1 run passed 29 Node tests (including the six above) and the [browser suite](tests/browser.cjs) in headless Chrome for Testing 145. The suite loads a real extension and serves only local fixtures. It opens the popup as a tab and redirects its active-tab query for status checks. Error paths use injected rejections, not real quota exhaustion or crashes.

After a full browser restart, three runs that waited for settings retained both URL choices. Of three immediate-start runs, one needed an explicit reload. This small sample does not establish a failure rate. Earlier manual tests reopened a profile window without restarting the process.

For manual checks, load `extension/` in a disposable Chrome profile, enable it and run:

```sh
python3 -m http.server 8765 --bind 127.0.0.1 --directory tests/lab
```

1. Intercept `http://127.0.0.1:8765/?case=A`, bypass `?case=B` and remember both. Check that changing only the fragment does not create a new policy.
2. Register a copy listener on A. Block once, then simulate a copy: the count stays zero. Reload, register again and allow once: the next simulated copy increments the count. On B, expect no prompt.
3. Check window and field blur, cancellation, subframe approvals and log sources. Recheck both URLs after a full restart. Never include real account data or sensitive URLs in screenshots.

## Still to investigate

- Log snippets may collide across frames with identical local sequence numbers. Cross-origin highlighting, frame totals and permissions need more testing.
- Test large session restores, temporary choices after tab closure, client-side routing, back/forward cache, long sessions and rule quotas.
- Verify LAN, files, POST, redirect chains and revoked permissions separately. Top-level GET tests do not cover these cases.
- Synthetic events do not verify OS clipboard behavior, IMEs, real tab switches, keyboard shortcuts, editors or complex forms.
- Review message sources, UI isolation, URL data minimization and log retention. The tests do not establish reliable operation against hostile pages.
