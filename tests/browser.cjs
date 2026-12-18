// Optional integration suite. Use Chrome for Testing, a private throwaway
// profile and the local test fixture only. No access to the user's profile.
const assert = require('node:assert/strict');
const { createServer } = require('node:http');
const { readFileSync, mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { resolve, join } = require('node:path');
const { chromium } = require('playwright-core');

const app = resolve(process.env.EG_EXTENSION_PATH || resolve(__dirname, '../extension'));
const server = createServer((req, res) => {
  const path = req.url.split('?')[0];
  if (['/test.html', '/test.js', '/style.css', '/test.css', '/assets/cat.png', '/assets/favicon.png'].includes(path)) {
    const types = { html: 'text/html; charset=utf-8', css: 'text/css', js: 'text/javascript', png: 'image/png' };
    res.writeHead(200, { 'Content-Type': types[path.split('.').pop()] });
    return res.end(readFileSync(join(__dirname, '../docs', path)));
  }
  if (!['/', '/frame.html'].includes(path)) return res.writeHead(404).end();
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(readFileSync(join(__dirname, 'lab', path === '/' ? 'index.html' : 'frame.html')));
});

async function start(profile) {
  const context = await chromium.launchPersistentContext(profile, {
    executablePath: process.env.CHROME_PATH,
    channel: 'chromium',
    headless: true,
    args: ['--disable-extensions-except=' + app, '--load-extension=' + app],
  });
  context.setDefaultTimeout(6000);
  return context;
}

async function gate(page, url, mode) {
  await page.goto(url);
  await page.locator('#btn-' + mode).click();
  await page.waitForURL(url);
}

async function checkLiveTest(context, url) {
  const a = await context.newPage();
  await gate(a, url, 'intercept');
  const [b] = await Promise.all([context.waitForEvent('page'), a.click('#compare')]);
  await b.click('#btn-bypass');
  await b.waitForURL(url + '?compare');
  assert.equal(await b.textContent('#variant'), 'Page B');
  for (const page of [a, b]) {
    await page.bringToFront();
    await page.click('#sample');
    await page.click('h1');
    assert.equal(await page.textContent('#field-blur'), '1');
    // Playwright normally keeps every tab focused, including background tabs.
    const cdp = await context.newCDPSession(page);
    await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: false });
    await (page === a ? b : a).bringToFront();
    const expected = page === a ? '0' : '1';
    assert.equal(await page.textContent('#blur'), expected);
    await page.bringToFront();
    // Headless tabs can stay visible in the background. Chrome does hide the
    // document on reload, after the page has frozen its tab-switch counters.
    await page.evaluate(() => {
      for (const id of ['visibilitychange', 'webkitvisibilitychange']) {
        const output = document.getElementById(id);
        new MutationObserver(() => sessionStorage.setItem(id, output.value)).observe(output, { childList: true });
      }
    });
    await Promise.all([page.waitForEvent('load'), page.click('#reload')]);
    const visibility = await page.evaluate(() => sessionStorage.getItem('visibilitychange'));
    assert.equal(visibility, page === a ? null : '1');
    if (page === a) assert.equal(await page.evaluate(() => sessionStorage.getItem('webkitvisibilitychange')), null);
    assert.equal(await page.textContent('#beforeunload'), expected);
    assert.equal(await page.textContent('#pagehide'), expected);
    if (page === a) assert.equal(await page.textContent('#unload'), '0');
  }
  console.log('PASS Pages live test: intercept vs bypass, window and field blur, visibility, real reload');
}

async function checkCancel(page) {
  await page.locator('#cancel').click();
  assert.equal(await page.locator('#result').textContent(), '已取消');
  const semantics = await page.evaluate(() => {
    const button = document.createElement('button');
    const first = () => false;
    const second = () => true;
    const click = () => button.dispatchEvent(new MouseEvent('click', { cancelable: true }));
    button.onclick = first;
    button.removeEventListener('click', first);
    const answer = [button.onclick === first, click()];
    button.onclick = second;
    answer.push(button.onclick === second, click());
    button.onclick = null;
    button.addEventListener('click', first);
    answer.push(button.onclick === null, click());
    return answer;
  });
  assert.deepEqual(semantics, [true, false, true, true, true, true]);
}

// Render the real popup as an extension tab. Substitute its active-tab query
// so that it targets the test document instead of the popup tab itself.
async function popupFor(context, base, url) {
  const page = await context.newPage();
  await page.addInitScript((target) => {
    const query = chrome.tabs.query.bind(chrome.tabs);
    chrome.tabs.query = async (filter) =>
      filter.active ? (await query({})).filter((tab) => tab.url === target) : query(filter);
  }, url);
  await page.goto(base + 'popup/popup.html');
  await page.locator('#url-text').getByText(url).waitFor();
  return page;
}

