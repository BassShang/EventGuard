(() => {
  'use strict';

  if (globalThis.__EVENT_GUARD_BRIDGE_INIT__) return;
  globalThis.__EVENT_GUARD_BRIDGE_INIT__ = true;

  const { t, diagnostic } = globalThis.__EventGuardI18n;
  const isTopFrame = window === window.top;
  const nonce =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `n-${Date.now()}-${Math.random().toString(36).slice(2)}`;

  const highlighter = globalThis.__EventGuardUI.createHighlighter();
  const queueState = isTopFrame ? globalThis.__EventGuardQueue.createQueueState() : null;

  let currentMode = 'booting';
  let initSent = false;
  let pendingConfig = null;
  let needsReload = false;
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
    if (initSent || !readyFrameToken || !configReadyPayload) return;
    const { mode, settings, urlPolicy } = pendingConfig ?? configReadyPayload;
    pendingConfig = configReadyPayload = null;
    initSent = true;
    currentMode = mode;
    postToMain({ type: 'INIT_CONFIG', frameToken: readyFrameToken, mode, settings, urlPolicy });
  }

  function applyConfig(message) {
    const { mode, settings, urlPolicy } = message;
    if (!initSent) {
      pendingConfig = message;
      return;
    }
    // Restoring native listeners is irreversible for existing registrations.
    // New ones are wrapped again immediately. Never silently reload form data.
    if (mode === 'intercept' && currentMode !== 'intercept') needsReload = true;
    currentMode = mode;
    if (mode !== 'intercept') {
      needsReload = false;
      liveStats = { blocked: 0, allowed: 0, pending: 0 };
      queueState?.resolveAll('allow');
      blockedLogs.length = 0;
      pendingInspects.clear();
      highlightCard(null);
      alertUI?.destroy();
    }
    postToMain({ type: 'UPDATE_CONFIG', mode, settings, urlPolicy });
  }

  function cancelRequest(frameId, recordId) {
    if (queueState.cancelRecord(frameId, recordId)) alertUI.updateQueue(queueState.getCards());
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
          sourceError: 'timeout',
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
      sourceError: 'frameError',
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
    pendingInspects.clear();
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
        async onDecision(card, decision, scope) {
          if (scope === 'url' || scope === 'global') {
            try {
              const response = await chrome.runtime.sendMessage({
                type: 'SET_EVENT_RULE',
                scope,
                url: normalizeSelfUrl(window.location.href),
                eventType: card.eventType,
                action: decision,
              });
              if (!response?.ok) throw new Error(diagnostic(response?.error) || t('unconfirmed'));
              // CONFIG_UPDATED reconciles the registrations in every affected frame.
            } catch (error) {
              alertUI.showError(error.message);
            }
            return;
          }
          const result = queueState.resolveCard(card.cardId, decision, scope);
          dispatchResolvedRecords(result.resolvedRecords, decision);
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

      if (msg.nonce !== nonce || currentMode !== 'intercept') return;

      if (msg.type === 'ASK_CANCELLED') {
        if (isTopFrame) cancelRequest(0, msg.recordId);
        else
          chrome.runtime
            .sendMessage({
              type: 'RELAY_TO_TOP_FRAME',
              payload: { type: 'SUBFRAME_CANCEL', recordId: msg.recordId },
            })
            .catch(() => {});
        return;
      }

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
              needsReload,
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
            sourceError: msg.sourceError,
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
        if (!meta) return;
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
        needsReload,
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
      if (isTopFrame && message.normalizedUrl !== normalizeSelfUrl(window.location.href)) return false;
      applyConfig(message);
      if (isTopFrame) sendResponse({ ok: true, needsReload });
      return false;
    }

    if (message.type === 'SUBFRAME_CANCEL' && isTopFrame) {
      cancelRequest(message.fromFrameId, message.recordId);
      return false;
    }

    if (message.type === 'SUBFRAME_ASK' && isTopFrame && currentMode !== 'off' && currentMode !== 'bypass') {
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
      pendingInspects.clear();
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

  async function bootstrapConfig() {
    try {
      if (isTopFrame) {
        const local = await chrome.storage.local.get(['masterEnabled', 'settings', 'urlPolicies']);
        const policy = local.urlPolicies?.[normalizeSelfUrl(window.location.href)];
        if (!local.masterEnabled || (policy && local.settings)) {
          configReadyPayload = {
            mode: local.masterEnabled ? policy.mode : 'off',
            settings: local.settings,
            urlPolicy: policy || null,
          };
        }
      }
    } catch {
      // Fall through to the background controller.
    }
    if (!configReadyPayload) {
      try {
        const res = await chrome.runtime.sendMessage({ type: 'GET_TAB_POLICY', url: window.location.href });
        if (!res?.ok) throw new Error('Policy unavailable');
        myFrameId = res.frameId;
        configReadyPayload = res;
      } catch {
        configReadyPayload = { mode: 'intercept', settings: null, urlPolicy: null };
      }
    }
    tryDeliverInitConfig();
  }

  // Proactively ping hook-main.js in case its initial READY fired before our listener attached
  window.postMessage({ __eg: 'BRIDGE', type: 'PING' }, '*');
  bootstrapConfig();
})();
