import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { createDefaultSettings, getEventInfo } from '../extension/src/shared/event-catalog.js';

const root = new URL('../extension/src/', import.meta.url);
const source = (file) => readFileSync(new URL(file, root), 'utf8');
const han = /\p{Script=Han}/u;

test('all preset and custom events have a description and category in both languages', () => {
  for (const name of [...Object.keys(createDefaultSettings().eventRules), 'custom-event', 'constructor']) {
    const en = getEventInfo(name, 'en');
    const zh = getEventInfo(name, 'zh');
    for (const key of ['label', 'risk', 'category']) {
      assert.ok(en[key] && zh[key], `${name}: ${key}`);
      assert.doesNotMatch(en[key], han);
      assert.match(zh[key], han);
    }
  }
});

test('static controls, dynamic messages and snippet errors have matching translations', async () => {
  const keys = new Set();
  for (const path of readdirSync(root, { recursive: true })) {
    if (!/\.(js|html)$/.test(path)) continue;
    const refs = /(?:\bt\(['"]|data-(?:i18n|placeholder|title)="|sourceError[:= ]+['"])(\w+)/g;
    for (const match of source(path).matchAll(refs)) keys.add(match[1]);
  }
  const sandbox = { chrome: {
    i18n: { getUILanguage: () => 'zh-CN' },
    storage: { local: { get: async () => ({}) }, onChanged: { addListener: () => {} } },
  } };
  runInNewContext(source('shared/i18n.js'), sandbox);
  const ui = sandbox.__EventGuardI18n;
  await ui.watch(() => {});
  assert.equal(ui.language, 'zh');
  for (const key of keys) assert.match(ui.t(key), han, key);
  assert.equal(ui.diagnostic('Invalid URL: example'), '无效网址: example');
  assert.equal(ui.snippetCode({ code: 'const 中文 = 1' }), 'const 中文 = 1');
  sandbox.chrome.storage.local.get = async () => ({ uiLanguage: 'en' });
  await ui.watch(() => {});
  for (const key of keys) {
    assert.ok(ui.t(key).trim(), key);
    assert.doesNotMatch(ui.t(key), han, key);
  }
  assert.equal(ui.snippetCode({ sourceError: 'expired' }), '// Log expired or cleared');
});