async function main() {
  const profile = mkdtempSync(join(tmpdir(), 'eventguard-test-'));
  let context;
  try {
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = 'http://127.0.0.1:' + server.address().port + '/?case=';
    const A = address + 'A';
    const B = address + 'B';
    context = await start(profile);
    const worker = context.serviceWorkers()[0] || (await context.waitForEvent('serviceworker'));
    const base = new URL('/src/', worker.url()).href;
    const popup = await context.newPage();
    await popup.goto(base + 'popup/popup.html');
    await popup.locator('#status-badge:not(:empty)').waitFor();
    const defaultLanguage = await popup.evaluate(() => chrome.i18n.getUILanguage().startsWith('zh') ? 'zh-CN' : 'en');
    const expectLanguage = async (page, lang) => {
      await page.locator(`html[lang="${lang}"] #language:not(:empty)`).waitFor();
      const content = await page.evaluate(() => {
        const fields = [...document.querySelectorAll('[data-i18n], [data-title], [data-placeholder]')];
        return fields.map((el) => el.textContent || el.title || el.placeholder);
      });
      assert(content.length && content.every(Boolean));
      if (lang === 'en') assert.doesNotMatch(content.join(' '), /\p{Script=Han}/u);
    };
    await expectLanguage(popup, defaultLanguage);
    if (defaultLanguage !== 'en') await popup.click('#language');
    await popup.getByText('Protection off').waitFor();
    await popup.click('#language');
    await expectLanguage(popup, 'zh-CN');
    const toggle = async (enabled) => {
      await popup.locator('.slider').click();
      await popup.getByText(enabled ? '全局门禁与事件拦截已开启' : '未开启全局防护').waitFor();
      await popup.locator('#master-toggle:enabled').waitFor({ state: 'attached' });
    };
    await toggle(true);
    const a = await context.newPage();
    const b = await context.newPage();
    const probe = await context.newPage();
    // Hold back the initial settings response. Don't let a fast click persist a URL.
    await probe.addInitScript(() => {
      if (location.protocol !== 'chrome-extension:') return;
      const send = chrome.runtime.sendMessage.bind(chrome.runtime);
      chrome.runtime.sendMessage = (message, ...args) => {
        if (message.type !== 'GET_STATE') return send(message, ...args);
        return new Promise((resolve) => {
          window.finishSettings = () => resolve({ ok: true, settings: { gateRememberDefault: false } });
        });
      };
    });
    await probe.goto(address + 'language');
    await expectLanguage(probe, 'zh-CN');
    await probe.waitForFunction(() => typeof window.finishSettings === 'function');
    for (const id of ['#btn-intercept', '#btn-bypass', '#remember-checkbox']) {
      assert.equal(await probe.isDisabled(id), true);
    }
    await probe.evaluate(() => window.finishSettings());
    await probe.locator('#btn-intercept:enabled').waitFor();
    assert.equal(await probe.isChecked('#remember-checkbox'), false);
    await probe.check('#remember-checkbox');
    await probe.click('#language');
    await expectLanguage(probe, 'en');
    await expectLanguage(popup, 'en');
    assert.equal(await probe.isChecked('#remember-checkbox'), true);
    assert.equal(await probe.innerText('#btn-intercept'), 'Intercept and enter');
    await probe.click('#language');
    await expectLanguage(popup, 'zh-CN');
    await probe.close();

    await Promise.all([gate(a, A, 'intercept'), gate(b, B, 'bypass')]);
    await a.locator('#eg-expand').waitFor();
    const options = await context.newPage();
    await options.goto(base + 'options/options.html');
    await options.locator('#url-count').getByText('2').waitFor();
    console.log('PASS parallel gate decisions', await options.evaluate(() => navigator.userAgent));
    await expectLanguage(options, 'zh-CN');
    await options.click('#language');
    await expectLanguage(options, 'en');
    await expectLanguage(popup, 'en');
    assert.equal(await options.locator('#rules-list .row-card').count(), 48);
    assert.doesNotMatch(await options.innerText('#rules-list'), /\p{Script=Han}|undefined/u);
    await options.fill('#rule-search', 'clipboard');
    assert.match(await options.innerText('#rules-list'), /copy/);
    await options.fill('#rule-search', '');
    await options.click('[data-tab=urls]');
    assert.match(await options.innerText('#urls-list'), /Bypass/);
    await options.fill('#new-url-input', 'bad-url');
    await options.click('#add-url-form button');
    await options.getByText('Enter a full URL', { exact: false }).waitFor();
    await a.click('#bind');
    await a.getByText('Block listener', { exact: true }).waitFor();
    await a.click('[data-scope=url]');
    await options.click('#language');
    await a.getByText('拦截监听', { exact: true }).waitFor();
    assert.equal(await a.innerText('[data-scope=url].active'), '本 URL 记住');
    assert.equal(await options.inputValue('#new-url-input'), 'bad-url');
    await a.click('[data-scope=once]');
    await a.click('#eg-block');
    await a.click('#copy');
    assert.equal(await a.textContent('#copied'), '0');
    await a.click('#eg-expand');
    await a.locator('.eg-log-row').first().click();
    await a.locator('.eg-snippet-pre').waitFor();
    await popup.click('#language');
    await a.getByText('Blocked activity', { exact: true }).waitFor();
    assert.match(await a.innerText('.eg-snippet-meta'), /Function:/);
    const logPopup = await popupFor(context, base, A);
    await logPopup.click('#log-toggle');
    await logPopup.locator('.log-row').first().click();
    await logPopup.locator('.snippet-code').waitFor();
    assert.doesNotMatch(await logPopup.innerText('#log-list'), /\p{Script=Han}/u);
    await popup.click('#language');
    await logPopup.getByText('实时拦截记录（仅拦截项）').waitFor();
    await logPopup.close();
    await a.reload();
    await a.locator('#eg-expand').waitFor();
    console.log('PASS language switches, 48 descriptions, saved URLs, validation, pending decisions and logs');
    await checkCancel(a);
    await checkCancel(b);
    console.log('PASS native onclick semantics in both modes');

    const rule = async (name, label, action) => {
      await options.locator('[data-tab="rules"]').click();
      await options.locator('#rule-search').fill(name);
      const row = options
        .locator('#rules-list .row-card')
        .filter({ has: options.getByText(name, { exact: true }) });
      await row.getByRole('button', { name: label, exact: true }).click();
      await row.locator('.active-' + action).waitFor();
    };
    await rule('blur', '放行', 'allow');
    await a.reload();
    await a.locator('#eg-expand').waitFor();
    const before = Number(await a.locator('#blurred').textContent());
    await a.locator('#blur').click();
    assert.equal(Number(await a.locator('#blurred').textContent()), before + 1);
    await rule('blur', '拦截', 'block');
    await a.reload();
    await a.locator('#eg-expand').waitFor();
    await a.locator('#blur').click();
    assert.equal(await a.locator('#blurred').textContent(), '0');
    await a.locator('#field').focus();
    await a.locator('#click').click();
    assert.equal(await a.locator('#left').textContent(), '1');
    console.log('PASS custom and default blur, input exception');

    await rule('copy', '放行', 'allow');
    await a.locator('#bind').click();
    await a.locator('#copy').click();
    assert.equal(await a.locator('#copied').textContent(), '1');
    await rule('copy', '询问', 'ask');
    await a.locator('#eg-block').waitFor();
    await a.locator('#copy').click();
    assert.equal(await a.locator('#copied').textContent(), '1');
    await rule('copy', '拦截', 'block');
    await a.locator('#eg-block').waitFor({ state: 'detached' });
    await rule('copy', '询问', 'ask');
    await a.locator('#eg-allow').click();
    await a.locator('#copy').click();
    assert.equal(await a.locator('#copied').textContent(), '2');
    await a.locator('#frame').click();
    await a.locator('#eg-block').click();
    const child = a.frameLocator('iframe');
    await child.locator('#copy').click();
    assert.equal(await child.locator('#copied').textContent(), '0');
    console.log('PASS live ask, queue cleanup, allow, subframe block');

    await options.locator('[data-tab="urls"]').click();
    const rowB = options.locator('#urls-list .row-card').filter({ hasText: B });
    // Exercise the real UI with a rejected write response, without changing the browser settings.
    const rejectOnce = (page, type) =>
      page.evaluate((type) => {
        const original = chrome.runtime.sendMessage;
        chrome.runtime.sendMessage = function (message, ...args) {
          if (message.type !== type) return original.call(this, message, ...args);
          chrome.runtime.sendMessage = original;
          return Promise.resolve({ ok: false, error: 'test rejection' });
        };
      }, type);
    await rejectOnce(options, 'SET_URL_POLICY');
    await rowB.getByRole('button', { name: '开启拦截', exact: true }).click();
    await options.locator('#toast.error').waitFor();
    assert.match(await options.locator('#toast').textContent(), /test rejection/);
    assert.equal(await rowB.locator('.active-allow').count(), 1);
    await rejectOnce(popup, 'SET_MASTER_ENABLED');
    await popup.locator('.slider').click();
    await popup.locator('#save-error').waitFor();
    assert.equal(await popup.locator('#master-toggle').isChecked(), true);
    console.log('PASS rejected writes show errors and preserve selection');
    await rowB.getByRole('button', { name: '开启拦截', exact: true }).click();
    await rowB.locator('.active-block').waitFor();
    await b.locator('#bind').click();
    await b.locator('[data-scope="url"]').click();
    await b.locator('#eg-block').click();
    await b.locator('#eg-block').waitFor({ state: 'detached' });
    await b.locator('#copy').click();
    assert.equal(await b.locator('#copied').textContent(), '0');
    const live = () =>
      options.evaluate(async (url) => {
        const tab = (await chrome.tabs.query({})).find((t) => t.url === url);
        return chrome.tabs.sendMessage(tab.id, { type: 'GET_LIVE_STATS' }, { frameId: 0 });
      }, B);
    assert.equal((await live()).needsReload, true);
    const status = await popupFor(context, base, B);
    assert.equal(await status.locator('#status-badge').textContent(), '待刷新');
    await status.close();
    await b.reload();
    await b.locator('#eg-expand').waitFor();
    assert.equal((await live()).needsReload, false);
    await b.locator('#bind').click();
    await b.locator('#copy').click();
    assert.equal(await b.locator('#copied').textContent(), '0');
    assert.equal((await live()).stats.pending, 0);
    await rowB.getByRole('button', { name: '直接放行', exact: true }).click();
    await rowB.locator('.active-allow').waitFor();
    console.log('PASS reactivation on settings change and reload notice');

    await a.reload();
    await a.locator('#bind').click();
    await a.locator('#eg-allow').waitFor();
    await toggle(false);
    await a.locator('#eg-allow').waitFor({ state: 'detached' });
    await a.locator('#copy').click();
    assert.equal(await a.locator('#copied').textContent(), '1');
    await toggle(true);
    await a.locator('#frame').click();
    await a.locator('#eg-block').click();
    console.log('PASS pending listener restoration and master reactivation');

    // Persist the opposite of the browser default, even on a Chinese installation.
    const restartInEnglish = defaultLanguage === 'zh-CN';
    if (restartInEnglish) await popup.click('#language');
    await expectLanguage(popup, restartInEnglish ? 'en' : 'zh-CN');
    // Close this test process completely and launch a new one with the same test data.
    await context.close();
    context = await start(profile);
    // A browser can create a tab before it loads command-line extensions.
    // Keep that separate race reproducible with EG_COLD_START=1.
    if (!process.env.EG_COLD_START) {
      const ready = await context.newPage();
      await ready.goto(base + 'options/options.html');
      await ready.locator('#url-count').getByText('2').waitFor();
    }
    const a2 = await context.newPage();
    await a2.goto(A);
    assert.equal(a2.url(), A);
    if (process.env.EG_COLD_START) {
      const status = await popupFor(context, base, A);
      const label = await status.locator('#status-badge').textContent();
      console.log('First tab immediately after process start:', label);
      if (label === (restartInEnglish ? 'Reload needed' : '待刷新')) {
        await Promise.all([a2.waitForEvent('load'), status.locator('#url-action-btn').click()]);
        console.log('Cold-start tab required an explicit reload');
      } else {
        assert.equal(label, restartInEnglish ? 'Intercepting' : '拦截中');
        await status.close();
      }
    }
    await a2.locator('#bind').click();
    await a2.getByText(restartInEnglish ? 'Block listener' : '拦截监听', { exact: true }).waitFor();
    await a2.locator('#eg-block').click();
    const b2 = await context.newPage();
    await b2.goto(B);
    assert.equal(b2.url(), B);
    await b2.locator('#bind').click();
    await b2.locator('#copy').click();
    assert.equal(await b2.locator('#copied').textContent(), '1');
    assert.equal(await b2.locator('#eg-allow').count(), 0);
    console.log('PASS full Chrome for Testing process restart, persisted A/B policies');
    await checkLiveTest(context, new URL('/test.html', address).href);
  } finally {
    await context?.close();
    server.close();
    rmSync(profile, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
