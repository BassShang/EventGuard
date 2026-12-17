import { normalizeUrl } from './url-utils.js';
import { createDefaultSettings } from './event-catalog.js';

export const STORAGE_KEYS = Object.freeze({
  MASTER_ENABLED: 'masterEnabled',
  SETTINGS: 'settings',
  URL_POLICIES: 'urlPolicies',
  TAB_SESSIONS: 'tabSessions',
});

export function createStorageClient(chromeStorageApi = globalThis.chrome?.storage) {
  const localArea = chromeStorageApi.local;
  const sessionArea = chromeStorageApi.session ?? chromeStorageApi.local;

  function hydrateSettings(stored) {
    const defaults = createDefaultSettings();
    if (!stored || typeof stored !== 'object') return defaults;
    return {
      ...defaults,
      ...stored,
      eventRules: stored.eventRules ? { ...stored.eventRules } : defaults.eventRules,
    };
  }

  async function getLocalState() {
    const raw = await localArea.get([
      STORAGE_KEYS.MASTER_ENABLED,
      STORAGE_KEYS.SETTINGS,
      STORAGE_KEYS.URL_POLICIES,
    ]);
    return {
      masterEnabled: Boolean(raw[STORAGE_KEYS.MASTER_ENABLED]),
      settings: hydrateSettings(raw[STORAGE_KEYS.SETTINGS]),
      urlPolicies: raw[STORAGE_KEYS.URL_POLICIES] ? { ...raw[STORAGE_KEYS.URL_POLICIES] } : {},
    };
  }

  async function setMasterEnabled(enabled) {
    await localArea.set({ [STORAGE_KEYS.MASTER_ENABLED]: Boolean(enabled) });
  }

  async function saveSettings(settings) {
    await localArea.set({ [STORAGE_KEYS.SETTINGS]: hydrateSettings(settings) });
  }

  async function setUrlPolicy(rawUrl, mode, perEventOverrides = null) {
    const normalizedUrl = normalizeUrl(rawUrl);
    if (!normalizedUrl) throw new Error(`Invalid URL: ${rawUrl}`);
    const { urlPolicies } = await getLocalState();
    const existing = urlPolicies[normalizedUrl];
    const policy = {
      mode,
      createdAt: existing?.createdAt ?? Date.now(),
      updatedAt: Date.now(),
      perEventOverrides:
        perEventOverrides !== null
          ? { ...perEventOverrides }
          : { ...(existing?.perEventOverrides ?? {}) },
    };
    urlPolicies[normalizedUrl] = policy;
    await localArea.set({ [STORAGE_KEYS.URL_POLICIES]: urlPolicies });
    return { normalizedUrl, policy };
  }

  async function setUrlEventOverride(rawUrl, eventType, action) {
    const normalizedUrl = normalizeUrl(rawUrl);
    if (!normalizedUrl) throw new Error(`Invalid URL: ${rawUrl}`);
    const { urlPolicies } = await getLocalState();
    const existing = urlPolicies[normalizedUrl] ?? {
      mode: 'intercept',
      createdAt: Date.now(),
      perEventOverrides: {},
    };
    const nextOverrides = { ...(existing.perEventOverrides ?? {}) };
    if (action === null || action === undefined) {
      delete nextOverrides[eventType];
    } else {
      nextOverrides[eventType] = action;
    }
    const policy = {
      ...existing,
      updatedAt: Date.now(),
      perEventOverrides: nextOverrides,
    };
    urlPolicies[normalizedUrl] = policy;
    await localArea.set({ [STORAGE_KEYS.URL_POLICIES]: urlPolicies });
    return policy;
  }

  async function deleteUrlPolicy(rawUrl) {
    const normalizedUrl = normalizeUrl(rawUrl) ?? rawUrl;
    const { urlPolicies } = await getLocalState();
    if (!(normalizedUrl in urlPolicies)) return false;
    delete urlPolicies[normalizedUrl];
    await localArea.set({ [STORAGE_KEYS.URL_POLICIES]: urlPolicies });
    return true;
  }

  async function getAllTabSessions() {
    const raw = await sessionArea.get([STORAGE_KEYS.TAB_SESSIONS]);
    return raw[STORAGE_KEYS.TAB_SESSIONS] ? { ...raw[STORAGE_KEYS.TAB_SESSIONS] } : {};
  }

  async function getTabSession(tabId) {
    const all = await getAllTabSessions();
    return all[String(tabId)] ?? null;
  }

  async function setTabSession(tabId, entry) {
    const all = await getAllTabSessions();
    all[String(tabId)] = entry;
    await sessionArea.set({ [STORAGE_KEYS.TAB_SESSIONS]: all });
  }

  async function deleteTabSession(tabId) {
    const all = await getAllTabSessions();
    delete all[String(tabId)];
    await sessionArea.set({ [STORAGE_KEYS.TAB_SESSIONS]: all });
  }

  return {
    getLocalState,
    setMasterEnabled,
    saveSettings,
    setUrlPolicy,
    setUrlEventOverride,
    deleteUrlPolicy,
    getTabSession,
    setTabSession,
    deleteTabSession,
    getAllTabSessions,
  };
}
