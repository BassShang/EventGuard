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

function showToast(text = '已保存') {
  toastEl.textContent = text;
  toastEl.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.add('hidden'), 1800);
}

async function loadState() {
  const res = await chrome.runtime.sendMessage({ type: 'GET_STATE' });
  if (res?.ok) {
    state = {
      masterEnabled: res.masterEnabled,
      settings: res.settings,
      urlPolicies: res.urlPolicies || {},
    };
  }
  renderAll();
}

async function persistSettings(nextSettings, toastMsg = '规则已更新') {
  state.settings = nextSettings;
  await chrome.runtime.sendMessage({ type: 'UPDATE_SETTINGS', settings: nextSettings });
  renderRules();
  showToast(toastMsg);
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
      btn.addEventListener('click', () => {
        const next = {
          ...state.settings,
          eventRules: { ...state.settings.eventRules, [ev]: val },
        };
        persistSettings(next);
      });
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
          await chrome.runtime.sendMessage({
            type: 'SET_EVENT_RULE',
            scope: 'url',
            url,
            eventType: ev,
            action: null,
          });
          await loadState();
          showToast('已移除单事件覆写');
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
      ['intercept', '拦截中'],
      ['bypass', '已放行'],
    ]) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = label;
      if (pol.mode === modeVal) {
        btn.className = modeVal === 'intercept' ? 'active-block' : 'active-allow';
      }
      btn.addEventListener('click', async () => {
        await chrome.runtime.sendMessage({ type: 'SET_URL_POLICY', url, mode: modeVal });
        await loadState();
        showToast('URL 策略已更新');
      });
      seg.appendChild(btn);
    }

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'del-btn';
    delBtn.textContent = '删除';
    delBtn.addEventListener('click', async () => {
      await chrome.runtime.sendMessage({ type: 'DELETE_URL_POLICY', url });
      await loadState();
      showToast('已删除 URL 记录');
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
  persistSettings({ ...state.settings, blurScope: blurScopeEl.value });
});
defaultActionEl.addEventListener('change', () => {
  persistSettings({ ...state.settings, defaultAction: defaultActionEl.value });
});
spoofVisEl.addEventListener('change', () => {
  persistSettings({ ...state.settings, spoofVisibility: spoofVisEl.checked });
});
gateRememberEl.addEventListener('change', () => {
  persistSettings({ ...state.settings, gateRememberDefault: gateRememberEl.checked });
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
  newEventNameEl.value = '';
  await persistSettings(
    {
      ...state.settings,
      eventRules: { ...state.settings.eventRules, [name]: action },
    },
    `已添加事件规则: ${name}`
  );
});

resetDefaultsBtn.addEventListener('click', async () => {
  await persistSettings(createDefaultSettings(), '已恢复默认规则');
  renderGlobalControls();
});

// Add exact URL manually
addUrlForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const rawUrl = newUrlInputEl.value.trim();
  if (!isGuardableUrl(rawUrl)) {
    showToast('请输入以 http://、https:// 或 file:// 开头的完整 URL');
    return;
  }
  await chrome.runtime.sendMessage({
    type: 'SET_URL_POLICY',
    url: rawUrl,
    mode: newUrlModeEl.value,
  });
  newUrlInputEl.value = '';
  await loadState();
  showToast('已添加精确 URL');
});

loadState();
