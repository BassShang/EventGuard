import { bindLanguage, diagnostic, t, snippetCode } from '../shared/language.js';
import { isGuardableUrl, normalizeUrl, isLanUrl, isFileUrl } from '../shared/url-utils.js';

const masterToggle = document.getElementById('master-toggle');
const masterLabel = document.getElementById('master-label');
const lanBadge = document.getElementById('lan-badge');
const statusBadge = document.getElementById('status-badge');
const urlText = document.getElementById('url-text');
const statBlocked = document.getElementById('stat-blocked');
const statAllowed = document.getElementById('stat-allowed');
const statPending = document.getElementById('stat-pending');
const urlActionBtn = document.getElementById('url-action-btn');
const openOptionsBtn = document.getElementById('open-options');
const logPanel = document.getElementById('log-panel');
const logToggleBtn = document.getElementById('log-toggle');
const logCountEl = document.getElementById('log-count');
const logChevronEl = document.getElementById('log-chevron');
const logBodyEl = document.getElementById('log-body');
const logLimitEl = document.getElementById('log-limit');
const logListEl = document.getElementById('log-list');

let activeTab = null;
let currentNormalizedUrl = null;
let currentState = null;
let liveMode = 'unhooked';
let needsReload = false;
const saveError = document.getElementById('save-error');
let logExpanded = false;
let cachedLogs = [];
let expandedLogId = null;
const snippetCache = new Map();

function renderMaster(enabled) {
  masterToggle.checked = enabled;
  masterLabel.textContent = enabled ? t('masterOn') : t('masterOff');
  masterLabel.classList.toggle('active', enabled);
}

function renderStatus() {
  if (!activeTab || !isGuardableUrl(activeTab.url)) {
    urlText.textContent = activeTab?.url || t('notPage');
    lanBadge.classList.add('hidden');
    statusBadge.textContent = t('internal');
    statusBadge.className = 'badge';
    urlActionBtn.classList.add('hidden');
    return;
  }

  currentNormalizedUrl = normalizeUrl(activeTab.url);
  urlText.textContent = currentNormalizedUrl;
  if (isLanUrl(currentNormalizedUrl)) {
    lanBadge.textContent = t('lan');
    lanBadge.classList.remove('hidden');
  } else if (isFileUrl(currentNormalizedUrl)) {
    lanBadge.textContent = t('file');
    lanBadge.classList.remove('hidden');
  } else {
    lanBadge.classList.add('hidden');
  }

  if (!currentState?.masterEnabled) {
    statusBadge.textContent = t('off');
    statusBadge.className = 'badge';
    urlActionBtn.classList.add('hidden');
    return;
  }

  const savedPolicy = currentState.urlPolicies?.[currentNormalizedUrl];
  const effectiveMode =
    liveMode === 'intercept' || liveMode === 'bypass' ? liveMode : savedPolicy?.mode || 'unhooked';

  if (needsReload || (savedPolicy?.mode === 'intercept' && liveMode !== 'intercept')) {
    statusBadge.textContent = t('reload');
    statusBadge.className = 'badge';
    urlActionBtn.textContent = t('reloadAction');
    urlActionBtn.className = 'action-btn to-intercept';
    urlActionBtn.dataset.targetMode = 'reload';
    urlActionBtn.dataset.needsReload = 'true';
  } else if (effectiveMode === 'intercept' && liveMode === 'intercept') {
    statusBadge.textContent = t('intercepting');
    statusBadge.className = 'badge badge-intercept';
    urlActionBtn.textContent = t('bypassAction');
    urlActionBtn.className = 'action-btn to-bypass';
    urlActionBtn.dataset.targetMode = 'bypass';
    urlActionBtn.dataset.needsReload = 'false';
  } else if (effectiveMode === 'bypass') {
    statusBadge.textContent = t('bypassed');
    statusBadge.className = 'badge badge-bypass';
    urlActionBtn.textContent = t('interceptAction');
    urlActionBtn.className = 'action-btn to-intercept';
    urlActionBtn.dataset.targetMode = 'intercept';
    urlActionBtn.dataset.needsReload = 'true';
  } else {
    statusBadge.textContent = t('inactive');
    statusBadge.className = 'badge';
    urlActionBtn.textContent = t('interceptAction');
    urlActionBtn.className = 'action-btn to-intercept';
    urlActionBtn.dataset.targetMode = 'intercept';
    urlActionBtn.dataset.needsReload = 'true';
  }
}

