import { bindLanguage, diagnostic, t } from '../shared/language.js';
import { parseGateTarget, parseUrlParts } from '../shared/url-utils.js';

const urlDisplay = document.getElementById('url-display');
const lanBadge = document.getElementById('lan-badge');
const errorBox = document.getElementById('error-box');
const rememberCheckbox = document.getElementById('remember-checkbox');
const btnIntercept = document.getElementById('btn-intercept');
const btnBypass = document.getElementById('btn-bypass');
const btnBack = document.getElementById('btn-back');
const btnOptions = document.getElementById('btn-options');

const targetUrl = parseGateTarget(window.location.search, window.location.hash);

function showError(msg) {
  errorBox.textContent = msg;
  errorBox.classList.remove('hidden');
}

function renderUrl(rawUrl) {
  const parts = parseUrlParts(rawUrl);
  if (!parts) {
    showError(t('parseError'));
    btnIntercept.disabled = true;
    btnBypass.disabled = true;
    return;
  }

  if (parts.isLan) {
    lanBadge.textContent = t('lanAddress');
    lanBadge.classList.remove('hidden');
  } else if (parts.isFile) {
    lanBadge.textContent = t('file');
    lanBadge.classList.remove('hidden');
  }

  const frag = document.createDocumentFragment();
  const addSpan = (cls, text) => {
    if (!text) return;
    const span = document.createElement('span');
    span.className = cls;
    span.textContent = text;
    frag.appendChild(span);
  };

  addSpan('u-proto', `${parts.protocol}//`);
  addSpan('u-host', parts.host);
  if (parts.port) addSpan('u-port', `:${parts.port}`);
  addSpan('u-path', parts.pathname);
  addSpan('u-query', parts.search);
  addSpan('u-hash', parts.hash);

  urlDisplay.innerHTML = '';
  urlDisplay.appendChild(frag);
}

async function init() {
  if (!parseUrlParts(targetUrl)) return;
  try {
    const state = await chrome.runtime.sendMessage({ type: 'GET_STATE' });
    if (state?.ok && state.settings) {
      rememberCheckbox.checked = Boolean(state.settings.gateRememberDefault);
    }
  } catch {
    // If settings are unavailable, do not persist the URL by default.
    rememberCheckbox.checked = false;
  }
  rememberCheckbox.disabled = btnIntercept.disabled = btnBypass.disabled = false;
}

async function submitDecision(mode) {
  if (!targetUrl) return;
  btnIntercept.disabled = true;
  btnBypass.disabled = true;

  try {
    const tab = await chrome.tabs.getCurrent();
    const res = await chrome.runtime.sendMessage({
      type: 'DECIDE_GATE',
      tabId: tab?.id,
      targetUrl,
      mode,
      remember: rememberCheckbox.checked,
    });

    if (!res?.ok) {
      throw new Error(diagnostic(res?.error) || t('policyFailed'));
    }

    const nextUrl = res.redirectUrl || targetUrl;
    if (nextUrl.startsWith('file:') && typeof tab?.id === 'number') {
      await chrome.tabs.update(tab.id, { url: nextUrl });
    } else {
      window.location.replace(nextUrl);
    }
  } catch (err) {
    showError(t('failed') + (err.message || err));
    btnIntercept.disabled = false;
    btnBypass.disabled = false;
  }
}

btnIntercept.addEventListener('click', () => submitDecision('intercept'));
btnBypass.addEventListener('click', () => submitDecision('bypass'));

btnBack.addEventListener('click', () => {
  if (window.history.length > 1) {
    window.history.back();
  } else {
    window.close();
  }
});

btnOptions.addEventListener('click', () => {
  chrome.runtime.openOptionsPage();
});

bindLanguage(() => {
  errorBox.classList.add('hidden');
  renderUrl(targetUrl);
}).then(init);
