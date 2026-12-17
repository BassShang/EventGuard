import '../shared/i18n.js';
import { normalizeUrl, isFileUrl } from '../shared/url-utils.js';
import { createStorageClient } from '../shared/storage.js';
import { SESSION_ALLOW_BASE_ID, buildDynamicRules, buildSessionAllowRule } from './dnr-rules.js';

const MAIN_SCRIPT_ID = 'event-guard-main';
const ISOLATED_SCRIPT_ID = 'event-guard-isolated';

export function createController(chromeApi = globalThis.chrome) {
  const storage = createStorageClient(chromeApi.storage, {
    applyPolicies: syncDnrDynamicRules,
    applySession: syncSessionRule,
  });
  const dnr = chromeApi.declarativeNetRequest;
  let syncChain = Promise.resolve();

  function runSerialized(fn) {
    const next = syncChain.then(() => fn());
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

  async function syncDnrDynamicRules(masterEnabled, urlPolicies) {
    const existing = await dnr.getDynamicRules();
    const gatePageUrl = chromeApi.runtime.getURL('src/gate/gate.html');
    const addRules = buildDynamicRules({ masterEnabled, gatePageUrl, urlPolicies });
    await dnr.updateDynamicRules({ removeRuleIds: existing.map((r) => r.id), addRules });
    return () => dnr.updateDynamicRules({ removeRuleIds: addRules.map((r) => r.id), addRules: existing });
  }

  async function syncSessionRule(tabId, entry) {
    const ruleId = SESSION_ALLOW_BASE_ID + tabId;
    const existing = (await dnr.getSessionRules()).filter((r) => r.id === ruleId);
    const addRules =
      entry && !isFileUrl(entry.normalizedUrl)
        ? [buildSessionAllowRule({ ruleId, tabId, normalizedUrl: entry.normalizedUrl })]
        : [];
    if (!existing.length && !addRules.length) return;
    await dnr.updateSessionRules({ removeRuleIds: [ruleId], addRules });
    return () => dnr.updateSessionRules({ removeRuleIds: [ruleId], addRules: existing });
  }

  async function syncContentScripts(masterEnabled) {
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

    // Keep existing document_start registrations live across browser startup.
    const scripts = [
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
          'src/shared/i18n.js',
          'src/shared/event-text.js',
          'src/content/queue-logic.js',
          'src/content/overlay-ui.js',
          'src/content/frame-bridge.js',
        ],
        runAt: 'document_start',
        world: 'ISOLATED',
        allFrames: true,
        matchOriginAsFallback: true,
      },
    ];
    // Older installs persist an isolated script list without the language helpers.
    const isolated = existing.find((script) => script.id === ISOLATED_SCRIPT_ID);
    if (isolated && isolated.js?.join() !== scripts[1].js.join()) {
      await chromeApi.scripting.updateContentScripts([scripts[1]]);
    }
    const missing = scripts.filter((script) => !existingIds.includes(script.id));
    if (missing.length) await chromeApi.scripting.registerContentScripts(missing);
  }

  async function syncGlobalBadge(masterEnabled) {
    if (!chromeApi.action) return;
    if (masterEnabled) {
      await chromeApi.action.setBadgeText({ text: '✓' });
      await chromeApi.action.setBadgeBackgroundColor({ color: '#dc2626' });
    } else {
      await chromeApi.action.setBadgeText({ text: '' });
    }
  }

  async function notifyTabs(state, onlyUrl = null) {
    if (!chromeApi.tabs?.query) return;
    const tabs = await chromeApi.tabs.query({});
    const sessions = await storage.getAllTabSessions();
    await Promise.all(
      tabs.map(async (tab) => {
        const url = normalizeUrl(tab.url);
        if (!url || typeof tab.id !== 'number' || (onlyUrl && url !== onlyUrl)) return;
        const session = sessions[tab.id];
        const policy =
          state.urlPolicies[url] ??
          (session?.normalizedUrl === url ? { mode: session.mode, perEventOverrides: {} } : null);
        const mode = state.masterEnabled ? (policy?.mode ?? 'intercept') : 'off';
        const live = await chromeApi.tabs
          .sendMessage(tab.id, {
            type: 'CONFIG_UPDATED',
            normalizedUrl: url,
            mode,
            settings: state.settings,
            urlPolicy: policy,
          })
          .catch(() => null); // Older or restricted documents may have no content script.
        if (chromeApi.action && (mode !== 'intercept' || !live?.ok || live.needsReload)) {
          const text = mode === 'intercept' ? '↻' : '';
          await chromeApi.action.setBadgeText({ tabId: tab.id, text }).catch(() => {});
        }
      })
    );
  }

  async function syncAll(nextEnabled) {
    await ensureDefaultSettingsPersisted();
    const previous = await storage.getLocalState();
    const enabled = nextEnabled ?? previous.masterEnabled;
    const undoRules = await syncDnrDynamicRules(enabled, previous.urlPolicies);
    const undo = [undoRules];
    try {
      undo.push(() => syncContentScripts(previous.masterEnabled));
      await syncContentScripts(enabled);
      if (!enabled) {
        const existing = await dnr.getSessionRules();
        if (existing.length) {
          await dnr.updateSessionRules({ removeRuleIds: existing.map((r) => r.id) });
          undo.push(() => dnr.updateSessionRules({ addRules: existing }));
        }
        const sessions = await storage.getAllTabSessions();
        if (Object.keys(sessions).length) {
          const area = chromeApi.storage.session ?? chromeApi.storage.local;
          await area.set({ tabSessions: {} });
          undo.push(() => area.set({ tabSessions: sessions }));
        }
      }
      if (enabled !== previous.masterEnabled) await storage.setMasterEnabled(enabled);
    } catch (error) {
      const failures = [];
      for (const restore of undo.reverse()) {
        try {
          await restore();
        } catch (err) {
          failures.push(err.message);
        }
      }
      if (failures.length)
        throw new Error(`Could not restore settings. Reload the extension: ${failures.join(', ')}`, { cause: error });
      throw error;
    }
    await syncGlobalBadge(enabled).catch(console.warn);
    return { ...previous, masterEnabled: enabled };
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
    await storage.deleteTabSession(tabId);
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
        const state = await syncAll(enabled);
        await notifyTabs(state);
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
        } else if (typeof tabId === 'number') {
          const ruleId = SESSION_ALLOW_BASE_ID + tabId;
          await storage.setTabSession(tabId, { normalizedUrl, mode, ruleId });
        } else {
          return { ok: false, error: 'Cannot determine current tab' };
        }

        return { ok: true, redirectUrl: targetUrl, normalizedUrl, mode };
      }

      case 'GET_TAB_POLICY': {
        const { masterEnabled, settings, urlPolicies } = await storage.getLocalState();
        const tabId = sender.tab?.id;
        const frameId = sender.frameId ?? 0;
        const topRawUrl = frameId === 0 ? message.url || sender.tab?.url : sender.tab?.url || message.url;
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

        const persisted = topNormalizedUrl ? (urlPolicies[topNormalizedUrl] ?? null) : null;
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
        const { url, mode } = message;
        if (!['intercept', 'bypass'].includes(mode)) return { ok: false, error: 'Invalid mode' };
        const { normalizedUrl, policy } = await storage.setUrlPolicy(url, mode);
        await notifyTabs(await storage.getLocalState(), normalizedUrl);
        return { ok: true, normalizedUrl, policy };
      }

      case 'DELETE_URL_POLICY': {
        const deleted = await storage.deleteUrlPolicy(message.url);
        if (deleted) await notifyTabs(await storage.getLocalState(), normalizeUrl(message.url));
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
        await notifyTabs(updated, scope === 'url' ? normalizeUrl(url) : null);
        return { ok: true, ...updated };
      }

      case 'UPDATE_SETTINGS': {
        const settings = message.patch
          ? { ...(await storage.getLocalState()).settings, ...message.patch }
          : message.settings;
        await storage.saveSettings(settings);
        const updated = await storage.getLocalState();
        await notifyTabs(updated);
        return { ok: true, settings: updated.settings };
      }

      case 'UPDATE_TAB_STATS': {
        const tabId = sender.tab?.id;
        if (typeof tabId === 'number' && chromeApi.action) {
          const blocked = Number(message.blocked || 0);
          const pending = Number(message.pending || 0);
          const text = message.needsReload
            ? '↻'
            : pending > 0
              ? `!${pending}`
              : blocked > 0
                ? String(blocked)
                : '✓';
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
    // Serialize the whole read / browser update / write sequence, including
    // startup and tab cleanup. Frame relays must not wait on a tab they serve.
    syncAll: () => runSerialized(syncAll),
    handleMessage(message, sender) {
      if (['RELAY_TO_FRAME', 'RELAY_TO_TOP_FRAME', 'UPDATE_TAB_STATS'].includes(message?.type)) {
        return handleMessage(message, sender);
      }
      return runSerialized(() => handleMessage(message, sender));
    },
    handleTabRemoved: (id) => runSerialized(() => handleTabRemoved(id)),
    handleBeforeNavigate: (details) => runSerialized(() => handleBeforeNavigate(details)),
  };
}

if (typeof globalThis.chrome !== 'undefined' && globalThis.chrome?.runtime?.id) {
  const controller = createController(globalThis.chrome);
  const { watch, t } = globalThis.__EventGuardI18n;
  watch(() => chrome.action.setTitle({ title: t('actionTitle') }).catch(console.error));

  globalThis.chrome.runtime.onInstalled.addListener(() => {
    controller.syncAll().catch(console.error);
  });

  globalThis.chrome.runtime.onStartup.addListener(() => {
    controller.syncAll().catch(console.error);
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
