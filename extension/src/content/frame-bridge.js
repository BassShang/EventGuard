(() => {
  'use strict';

  if (globalThis.__EVENT_GUARD_BRIDGE_INIT__) return;
  globalThis.__EVENT_GUARD_BRIDGE_INIT__ = true;

  const isTopFrame = window === window.top;
  const nonce =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `n-${Date.now()}-${Math.random().toString(36).slice(2)}`;

  const highlighter = globalThis.__EventGuardUI.createHighlighter();
  const queueState = isTopFrame ? globalThis.__EventGuardQueue.createQueueState() : null;

  let currentMode = 'booting';
  let currentSettings = null;
  let currentUrlPolicy = null;
  let topNormalizedUrl = isTopFrame ? normalizeSelfUrl(window.location.href) : null;
  let myFrameId = isTopFrame ? 0 : null;
  let activeHighlightCard = null;
  let activeHighlightFrameId = 0;
  let inspectReqCounter = 1;
  let snippetReqCounter = 1;
  const MAX_BLOCKED_LOGS = 50;
  const blockedLogs = []; // newest first, bounded
  const pendingInspects = new Map();
  const pendingSnippets = new Map();
  let liveStats = { blocked: 0, allowed: 0, pending: 0 };
  let readyFrameToken = null;
  let configReadyPayload = null;
  let rafScrollScheduled = false;

  function normalizeSelfUrl(rawUrl) {
    try {
      const u = new URL(rawUrl);
      if (u.protocol !== 'http:' && u.protocol !== 'https:' && u.protocol !== 'file:') return null;
      u.hash = '';
      return u.href;
    } catch {
      return null;
    }
  }

  function postToMain(payload) {
    window.postMessage({ __eg: 'BRIDGE', nonce, ...payload }, '*');
  }

  function tryDeliverInitConfig() {
    if (!readyFrameToken || !configReadyPayload) return;
    window.postMessage(
      {
        __eg: 'BRIDGE',
        type: 'INIT_CONFIG',
        frameToken: readyFrameToken,
        nonce,
        mode: configReadyPayload.mode,
        settings: configReadyPayload.settings,
        urlPolicy: configReadyPayload.urlPolicy,
      },
      '*'
    );
    if (configReadyPayload.mode === 'bypass' || configReadyPayload.mode === 'off') {
      highlighter.hide();
      alertUI?.destroy();
    }
  }

  function recordBlockedLog(entry) {
    blockedLogs.unshift(entry);
    if (blockedLogs.length > MAX_BLOCKED_LOGS) {
      blockedLogs.length = MAX_BLOCKED_LOGS;
    }
    if (isTopFrame) {
      alertUI?.updateBlockedLogs?.(blockedLogs);
    }
  }

  function requestSnippetLocal(logId) {
    return new Promise((resolve) => {
      const requestId = `snip-${snippetReqCounter++}`;
      const timer = setTimeout(() => {
        pendingSnippets.delete(requestId);
        resolve({
          code: '// 读取源码超时',
          fnName: '',
          truncated: false,
          totalLength: 0,
          callsite: '',
        });
      }, 2000);
      pendingSnippets.set(requestId, (snippet) => {
        clearTimeout(timer);
        resolve(snippet);
      });
      postToMain({ type: 'GET_BLOCKED_SNIPPET', requestId, logId });
    });
  }

  async function requestSnippet(logId, frameId = 0) {
    if ((frameId ?? 0) === 0 || !isTopFrame) {
      return requestSnippetLocal(logId);
    }
    try {
      const res = await chrome.runtime.sendMessage({
        type: 'RELAY_TO_FRAME',
        targetFrameId: frameId,
        payload: { type: 'SUBFRAME_GET_SNIPPET', logId },
      });
      if (res?.ok && res.snippet) return res.snippet;
    } catch {
      // ignore
    }
    return {
      code: '// 无法跨框架读取该子 iframe 的源码片段',
      fnName: '',
      truncated: false,
      totalLength: 0,
      callsite: '',
    };
  }

  function requestInspectLocal(recordId, scrollIntoView, eventType) {
    const requestId = `insp-${inspectReqCounter++}`;
    pendingInspects.set(requestId, { eventType });
    postToMain({
      type: 'INSPECT_TARGET',
      requestId,
      recordId,
      scrollIntoView: Boolean(scrollIntoView),
    });
  }

  function highlightCard(card, scrollIntoView = false) {
    const prevFrameId = activeHighlightFrameId;
    activeHighlightCard = card;
    const nextFrameId = card ? (card.frameId ?? 0) : 0;

    if (isTopFrame && prevFrameId !== 0 && prevFrameId !== nextFrameId) {
      chrome.runtime
        .sendMessage({
          type: 'RELAY_TO_FRAME',
          targetFrameId: prevFrameId,
          payload: { type: 'SUBFRAME_HIDE_HIGHLIGHT' },
        })
        .catch(() => {});
    }

    activeHighlightFrameId = nextFrameId;

    if (!card) {
      highlighter.hide();
      return;
    }

    const firstRec = card.records[0];
    if (!firstRec) {
      highlighter.hide();
      return;
    }

    if (nextFrameId === 0) {
      requestInspectLocal(firstRec.id, scrollIntoView, card.eventType);
    } else {
      highlighter.hide();
      chrome.runtime
        .sendMessage({
          type: 'RELAY_TO_FRAME',
          targetFrameId: nextFrameId,
          payload: {
            type: 'SUBFRAME_HIGHLIGHT',
            recordId: firstRec.id,
            eventType: card.eventType,
            scrollIntoView: Boolean(scrollIntoView),
          },
        })
        .catch(() => {});
    }
  }

  function dispatchResolvedRecords(resolvedRecords, decision) {
    const byFrame = new Map();
    for (const r of resolvedRecords) {
      const fId = r.frameId ?? 0;
      if (!byFrame.has(fId)) byFrame.set(fId, []);
      byFrame.get(fId).push(r.id);
    }

    for (const [fId, recordIds] of byFrame.entries()) {
      if (fId === 0) {
        postToMain({ type: 'RESOLVE_ASK', recordIds, decision });
      } else {
        chrome.runtime
          .sendMessage({
            type: 'RELAY_TO_FRAME',
            targetFrameId: fId,
            payload: { type: 'SUBFRAME_RESOLVE_ASK', recordIds, decision },
          })
          .catch(() => {});
      }
    }
  }

  const alertUI = isTopFrame
    ? globalThis.__EventGuardUI.createAlertUI({
        onDecision(card, decision, scope) {
          const result = queueState.resolveCard(card.cardId, decision, scope);
          dispatchResolvedRecords(result.resolvedRecords, decision);

          if (scope === 'url' || scope === 'global') {
            const currentUrl = normalizeSelfUrl(window.location.href);
            chrome.runtime
              .sendMessage({
                type: 'SET_EVENT_RULE',
                scope,
                url: currentUrl,
                eventType: card.eventType,
                action: decision,
              })
              .catch(() => {});
          }

          alertUI.updateQueue(queueState.getCards());
        },
        onBatchDecision(decision) {
          const result = queueState.resolveAll(decision);
          dispatchResolvedRecords(result.resolvedRecords, decision);
          alertUI.updateQueue(queueState.getCards());
        },
        onLocate(card) {
          highlightCard(card, true);
        },
        onSelectCard(card) {
          highlightCard(card, false);
        },
        onInspectBlockedLog(entry) {
          return requestSnippet(entry.logId, entry.frameId ?? 0);
        },
      })
    : null;

  function scheduleScrollSync() {
    if (rafScrollScheduled || !activeHighlightCard) return;
    rafScrollScheduled = true;
    requestAnimationFrame(() => {
      rafScrollScheduled = false;
      if (activeHighlightCard && (activeHighlightCard.frameId ?? 0) === 0) {
        const firstRec = activeHighlightCard.records[0];
        if (firstRec) requestInspectLocal(firstRec.id, false, activeHighlightCard.eventType);
      }
    });
  }

  window.addEventListener('scroll', scheduleScrollSync, true);
  window.addEventListener('resize', scheduleScrollSync, true);

  // Listen to MAIN world messages
  window.addEventListener(
    'message',
    (event) => {
      if (event.source !== window) return;
      const msg = event.data;
      if (!msg || msg.__eg !== 'MAIN') return;

      if (msg.type === 'READY') {
        readyFrameToken = msg.frameToken;
        tryDeliverInitConfig();
        return;
      }

      if (msg.nonce !== nonce) return;

      if (msg.type === 'ASK_REGISTERED') {
        const record = {
          ...msg.record,
          frameId: myFrameId ?? 0,
          frameOrigin: window.location.origin,
        };
        if (isTopFrame) {
          queueState.enqueue(record);
          alertUI.updateQueue(queueState.getCards());
        } else {
          chrome.runtime
            .sendMessage({
              type: 'RELAY_TO_TOP_FRAME',
              payload: { type: 'SUBFRAME_ASK', record },
            })
            .catch(() => {});
        }
        return;
      }

      if (msg.type === 'STATS') {
        liveStats = { ...msg.stats };
        if (isTopFrame) {
          alertUI.updateStats(liveStats);
          chrome.runtime
            .sendMessage({
              type: 'UPDATE_TAB_STATS',
              blocked: liveStats.blocked,
              allowed: liveStats.allowed,
              pending: queueState.getCards().length,
            })
            .catch(() => {});
        }
        return;
      }

      if (msg.type === 'BLOCKED_LOG_ENTRY') {
        const entry = {
          ...msg.entry,
          frameId: myFrameId ?? 0,
          frameOrigin: window.location.origin,
        };
        if (isTopFrame) {
          recordBlockedLog(entry);
        } else {
          chrome.runtime
            .sendMessage({
              type: 'RELAY_TO_TOP_FRAME',
              payload: { type: 'SUBFRAME_BLOCKED_LOG', entry },
            })
            .catch(() => {});
        }
        return;
      }

      if (msg.type === 'BLOCKED_SNIPPET') {
        const resolve = pendingSnippets.get(msg.requestId);
        if (resolve) {
          pendingSnippets.delete(msg.requestId);
          resolve({
            code: msg.code,
            fnName: msg.fnName,
            truncated: Boolean(msg.truncated),
            totalLength: msg.totalLength ?? 0,
            callsite: msg.callsite || '',
          });
        }
        return;
      }

      if (msg.type === 'HIGHLIGHT_DATA') {
        const meta = pendingInspects.get(msg.requestId);
        pendingInspects.delete(msg.requestId);
        highlighter.show({
          rect: msg.rect,
          isVisible: msg.isVisible,
          targetKind: msg.targetKind,
          targetLabel: msg.targetLabel,
          eventType: meta?.eventType || activeHighlightCard?.eventType || '',
        });
      }
    },
    true
  );

  // Listen to background / popup / top-frame messages
  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message || typeof message.type !== 'string') return false;

    if (message.type === 'GET_LIVE_STATS') {
      if (!isTopFrame) return false;
      sendResponse({
        ok: true,
        mode: currentMode,
        stats: {
          blocked: liveStats.blocked,
          allowed: liveStats.allowed,
          pending: queueState ? queueState.getCards().length : 0,
        },
      });
      return false;
    }

    if (message.type === 'GET_BLOCKED_LOGS') {
      if (!isTopFrame) return false;
      const limit = Math.max(1, Math.min(MAX_BLOCKED_LOGS, Number(message.limit) || 20));
      sendResponse({
        ok: true,
        logs: blockedLogs.slice(0, limit),
        total: blockedLogs.length,
      });
      return false;
    }

    if (message.type === 'GET_BLOCKED_SNIPPET') {
      if (!isTopFrame) return false;
      requestSnippet(message.logId, message.frameId ?? 0)
        .then((snippet) => sendResponse({ ok: true, snippet }))
        .catch(() => sendResponse({ ok: false }));
      return true;
    }

    if (message.type === 'SUBFRAME_BLOCKED_LOG' && isTopFrame) {
      const entry = {
        ...message.entry,
        frameId: message.fromFrameId ?? message.entry.frameId ?? 1,
      };
      recordBlockedLog(entry);
      return false;
    }

    if (message.type === 'SUBFRAME_GET_SNIPPET' && !isTopFrame) {
      requestSnippetLocal(message.logId)
        .then((snippet) => sendResponse({ ok: true, snippet }))
        .catch(() => sendResponse({ ok: false }));
      return true;
    }

    if (message.type === 'CONFIG_UPDATED') {
      if (isTopFrame) {
        topNormalizedUrl = normalizeSelfUrl(window.location.href) || topNormalizedUrl;
      }
      currentSettings = message.settings || currentSettings;
      if (!message.masterEnabled) {
        currentMode = 'off';
        highlightCard(null);
        alertUI?.destroy();
        postToMain({ type: 'UPDATE_CONFIG', mode: 'off', settings: currentSettings, urlPolicy: null });
      } else {
        if (topNormalizedUrl && message.urlPolicies && topNormalizedUrl in message.urlPolicies) {
          currentUrlPolicy = message.urlPolicies[topNormalizedUrl];
        }
        postToMain({
          type: 'UPDATE_CONFIG',
          mode: currentMode,
          settings: currentSettings,
          urlPolicy: currentUrlPolicy,
        });
        if (isTopFrame && queueState) {
          const resolveCardAction = (card) => {
            const ov = currentUrlPolicy?.perEventOverrides?.[card.eventType];
            const base =
              ov ?? currentSettings?.eventRules?.[card.eventType] ?? currentSettings?.defaultAction ?? 'ask';
            if (
              card.eventType === 'blur' &&
              !ov &&
              currentSettings?.blurScope !== 'all' &&
              card.targetKind !== 'window' &&
              card.targetKind !== 'document'
            ) {
              return 'allow';
            }
            return base;
          };
          const remaining = queueState.pruneByPredicate((c) => resolveCardAction(c) === 'ask');
          alertUI.updateQueue(remaining);
        }
      }
      return false;
    }

    if (message.type === 'TAB_POLICY_UPDATED') {
      currentMode = message.mode;
      currentSettings = message.settings || currentSettings;
      currentUrlPolicy = message.urlPolicy || null;
      if (currentMode === 'bypass' || currentMode === 'off') {
        highlighter.hide();
        alertUI?.destroy();
      }
      postToMain({
        type: 'UPDATE_CONFIG',
        mode: currentMode,
        settings: currentSettings,
        urlPolicy: currentUrlPolicy,
      });
      return false;
    }

    if (message.type === 'SUBFRAME_ASK' && isTopFrame) {
      const rec = {
        ...message.record,
        frameId: message.fromFrameId ?? message.record.frameId ?? 1,
        frameOrigin: message.fromFrameUrl
          ? (() => {
              try {
                return new URL(message.fromFrameUrl).origin;
              } catch {
                return message.fromFrameUrl;
              }
            })()
          : message.record.frameOrigin,
      };
      queueState.enqueue(rec);
      alertUI.updateQueue(queueState.getCards());
      return false;
    }

    if (message.type === 'SUBFRAME_HIGHLIGHT' && !isTopFrame) {
      requestInspectLocal(message.recordId, message.scrollIntoView, message.eventType);
      return false;
    }

    if (message.type === 'SUBFRAME_HIDE_HIGHLIGHT' && !isTopFrame) {
      highlighter.hide();
      return false;
    }

    if (message.type === 'SUBFRAME_RESOLVE_ASK' && !isTopFrame) {
      highlighter.hide();
      postToMain({
        type: 'RESOLVE_ASK',
        recordIds: message.recordIds,
        decision: message.decision,
      });
      return false;
    }

    return false;
  });

  // Fast-path config hydration: top frame reads storage.local directly (~1-3ms)
  async function bootstrapConfig() {
    if (isTopFrame) {
      try {
        const local = await chrome.storage.local.get(['masterEnabled', 'settings', 'urlPolicies']);
        if (!local.masterEnabled) {
          currentMode = 'off';
          configReadyPayload = { mode: 'off', settings: local.settings || null, urlPolicy: null };
          tryDeliverInitConfig();
          return;
        }
        const norm = normalizeSelfUrl(window.location.href);
        topNormalizedUrl = norm;
        const persisted = norm ? local.urlPolicies?.[norm] : null;
        if (persisted && local.settings) {
          currentMode = persisted.mode;
          currentSettings = local.settings;
          currentUrlPolicy = persisted;
          configReadyPayload = {
            mode: currentMode,
            settings: currentSettings,
            urlPolicy: currentUrlPolicy,
          };
          tryDeliverInitConfig();
          return;
        }
      } catch {
        // Fall through to service worker query
      }
    }

    try {
      const res = await chrome.runtime.sendMessage({
        type: 'GET_TAB_POLICY',
        url: window.location.href,
      });
      if (res && res.ok) {
        myFrameId = res.frameId ?? (isTopFrame ? 0 : 1);
        topNormalizedUrl = res.topNormalizedUrl || topNormalizedUrl;
        currentMode = res.mode;
        currentSettings = res.settings;
        currentUrlPolicy = res.urlPolicy;
        configReadyPayload = {
          mode: currentMode,
          settings: currentSettings,
          urlPolicy: currentUrlPolicy,
        };
        tryDeliverInitConfig();
      }
    } catch {
      // Security-first fallback if SW unavailable
      currentMode = 'intercept';
      configReadyPayload = { mode: 'intercept', settings: null, urlPolicy: null };
      tryDeliverInitConfig();
    }
  }

  // Proactively ping hook-main.js in case its initial READY fired before our listener attached
  window.postMessage({ __eg: 'BRIDGE', type: 'PING' }, '*');
  bootstrapConfig();
})();
