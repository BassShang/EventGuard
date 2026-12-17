import { normalizeUrl, isGuardableUrl, isFileUrl } from '../shared/url-utils.js';
import { createStorageClient } from '../shared/storage.js';
import {
  SESSION_ALLOW_BASE_ID,
  buildDynamicRules,
  buildSessionAllowRule,
} from './dnr-rules.js';

const MAIN_SCRIPT_ID = 'event-guard-main';
const ISOLATED_SCRIPT_ID = 'event-guard-isolated';

export function createController(chromeApi = globalThis.chrome) {
  const storage = createStorageClient(chromeApi.storage);
  let syncChain = Promise.resolve();

  function runSerialized(fn) {
    const next = syncChain.then(fn, fn);
    syncChain = next.catch(() => {});
    return next;
  }

  async function ensureDefaultSettingsPersisted() {
    const raw = await chromeApi.storage.local.get(['settings']);
    if (!raw.settings) {
      const { settings } = await storage.getLocalState();
      await storage.saveSettings(settings);
    }
  }

  function syncDnrDynamicRules(masterEnabled, urlPolicies) {
    return runSerialized(async () => {
      const existing = await chromeApi.declarativeNetRequest.getDynamicRules();
      const removeRuleIds = existing.map((r) => r.id);
      const gatePageUrl = chromeApi.runtime.getURL('src/gate/gate.html');
      const addRules = buildDynamicRules({ masterEnabled, gatePageUrl, urlPolicies });

      await chromeApi.declarativeNetRequest.updateDynamicRules({
        removeRuleIds,
        addRules,
      });
    });
  }

  function clearAllSessionRules() {
    return runSerialized(async () => {
      const existing = await chromeApi.declarativeNetRequest.getSessionRules();
      if (existing.length > 0) {
        await chromeApi.declarativeNetRequest.updateSessionRules({
          removeRuleIds: existing.map((r) => r.id),
        });
      }
    });
  }

  function syncContentScripts(masterEnabled) {
    return runSerialized(async () => {
      const existing = await chromeApi.scripting.getRegisteredContentScripts();
      const existingIds = existing
        .map((s) => s.id)
        .filter((id) => id === MAIN_SCRIPT_ID || id === ISOLATED_SCRIPT_ID);

      if (!masterEnabled) {
        if (existingIds.length > 0) {
          await chromeApi.scripting.unregisterContentScripts({ ids: existingIds });
        }
        return;
      }

      if (existingIds.length > 0) {
        await chromeApi.scripting.unregisterContentScripts({ ids: existingIds });
      }

      await chromeApi.scripting.registerContentScripts([
        {
          id: MAIN_SCRIPT_ID,
          matches: ['http://*/*', 'https://*/*', 'file:///*'],
          js: ['src/content/hook-main.js'],
          runAt: 'document_start',
          world: 'MAIN',
          allFrames: true,
          matchOriginAsFallback: true,
        },
        {
          id: ISOLATED_SCRIPT_ID,
          matches: ['http://*/*', 'https://*/*', 'file:///*'],
          js: [
            'src/content/queue-logic.js',
            'src/content/overlay-ui.js',
            'src/content/frame-bridge.js',
          ],
          runAt: 'document_start',
          world: 'ISOLATED',
          allFrames: true,
          matchOriginAsFallback: true,
        },
      ]);
    });
  }

  async function syncGlobalBadge(masterEnabled) {
    if (!chromeApi.action) return;
    if (masterEnabled) {
      await chromeApi.action.setBadgeText({ text: 'ON' });
      await chromeApi.action.setBadgeBackgroundColor({ color: '#dc2626' });
    } else {
      await chromeApi.action.setBadgeText({ text: '' });
    }
  }

  async function broadcastToAllTabs(payload) {
    if (!chromeApi.tabs?.query) return;
    const tabs = await chromeApi.tabs.query({});
    await Promise.all(
      tabs
        .filter((t) => typeof t.id === 'number' && isGuardableUrl(t.url))
        .map((t) => chromeApi.tabs.sendMessage(t.id, payload).catch(() => {}))
    );
  }

  async function syncAll() {
    await ensureDefaultSettingsPersisted();
    const { masterEnabled, urlPolicies } = await storage.getLocalState();
    await syncDnrDynamicRules(masterEnabled, urlPolicies);
    if (!masterEnabled) {
      await clearAllSessionRules();
    }
    await syncContentScripts(masterEnabled);
    await syncGlobalBadge(masterEnabled);
  }

  async function handleBeforeNavigate(details) {
    if (!details || details.frameId !== 0 || typeof details.tabId !== 'number') return;
    if (!isFileUrl(details.url)) return;

    const { masterEnabled, urlPolicies } = await storage.getLocalState();
    if (!masterEnabled) return;

    const normalizedUrl = normalizeUrl(details.url);
    if (!normalizedUrl) return;
    if (urlPolicies[normalizedUrl]) return;

    const session = await storage.getTabSession(details.tabId);
    if (session && session.normalizedUrl === normalizedUrl) return;

    const gatePageUrl = chromeApi.runtime.getURL('src/gate/gate.html');
    await chromeApi.tabs
      .update(details.tabId, { url: `${gatePageUrl}?target=${details.url}` })
      .catch(() => {});
  }

  async function handleTabRemoved(tabId) {
    if (typeof tabId !== 'number') return;
    const session = await storage.getTabSession(tabId);
    const ruleId = session?.ruleId ?? SESSION_ALLOW_BASE_ID + tabId;
    await storage.deleteTabSession(tabId);
    await chromeApi.declarativeNetRequest.updateSessionRules({
      removeRuleIds: [ruleId],
    });
  }

  async function handleMessage(message, sender = {}) {
    if (!message || typeof message.type !== 'string') {
      return { ok: false, error: 'Invalid message' };
    }

    switch (message.type) {
      case 'GET_STATE': {
        const state = await storage.getLocalState();
        return { ok: true, ...state };
      }

      case 'SET_MASTER_ENABLED': {
        const enabled = Boolean(message.enabled);
        await storage.setMasterEnabled(enabled);
        await syncAll();
        const state = await storage.getLocalState();
        await broadcastToAllTabs({
          type: 'CONFIG_UPDATED',
          masterEnabled: enabled,
          settings: state.settings,
          urlPolicies: state.urlPolicies,
        });
        return { ok: true, masterEnabled: enabled };
      }

      case 'DECIDE_GATE': {
        const { tabId, targetUrl, mode, remember } = message;
        const normalizedUrl = normalizeUrl(targetUrl);
        if (!normalizedUrl) return { ok: false, error: 'Invalid target URL' };
        if (mode !== 'intercept' && mode !== 'bypass') {
          return { ok: false, error: 'Invalid mode' };
        }

        if (remember) {
          await storage.setUrlPolicy(normalizedUrl, mode);
          const { masterEnabled, urlPolicies } = await storage.getLocalState();
          await syncDnrDynamicRules(masterEnabled, urlPolicies);
        } else if (typeof tabId === 'number') {
          const ruleId = SESSION_ALLOW_BASE_ID + tabId;
          await storage.setTabSession(tabId, { normalizedUrl, mode, ruleId });
          if (!isFileUrl(normalizedUrl)) {
            await chromeApi.declarativeNetRequest.updateSessionRules({
              removeRuleIds: [ruleId],
              addRules: [buildSessionAllowRule({ ruleId, tabId, normalizedUrl })],
            });
          }
        }

        return { ok: true, redirectUrl: targetUrl, normalizedUrl, mode };
      }

      case 'GET_TAB_POLICY': {
        const { masterEnabled, settings, urlPolicies } = await storage.getLocalState();
        const tabId = sender.tab?.id;
        const frameId = sender.frameId ?? 0;
        const topRawUrl = sender.tab?.url || message.url;
        const topNormalizedUrl = normalizeUrl(topRawUrl);

        if (!masterEnabled) {
          return {
            ok: true,
            masterEnabled: false,
            mode: 'off',
            topNormalizedUrl,
            settings,
            urlPolicy: null,
            frameId,
          };
        }

        const persisted = topNormalizedUrl ? urlPolicies[topNormalizedUrl] ?? null : null;
        if (persisted) {
          return {
            ok: true,
            masterEnabled: true,
            mode: persisted.mode,
            topNormalizedUrl,
            settings,
            urlPolicy: persisted,
            frameId,
          };
        }

        if (typeof tabId === 'number') {
          const session = await storage.getTabSession(tabId);
          if (session && session.normalizedUrl === topNormalizedUrl) {
            return {
              ok: true,
              masterEnabled: true,
              mode: session.mode,
              topNormalizedUrl,
              settings,
              urlPolicy: { mode: session.mode, perEventOverrides: {} },
              frameId,
            };
          }
        }

        // 3A security-first fallback: unrecorded URLs that bypassed gate (e.g., POST) default to intercept
        return {
          ok: true,
          masterEnabled: true,
          mode: 'intercept',
          topNormalizedUrl,
          settings,
          urlPolicy: null,
          frameId,
        };
      }

      case 'SET_URL_POLICY': {
        const { url, mode, tabId } = message;
        const { normalizedUrl, policy } = await storage.setUrlPolicy(url, mode);
        const state = await storage.getLocalState();
        await syncDnrDynamicRules(state.masterEnabled, state.urlPolicies);
        const payload = {
          type: 'TAB_POLICY_UPDATED',
          mode,
          normalizedUrl,
          urlPolicy: policy,
          settings: state.settings,
        };
        if (typeof tabId === 'number') {
          await chromeApi.tabs.sendMessage(tabId, payload).catch(() => {});
        } else if (chromeApi.tabs?.query) {
          const tabs = await chromeApi.tabs.query({});
          await Promise.all(
            tabs
              .filter((t) => typeof t.id === 'number' && normalizeUrl(t.url) === normalizedUrl)
              .map((t) => chromeApi.tabs.sendMessage(t.id, payload).catch(() => {}))
          );
        }
        return { ok: true, normalizedUrl, policy };
      }

      case 'DELETE_URL_POLICY': {
        const deleted = await storage.deleteUrlPolicy(message.url);
        const state = await storage.getLocalState();
        await syncDnrDynamicRules(state.masterEnabled, state.urlPolicies);
        return { ok: true, deleted };
      }

      case 'SET_EVENT_RULE': {
        const { scope, url, eventType, action } = message;
        if (scope === 'url' && url) {
          await storage.setUrlEventOverride(url, eventType, action);
        } else if (scope === 'global') {
          const state = await storage.getLocalState();
          const nextSettings = {
            ...state.settings,
            eventRules: { ...state.settings.eventRules, [eventType]: action },
          };
          await storage.saveSettings(nextSettings);
        }
        const updated = await storage.getLocalState();
        await syncDnrDynamicRules(updated.masterEnabled, updated.urlPolicies);
        await broadcastToAllTabs({
          type: 'CONFIG_UPDATED',
          masterEnabled: updated.masterEnabled,
          settings: updated.settings,
          urlPolicies: updated.urlPolicies,
        });
        return { ok: true, ...updated };
      }

      case 'UPDATE_SETTINGS': {
        await storage.saveSettings(message.settings);
        const updated = await storage.getLocalState();
        await broadcastToAllTabs({
          type: 'CONFIG_UPDATED',
          masterEnabled: updated.masterEnabled,
          settings: updated.settings,
          urlPolicies: updated.urlPolicies,
        });
        return { ok: true, settings: updated.settings };
      }

      case 'UPDATE_TAB_STATS': {
        const tabId = sender.tab?.id;
        if (typeof tabId === 'number' && chromeApi.action) {
          const blocked = Number(message.blocked || 0);
          const pending = Number(message.pending || 0);
          const text = pending > 0 ? `!${pending}` : blocked > 0 ? String(blocked) : 'ON';
          const color = pending > 0 ? '#f59e0b' : '#dc2626';
          await chromeApi.action.setBadgeText({ tabId, text }).catch(() => {});
          await chromeApi.action.setBadgeBackgroundColor({ tabId, color }).catch(() => {});
        }
        return { ok: true };
      }

      case 'RELAY_TO_TOP_FRAME': {
        const tabId = sender.tab?.id;
        if (typeof tabId === 'number') {
          await chromeApi.tabs
            .sendMessage(
              tabId,
              {
                ...message.payload,
                fromFrameId: sender.frameId ?? 0,
                fromFrameUrl: sender.url ?? '',
              },
              { frameId: 0 }
            )
            .catch(() => {});
        }
        return { ok: true };
      }

      case 'RELAY_TO_FRAME': {
        const tabId = sender.tab?.id;
        const targetFrameId = message.targetFrameId ?? 0;
        if (typeof tabId === 'number') {
          const resp = await chromeApi.tabs
            .sendMessage(tabId, message.payload, { frameId: targetFrameId })
            .catch(() => null);
          return resp ?? { ok: true };
        }
        return { ok: true };
      }

      default:
        return { ok: false, error: `Unknown message type: ${message.type}` };
    }
  }

  return {
    syncAll,
    handleMessage,
    handleTabRemoved,
    handleBeforeNavigate,
  };
}

if (typeof globalThis.chrome !== 'undefined' && globalThis.chrome?.runtime?.id) {
  const controller = createController(globalThis.chrome);

  globalThis.chrome.runtime.onInstalled.addListener(() => {
    controller.syncAll().catch(() => {});
  });

  globalThis.chrome.runtime.onStartup.addListener(() => {
    controller.syncAll().catch(() => {});
  });

  globalThis.chrome.tabs.onRemoved.addListener((tabId) => {
    controller.handleTabRemoved(tabId).catch(() => {});
  });

  globalThis.chrome.webNavigation?.onBeforeNavigate?.addListener((details) => {
    controller.handleBeforeNavigate(details).catch(() => {});
  });

  globalThis.chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    controller
      .handleMessage(message, sender)
      .then((res) => sendResponse(res))
      .catch((err) => sendResponse({ ok: false, error: err?.message || String(err) }));
    return true;
  });
}
