import { createDefaultSettings, getEventInfo } from '../shared/event-catalog.js';
import { isGuardableUrl, isLanUrl, isFileUrl } from '../shared/url-utils.js';

const toastEl = document.getElementById('toast');
const urlCountEl = document.getElementById('url-count');
const blurScopeEl = document.getElementById('blur-scope');
const defaultActionEl = document.getElementById('default-action');
const spoofVisEl = document.getElementById('spoof-visibility');
const gateRememberEl = document.getElementById('gate-remember');
const ruleSearchEl = document.getElementById('rule-search');
const rulesListEl = document.getElementById('rules-list');
const addEventForm = document.getElementById('add-event-form');
const newEventNameEl = document.getElementById('new-event-name');
const newEventActionEl = document.getElementById('new-event-action');
const resetDefaultsBtn = document.getElementById('reset-defaults');
const addUrlForm = document.getElementById('add-url-form');
const newUrlInputEl = document.getElementById('new-url-input');
const newUrlModeEl = document.getElementById('new-url-mode');
const urlSearchEl = document.getElementById('url-search');
const urlsListEl = document.getElementById('urls-list');

let state = {
  masterEnabled: false,
  settings: createDefaultSettings(),
  urlPolicies: {},
};
let ruleFilter = 'all';
let urlFilter = 'all';
let toastTimer = null;

function showToast(text = '已保存', error = false) {
  toastEl.classList.toggle('error', error);
  toastEl.setAttribute('role', error ? 'alert' : 'status');
  toastEl.textContent = text;
  toastEl.classList.remove('hidden');
  clearTimeout(toastTimer);
  if (!error) toastTimer = setTimeout(() => toastEl.classList.add('hidden'), 3500);
}

async function loadState() {
  const res = await chrome.runtime.sendMessage({ type: 'GET_STATE' });
  if (!res?.ok) throw new Error(res?.error || '无法读取设置');
  state = res;
  renderAll();
}

async function save(message, text = '规则已更新') {
  try {
    const res = await chrome.runtime.sendMessage(message);
    if (!res?.ok) throw new Error(res?.error || '未收到保存确认');
  } catch (error) {
    renderAll();
    showToast('保存失败：' + error.message, true);
    return false;
  }
  try {
    await loadState();
    showToast(text);
  } catch (error) {
    showToast('已保存，请刷新设置页：' + error.message, true);
  }
  return true;
}

function updateSetting(patch) {
  return save({ type: 'UPDATE_SETTINGS', patch });
}

function updateRule(eventType, action, text) {
  return save({ type: 'SET_EVENT_RULE', scope: 'global', eventType, action }, text);
}

function renderGlobalControls() {
  blurScopeEl.value = state.settings.blurScope || 'window_document';
  defaultActionEl.value = state.settings.defaultAction || 'ask';
  spoofVisEl.checked = Boolean(state.settings.spoofVisibility);
  gateRememberEl.checked = Boolean(state.settings.gateRememberDefault);
}

function renderRules() {
  const q = ruleSearchEl.value.trim().toLowerCase();
  const entries = Object.entries(state.settings.eventRules || {});

  const order = { block: 0, ask: 1, allow: 2 };
  entries.sort(([a, actA], [b, actB]) => {
    if (order[actA] !== order[actB]) return order[actA] - order[actB];
    return a.localeCompare(b);
  });

  const filtered = entries.filter(([ev, action]) => {
    if (ruleFilter !== 'all' && action !== ruleFilter) return false;
    if (!q) return true;
    const info = getEventInfo(ev);
    return (
      ev.toLowerCase().includes(q) ||
      info.label.toLowerCase().includes(q) ||
      info.risk.toLowerCase().includes(q)
    );
  });

  rulesListEl.innerHTML = '';
  if (filtered.length === 0) {
    rulesListEl.innerHTML = '<div class="empty-state">没有匹配的事件规则</div>';
    return;
  }

  for (const [ev, action] of filtered) {
    const info = getEventInfo(ev);
    const row = document.createElement('div');
    row.className = 'row-card';

    const main = document.createElement('div');
    main.className = 'row-main';

    const head = document.createElement('div');
    head.className = 'row-head';
    const nameSpan = document.createElement('span');
    nameSpan.className = 'ev-name';
    nameSpan.textContent = ev;
    const labelSpan = document.createElement('span');
    labelSpan.textContent = info.label;
    const catSpan = document.createElement('span');
    catSpan.className = 'cat-tag';
    catSpan.textContent = info.category;
    head.append(nameSpan, labelSpan, catSpan);

    const desc = document.createElement('div');
    desc.className = 'row-desc';
    desc.textContent = info.risk;

    main.append(head, desc);

    const seg = document.createElement('div');
    seg.className = 'seg';
    for (const [val, text] of [
      ['block', '拦截'],
      ['ask', '询问'],
      ['allow', '放行'],
    ]) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = text;
      if (action === val) btn.className = `active-${val}`;
      btn.addEventListener('click', () => updateRule(ev, val));
      seg.appendChild(btn);
    }

    row.append(main, seg);
    rulesListEl.appendChild(row);
  }
}

