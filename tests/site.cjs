const assert = require('node:assert/strict');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright-core');

(async () => {
  const browser = await chromium.launch({ channel: 'chromium', executablePath: process.env.CHROME_PATH });
  try {
    const page = await browser.newPage({ reducedMotion: 'reduce' });
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('requestfailed', (request) => errors.push(request.url()));
    await page.goto(pathToFileURL('docs/index.html').href);
    for (const lang of ['en', 'zh-CN']) {
      assert.equal(await page.locator('html').getAttribute('lang'), lang);
      for (const width of [320, 390, 768, 820, 1024, 1280]) {
        await page.setViewportSize({ width, height: 800 });
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
      }
      const rules = await page.evaluate(() => eventCatalog);
      assert.equal(rules.length, 48);
      for (const { name, action } of rules) {
        await page.selectOption('#event-picker', name);
        assert.equal(await page.textContent('#event-name'), name);
        assert.equal(await page.locator('#state').getAttribute('data-mode'), action);
        assert.equal(/\p{Script=Han}/u.test(await page.innerText('.scenario')), lang === 'zh-CN');
      }
      await page.click('[data-event=copy]');
      for (const action of ['allow', 'block']) {
        await page.click(`[value=${action}]`);
        assert.equal(await page.locator('#state').getAttribute('data-mode'), action);
        await page.click('#reset');
      }
      for (const film of await page.locator('figure').all()) {
        const img = film.locator('img');
        assert.match(await img.getAttribute('src'), /png$/);
        await film.locator('button').click();
        await img.evaluate((image) => image.decode());
        assert.match(await img.getAttribute('src'), /gif$/);
        await film.locator('button').click();
      }
      await page.click('.language');
    }
    assert.equal(await page.locator('html').getAttribute('lang'), 'en');
    assert.deepEqual(errors, []);
    console.log('PASS homepage languages, layouts, presets, decisions and motion controls');
  } finally {
    await browser.close();
  }
})();
