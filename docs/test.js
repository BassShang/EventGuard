'use strict';

const en = document.documentElement.lang === 'en';
const byId = (id) => document.getElementById(id);
const sample = byId('sample');
const statusLine = byId('status');
const initialStatus = statusLine.textContent;
const comparison = new URLSearchParams(location.search).has('compare');
if (comparison) {
  byId('variant').textContent = en ? 'Page B' : '页面 B';
  byId('compare').href = location.pathname;
  byId('compare').textContent = en ? 'Open page A ↗' : '打开页面 A ↗';
  document.querySelector('.language').search = '?compare';
  document.querySelector('.grid-paper p').textContent = en
    ? 'For a baseline, choose “Bypass and enter” here. Repeat the actions from page A. The page letter identifies the URL, not the extension mode.'
    : '在本页选择「直接放行进入」，重复页面 A 上的操作。A、B 仅区分网址，不代表插件实际模式。';
}

document.title = byId('variant').textContent + ' · ' + document.title;

const live = ['visibilitychange', 'webkitvisibilitychange', 'blur', 'paste', 'field-blur'];
const leaving = ['beforeunload', 'pagehide', 'unload'];
const key = `eventguard:test:${location.pathname}:${comparison ? 'B' : 'A'}`;
const counts = {};
let reloadCounts;

function display(id, value) {
  counts[id] = value;
  const output = byId(id);
  output.value = value ?? '—';
  output.classList.toggle('received', value > 0);
}

function reset() {
  for (const id of live) display(id, 0);
  for (const id of leaving) display(id, null);
  sample.value = '';
  if (!byId('reload').disabled) statusLine.textContent = initialStatus;
}

function listen(target, type, id = type) {
  target.addEventListener(type, (event) => {
    if (event.isTrusted) display(id, counts[id] + 1);
  });
}

function storageError() {
  statusLine.textContent = en
    ? 'Reload test unavailable. Allow session storage and reload.'
    : '无法检测刷新，请允许会话存储后刷新。';
  byId('reload').disabled = true;
}

// A blocked departure callback cannot save its own zero. Write the baseline
// before navigating, then update it synchronously only from real callbacks.
function measureReload() {
  // Keep the tab-switch test separate from visibility changes caused by reloading.
  const snapshot = { ...counts };
  for (const id of leaving) snapshot[id] = 0;
  try {
    sessionStorage.setItem(key, JSON.stringify(snapshot));
  } catch {
    storageError();
    return;
  }
  reloadCounts = snapshot;
  location.reload();
}

reset();
try {
  const saved = sessionStorage.getItem(key);
  if (saved) sessionStorage.removeItem(key);
  if (saved && performance.getEntriesByType('navigation')[0]?.type === 'reload') {
    const snapshot = JSON.parse(saved);
    for (const id of [...live, ...leaving]) {
      if (!Number.isSafeInteger(snapshot[id]) || snapshot[id] < 0) throw Error('Invalid count');
      display(id, snapshot[id]);
    }
    statusLine.textContent = en ? 'Last test reload' : '本次刷新结果';
  }
  byId('reload').disabled = false;
} catch {
  storageError();
}

listen(document, 'visibilitychange');
listen(document, 'webkitvisibilitychange');
listen(window, 'blur');
listen(sample, 'paste');
listen(sample, 'blur', 'field-blur');
for (const type of leaving) {
  window.addEventListener(type, (event) => {
    if (!reloadCounts || !event.isTrusted) return;
    reloadCounts[type]++;
    sessionStorage.setItem(key, JSON.stringify(reloadCounts));
  });
}
byId('reload').onclick = measureReload;
byId('clear').onclick = reset;
byId('clear').disabled = false;