async function refresh() {
  const [state, tabs] = await Promise.all([
    chrome.runtime.sendMessage({ type: 'GET_STATE' }),
    chrome.tabs.query({ active: true, currentWindow: true }),
  ]);

  if (!state?.ok) throw new Error(diagnostic(state?.error) || t('readFailed'));
  currentState = state;
  activeTab = tabs[0] || null;
  renderMaster(Boolean(state?.masterEnabled));

  liveMode = 'unhooked';
  needsReload = false;
  statBlocked.textContent = '0';
  statAllowed.textContent = '0';
  statPending.textContent = '0';

  if (activeTab?.id && isGuardableUrl(activeTab.url)) {
    try {
      const live = await chrome.tabs.sendMessage(activeTab.id, { type: 'GET_LIVE_STATS' });
      if (live?.ok) {
        liveMode = live.mode || 'unhooked';
        needsReload = Boolean(live.needsReload);
        statBlocked.textContent = String(live.stats?.blocked ?? 0);
        statAllowed.textContent = String(live.stats?.allowed ?? 0);
        statPending.textContent = String(live.stats?.pending ?? 0);
      }
    } catch {
      // Tab does not have content script injected yet
    }
  }

  const showLogPanel = Boolean(currentState?.masterEnabled && liveMode === 'intercept');
  logPanel.classList.toggle('hidden', !showLogPanel);
  logCountEl.textContent = statBlocked.textContent;
  if (showLogPanel && logExpanded) {
    await fetchAndRenderLogs();
  }

  renderStatus();
}

function formatTime(ts) {
  try {
    return new Date(ts).toTimeString().slice(0, 8);
  } catch {
    return '';
  }
}

async function fetchAndRenderLogs() {
  if (!activeTab?.id) return;
  const limit = Number(logLimitEl.value) || 20;
  try {
    const res = await chrome.tabs.sendMessage(activeTab.id, {
      type: 'GET_BLOCKED_LOGS',
      limit,
    });
    cachedLogs = res?.ok && Array.isArray(res.logs) ? res.logs : [];
    logCountEl.textContent = String(res?.total ?? cachedLogs.length);
  } catch {
    cachedLogs = [];
  }
  renderLogList();
}