function renderUrls() {
  const q = urlSearchEl.value.trim().toLowerCase();
  const entries = Object.entries(state.urlPolicies || {});
  urlCountEl.textContent = String(entries.length);

  entries.sort(([, a], [, b]) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0));

  const filtered = entries.filter(([url, pol]) => {
    if (urlFilter !== 'all' && pol.mode !== urlFilter) return false;
    if (!q) return true;
    return url.toLowerCase().includes(q);
  });

  urlsListEl.innerHTML = '';
  if (filtered.length === 0) {
    urlsListEl.innerHTML =
      '<div class="empty-state">暂无已记录的精确 URL（访问新页面在门禁页勾选记住，或在上方手动添加）。</div>';
    return;
  }

  const actionLabel = { block: '拦截', allow: '放行', ask: '询问' };

  for (const [url, pol] of filtered) {
    const row = document.createElement('div');
    row.className = 'row-card';

    const main = document.createElement('div');
    main.className = 'row-main';

    const head = document.createElement('div');
    head.className = 'row-head';
    if (isLanUrl(url)) {
      const lan = document.createElement('span');
      lan.className = 'lan-tag';
      lan.textContent = '局域网';
      head.appendChild(lan);
    } else if (isFileUrl(url)) {
      const fileTag = document.createElement('span');
      fileTag.className = 'lan-tag';
      fileTag.textContent = '本地文件';
      head.appendChild(fileTag);
    }
    const urlSpan = document.createElement('span');
    urlSpan.className = 'url-mono';
    urlSpan.textContent = url;
    head.appendChild(urlSpan);
    main.appendChild(head);

    const overrides = Object.entries(pol.perEventOverrides || {});
    if (overrides.length > 0) {
      const box = document.createElement('div');
      box.className = 'overrides';
      for (const [ev, act] of overrides) {
        const chip = document.createElement('span');
        chip.className = 'override-chip';
        chip.textContent = `${ev}: ${actionLabel[act] || act}`;
        const clearBtn = document.createElement('button');
        clearBtn.type = 'button';
        clearBtn.title = '移除此事件覆写';
        clearBtn.textContent = '×';
        clearBtn.addEventListener('click', async () => {
          await save(
            {
              type: 'SET_EVENT_RULE',
              scope: 'url',
              url,
              eventType: ev,
              action: null,
            },
            '已移除单事件覆写'
          );
        });
        chip.appendChild(clearBtn);
        box.appendChild(chip);
      }
      main.appendChild(box);
    }

    const actions = document.createElement('div');
    actions.className = 'url-actions';

    const seg = document.createElement('div');
    seg.className = 'seg';
    for (const [modeVal, label] of [
      ['intercept', '拦截'],
      ['bypass', '已放行'],
    ]) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = label;
      if (pol.mode === modeVal) {
        btn.className = modeVal === 'intercept' ? 'active-block' : 'active-allow';
      }
      btn.addEventListener('click', async () => {
        await save(
          { type: 'SET_URL_POLICY', url, mode: modeVal },
          modeVal === 'intercept' ? '已保存，请刷新已打开的网页以接管原有监听' : '已保存放行策略'
        );
      });
      seg.appendChild(btn);
    }

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'del-btn';
    delBtn.textContent = '删除';
    delBtn.addEventListener('click', async () => {
      await save({ type: 'DELETE_URL_POLICY', url }, '已删除 URL 记录');
    });

    actions.append(seg, delBtn);
    row.append(main, actions);
    urlsListEl.appendChild(row);
  }
}

function renderAll() {
  renderGlobalControls();
  renderRules();
  renderUrls();
}

// Tabs
document.querySelectorAll('.tab').forEach((tabBtn) => {
  tabBtn.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach((b) => b.classList.remove('active'));
    tabBtn.classList.add('active');
    const target = tabBtn.dataset.tab;
    document.getElementById('panel-rules').classList.toggle('hidden', target !== 'rules');
    document.getElementById('panel-urls').classList.toggle('hidden', target !== 'urls');
  });
});

// Global setting controls
blurScopeEl.addEventListener('change', () => {
  updateSetting({ blurScope: blurScopeEl.value });
});
defaultActionEl.addEventListener('change', () => {
  updateSetting({ defaultAction: defaultActionEl.value });
});
spoofVisEl.addEventListener('change', () => {
  updateSetting({ spoofVisibility: spoofVisEl.checked });
});
gateRememberEl.addEventListener('change', () => {
  updateSetting({ gateRememberDefault: gateRememberEl.checked });
});

// Filters & search
ruleSearchEl.addEventListener('input', renderRules);
document.querySelectorAll('#rule-filters .pill').forEach((pill) => {
  pill.addEventListener('click', () => {
    document.querySelectorAll('#rule-filters .pill').forEach((p) => p.classList.remove('active'));
    pill.classList.add('active');
    ruleFilter = pill.dataset.filter;
    renderRules();
  });
});

urlSearchEl.addEventListener('input', renderUrls);
document.querySelectorAll('#url-filters .pill').forEach((pill) => {
  pill.addEventListener('click', () => {
    document.querySelectorAll('#url-filters .pill').forEach((p) => p.classList.remove('active'));
    pill.classList.add('active');
    urlFilter = pill.dataset.filter;
    renderUrls();
  });
});

// Add custom event
addEventForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const name = newEventNameEl.value.trim();
  if (!name) return;
  const action = newEventActionEl.value;
  if (await updateRule(name, action, `已添加事件规则: ${name}`)) newEventNameEl.value = '';
});

resetDefaultsBtn.addEventListener('click', () => {
  save({ type: 'UPDATE_SETTINGS', settings: createDefaultSettings() }, '已恢复默认规则');
});

// Add exact URL manually
addUrlForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const rawUrl = newUrlInputEl.value.trim();
  if (!isGuardableUrl(rawUrl)) {
    showToast('请输入以 http://、https:// 或 file:// 开头的完整 URL');
    return;
  }
  const saved = await save(
    {
      type: 'SET_URL_POLICY',
      url: rawUrl,
      mode: newUrlModeEl.value,
    },
    '已保存网址策略，请刷新已打开的网页'
  );
  if (saved) newUrlInputEl.value = '';
});

loadState().catch((error) => showToast(error.message, true));
