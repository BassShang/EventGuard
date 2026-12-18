const assert = require('node:assert/strict');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright-core');

(async () => {
  const browser = await chromium.launch({ channel: 'chromium', executablePath: process.env.CHROME_PATH });
  try {
    const page = await browser.newPage({ reducedMotion: 'reduce' });
    const errors = [];
    const cdp = await page.context().newCDPSession(page);
    page.setDefaultTimeout(6000);
    const checkLayout = async () => {
      for (const width of [320, 390, 768, 820, 1024, 1280]) {
        await page.setViewportSize({ width, height: 800 });
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
      }
    };
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('requestfailed', (request) => errors.push(request.url()));
    await page.goto(pathToFileURL('docs/index.html').href);
    for (const lang of ['en', 'zh-CN']) {
      assert.equal(await page.locator('html').getAttribute('lang'), lang);
      await checkLayout();
      const rules = await page.evaluate(() => eventCatalog);
      assert.equal(rules.length, 48);
      for (const { name, action } of rules) {
        await page.selectOption('#event-picker', name);
        assert.equal(await page.textContent('#event-name'), name);
        assert.equal(await page.locator('#state').getAttribute('data-mode'), action);
        assert.equal(/\p{Script=Han}/u.test(await page.innerText('.scenario')), lang === 'zh-CN');
      }
      await page.click('[data-event=copy]');
      assert.equal(await page.textContent('#event-name'), 'copy');
      for (const film of await page.locator('figure').all()) {
        const img = film.locator('img');
        assert.match(await img.getAttribute('src'), /png$/);
        await film.locator('button').click();
        await img.evaluate((image) => image.decode());
        assert.match(await img.getAttribute('src'), /gif$/);
        await film.locator('button').click();
      }
      const href = lang === 'en' ? './test.html' : './test-zh.html';
      assert.equal(await page.locator('nav a').first().getAttribute('href'), href);
      assert.equal(await page.locator('.scenario a').getAttribute('href'), href);
      await page.click('.hero .play');
      assert.equal(await page.locator('html').getAttribute('lang'), lang);
      await checkLayout();
      // Also test paste on releases where its default is still Ask.
      const expected = rules.filter(({ action, name }) => action === 'block' || name === 'paste').map((rule) => rule.name);
      const outputs = await page.locator('output:not(#field-blur)').evaluateAll((nodes) => nodes.map((n) => n.id));
      assert.deepEqual(outputs.sort(), expected.sort());
      assert.equal(await page.textContent('#pagehide'), '—');
      await page.click('#sample');
      await page.click('h1');
      assert.equal(await page.textContent('#field-blur'), '1');
      assert.equal(await page.textContent('#blur'), '0');
      // Verify the listener without reading or overwriting the system clipboard.
      const { result } = await cdp.send('Runtime.evaluate', { expression: 'document.getElementById("sample")' });
      const { listeners } = await cdp.send('DOMDebugger.getEventListeners', { objectId: result.objectId });
      assert.ok(listeners.some(({ type }) => type === 'paste'));
      await page.evaluate(() => document.getElementById('sample').dispatchEvent(new Event('paste')));
      assert.equal(await page.textContent('#paste'), '0', 'ignore untrusted events');
      await Promise.all([page.waitForEvent('load'), page.click('#reload')]);
      assert.equal(await page.textContent('#beforeunload'), '1');
      assert.equal(await page.textContent('#pagehide'), '1');
      assert.equal(await page.textContent('#field-blur'), '1');
      assert.equal(await page.textContent('#visibilitychange'), '0');
      await page.click('#clear');
      assert.equal(await page.textContent('#field-blur'), '0');
      assert.equal(await page.textContent('#pagehide'), '—');
      await page.click('.language');
      await page.click('.brand');
    }
    assert.equal(await page.locator('html').getAttribute('lang'), 'en');
    await page.addInitScript(() => Object.defineProperty(window, 'sessionStorage', {
      get() { throw new DOMException('Storage disabled', 'SecurityError'); },
    }));
    await page.click('.hero .play');
    await page.click('#clear');
    assert.equal(await page.isDisabled('#reload'), true);
    assert.match(await page.textContent('#status'), /session storage/);
    assert.deepEqual(errors, []);
    console.log('PASS bilingual homepage and live tests, layouts, presets, motion, field blur and reload');
  } finally {
    await browser.close();
  }
})();