function renderLogList() {
  logListEl.innerHTML = '';
  if (cachedLogs.length === 0) {
    logListEl.innerHTML = `<div class="log-empty">${t('noLogs')}</div>`;
    return;
  }

  for (const entry of cachedLogs) {
    const item = document.createElement('div');
    item.className = 'log-item';

    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'log-row';

    const left = document.createElement('span');
    left.className = 'log-left';

    const kind = document.createElement('span');
    kind.className = `kind-badge ${entry.kind === 'triggered' ? 'kind-trig' : 'kind-reg'}`;
    kind.textContent = entry.kind === 'triggered' ? t('trigger') : t('register');

    const ev = document.createElement('span');
    ev.className = 'log-ev';
    ev.textContent = entry.eventType;

    const target = document.createElement('span');
    target.className = 'log-target';
    target.textContent = entry.targetLabel;
    target.title = entry.targetLabel;

    left.append(kind, ev, target);

    const time = document.createElement('span');
    time.className = 'log-time';
    time.textContent = formatTime(entry.timestamp);

    row.append(left, time);
    row.addEventListener('click', async () => {
      if (expandedLogId === entry.logId) {
        expandedLogId = null;
        renderLogList();
        return;
      }
      expandedLogId = entry.logId;
      renderLogList();
      if (!snippetCache.has(entry.logId) && activeTab?.id) {
        try {
          const res = await chrome.tabs.sendMessage(activeTab.id, {
            type: 'GET_BLOCKED_SNIPPET',
            logId: entry.logId,
            frameId: entry.frameId ?? 0,
          });
          if (res?.ok && res.snippet) {
            snippetCache.set(entry.logId, res.snippet);
          }
        } catch {
          snippetCache.set(entry.logId, { sourceError: 'unreadable', fnName: '', callsite: '' });
        }
        if (expandedLogId === entry.logId) renderLogList();
      }
    });

    item.appendChild(row);

    if (expandedLogId === entry.logId) {
      const box = document.createElement('div');
      box.className = 'snippet-box';
      const snip = snippetCache.get(entry.logId);
      if (!snip) {
        const loading = document.createElement('div');
        loading.className = 'snippet-meta';
        loading.textContent = t('loadingCode');
        box.appendChild(loading);
      } else {
        const meta = document.createElement('div');
        meta.className = 'snippet-meta';
        meta.textContent = `${snip.fnName || t('anonymous')}${snip.callsite ? ` · ${snip.callsite}` : ''}`;
        const pre = document.createElement('pre');
        pre.className = 'snippet-code';
        pre.textContent = snip.truncated
          ? `${snippetCode(snip)}\n${t('truncated').replace('{n}', snip.totalLength)}`
          : snippetCode(snip);
        box.append(meta, pre);
      }
      item.appendChild(box);
    }

    logListEl.appendChild(item);
  }
}

logToggleBtn.addEventListener('click', async () => {
  logExpanded = !logExpanded;
  logBodyEl.classList.toggle('hidden', !logExpanded);
  logChevronEl.textContent = logExpanded ? '▾' : '▸';
  if (logExpanded) {
    await fetchAndRenderLogs();
  }
});

logLimitEl.addEventListener('change', () => {
  if (logExpanded) fetchAndRenderLogs();
});

function reportError(error) {
  saveError.textContent = error.message;
  saveError.hidden = false;
}

async function applyChange(message, reload = false) {
  masterToggle.disabled = urlActionBtn.disabled = true;
  saveError.hidden = true;
  try {
    if (message) {
      const res = await chrome.runtime.sendMessage(message);
      if (!res?.ok) throw new Error(diagnostic(res?.error) || t('unconfirmed'));
    }
    if (reload) {
      await chrome.tabs.reload(activeTab.id);
      window.close();
      return;
    }
    await refresh();
  } catch (error) {
    renderMaster(Boolean(currentState?.masterEnabled));
    reportError(new Error(t('failed') + error.message));
  } finally {
    masterToggle.disabled = urlActionBtn.disabled = false;
  }
}

masterToggle.addEventListener('change', () => {
  applyChange({ type: 'SET_MASTER_ENABLED', enabled: masterToggle.checked });
});

urlActionBtn.addEventListener('click', () => {
  if (!activeTab?.id || !currentNormalizedUrl) return;
  const mode = urlActionBtn.dataset.targetMode;
  const message =
    mode === 'reload'
      ? null
      : {
          type: 'SET_URL_POLICY',
          url: currentNormalizedUrl,
          mode,
          tabId: activeTab.id,
        };
  applyChange(message, urlActionBtn.dataset.needsReload === 'true');
});

openOptionsBtn.addEventListener('click', () => {
  chrome.runtime.openOptionsPage();
});

bindLanguage(() => {
  saveError.hidden = true;
  if (currentState) {
    renderMaster(currentState.masterEnabled);
    renderStatus();
    if (logExpanded) renderLogList();
  }
}).then(refresh).catch(reportError);
