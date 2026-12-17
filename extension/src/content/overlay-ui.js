(() => {
  'use strict';

  const i18n = globalThis.__EventGuardI18n;
  const { t, snippetCode } = i18n;

  function describeEvent(eventType) {
    return globalThis.__EventGuardEvents.describe(eventType, i18n.language) ||
      { label: t('custom'), risk: t('customRisk') };
  }

  function mountToRoot(el) {
    if (document.documentElement) {
      document.documentElement.appendChild(el);
      return;
    }
    const obs = new MutationObserver(() => {
      if (document.documentElement) {
        obs.disconnect();
        document.documentElement.appendChild(el);
      }
    });
    obs.observe(document, { childList: true });
  }

  function createHighlighter() {
    let host = null;
    let shadow = null;
    let boxEl = null;
    let labelEl = null;

    function ensureMounted() {
      if (host && host.isConnected) return;
      host = document.createElement('div');
      host.setAttribute('data-eventguard-role', 'highlighter');
      host.style.cssText =
        'position:fixed !important;inset:0 !important;pointer-events:none !important;z-index:2147483647 !important;';
      shadow = host.attachShadow({ mode: 'open' });
      shadow.innerHTML = `
        <style>
          .eg-box {
            position: fixed;
            display: none;
            box-sizing: border-box;
            border: 2.5px solid #ef4444;
            background: rgba(239, 68, 68, 0.11);
            border-radius: 5px;
            box-shadow: 0 0 0 3px rgba(239, 68, 68, 0.24), 0 0 22px rgba(239, 68, 68, 0.45);
            transition: top 0.12s ease, left 0.12s ease, width 0.12s ease, height 0.12s ease;
            pointer-events: none;
          }
          .eg-box.viewport {
            inset: 4px !important;
            width: auto !important;
            height: auto !important;
            border-width: 3px;
            border-style: dashed;
            background: rgba(239, 68, 68, 0.04);
          }
          .eg-tag {
            position: absolute;
            top: -24px;
            left: -2px;
            padding: 2px 8px;
            border-radius: 4px 4px 4px 0;
            background: #ef4444;
            color: #ffffff;
            font: 600 11px/16px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
            white-space: nowrap;
            max-width: 320px;
            overflow: hidden;
            text-overflow: ellipsis;
            box-shadow: 0 2px 8px rgba(0, 0, 0, 0.35);
          }
          .eg-box.viewport .eg-tag {
            top: 8px;
            left: 8px;
            border-radius: 4px;
          }
        </style>
        <div class="eg-box"><span class="eg-tag"></span></div>
      `;
      boxEl = shadow.querySelector('.eg-box');
      labelEl = shadow.querySelector('.eg-tag');
      mountToRoot(host);
    }

    function show({ rect, isVisible, targetKind, targetLabel, eventType }) {
      ensureMounted();
      const tagText = `${targetLabel || '<element>'} · ${eventType || ''}`;

      if (targetKind === 'window' || targetKind === 'document') {
        boxEl.className = 'eg-box viewport';
        boxEl.style.display = 'block';
        boxEl.style.left = '';
        boxEl.style.top = '';
        boxEl.style.width = '';
        boxEl.style.height = '';
        labelEl.textContent = tagText;
        return;
      }

      if (!isVisible || !rect || rect.width <= 0 || rect.height <= 0) {
        boxEl.style.display = 'none';
        return;
      }

      boxEl.className = 'eg-box';
      boxEl.style.display = 'block';
      boxEl.style.left = `${Math.max(0, rect.left - 2)}px`;
      boxEl.style.top = `${Math.max(0, rect.top - 2)}px`;
      boxEl.style.width = `${rect.width + 4}px`;
      boxEl.style.height = `${rect.height + 4}px`;
      labelEl.textContent = tagText;
      if (rect.top < 28) {
        labelEl.style.top = `${rect.height + 4}px`;
      } else {
        labelEl.style.top = '-24px';
      }
    }

    function hide() {
      if (boxEl) boxEl.style.display = 'none';
    }

    function destroy() {
      if (host && host.parentNode) host.parentNode.removeChild(host);
      host = null;
      shadow = null;
      boxEl = null;
      labelEl = null;
    }

    return { show, hide, destroy };
  }

  function createAlertUI({ onDecision, onBatchDecision, onLocate, onSelectCard, onInspectBlockedLog }) {
    let host = null;
    let shadow = null;
    let cards = [];
    let activeIdx = 0;
    let saveError = '';
    let selectedScope = 'once';
    let collapsed = false;
    let logDrawerOpen = false;
    let logLimit = 20;
    let blockedLogs = [];
    let expandedLogId = null;
    const snippetCache = new Map();
    let logRafScheduled = false;
    let stats = { blocked: 0, allowed: 0, pending: 0 };

    function ensureMounted() {
      if (host && host.isConnected) return;
      host = document.createElement('div');
      host.setAttribute('data-eventguard-role', 'alert-ui');
      host.style.cssText =
        'position:fixed !important;right:20px !important;bottom:20px !important;z-index:2147483647 !important;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif !important;';
      shadow = host.attachShadow({ mode: 'open' });
      shadow.innerHTML = `
        <style>
          * { box-sizing: border-box; margin: 0; padding: 0; }
          .eg-card {
            width: 384px;
            max-width: calc(100vw - 32px);
            background: rgba(15, 23, 42, 0.94);
            backdrop-filter: blur(16px);
            -webkit-backdrop-filter: blur(16px);
            border: 1px solid rgba(239, 68, 68, 0.38);
            border-radius: 14px;
            color: #f1f5f9;
            box-shadow: 0 20px 50px rgba(0, 0, 0, 0.52), 0 0 0 1px rgba(255, 255, 255, 0.06) inset;
            overflow: hidden;
            font-size: 13px;
            line-height: 1.5;
          }
          .eg-header {
            display: flex;
            align-items: center;
            justify-content: space-between;
            padding: 11px 14px;
            background: linear-gradient(90deg, rgba(220, 38, 38, 0.22), rgba(15, 23, 42, 0.4));
            border-bottom: 1px solid rgba(255, 255, 255, 0.08);
          }
          .eg-brand {
            display: flex;
            align-items: center;
            gap: 8px;
            font-weight: 700;
            font-size: 13px;
            color: #fecaca;
          }
          .eg-dot {
            width: 8px;
            height: 8px;
            border-radius: 999px;
            background: #ef4444;
            box-shadow: 0 0 8px #ef4444;
          }
          .eg-nav {
            display: flex;
            align-items: center;
            gap: 6px;
          }
          .eg-counter {
            font-size: 11px;
            color: #cbd5e1;
            padding: 2px 7px;
            border-radius: 999px;
            background: rgba(255, 255, 255, 0.08);
            font-variant-numeric: tabular-nums;
          }
          .eg-icon-btn {
            border: 1px solid rgba(255, 255, 255, 0.14);
            background: rgba(255, 255, 255, 0.06);
            color: #e2e8f0;
            border-radius: 6px;
            width: 24px;
            height: 24px;
            cursor: pointer;
            font-size: 12px;
            display: inline-flex;
            align-items: center;
            justify-content: center;
          }
          .eg-icon-btn:hover { background: rgba(255, 255, 255, 0.14); }
          .eg-body { padding: 14px; display: flex; flex-direction: column; gap: 10px; }
          .eg-event-row {
            display: flex;
            align-items: center;
            gap: 8px;
            flex-wrap: wrap;
          }
          .eg-event-pill {
            font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
            font-size: 12px;
            font-weight: 700;
            padding: 3px 9px;
            border-radius: 6px;
            background: rgba(239, 68, 68, 0.2);
            border: 1px solid rgba(239, 68, 68, 0.5);
            color: #fca5a5;
          }
          .eg-badge {
            font-size: 11px;
            padding: 2px 7px;
            border-radius: 999px;
            background: rgba(245, 158, 11, 0.18);
            color: #fcd34d;
            border: 1px solid rgba(245, 158, 11, 0.35);
          }
          .eg-title { font-weight: 600; font-size: 14px; color: #ffffff; }
          .eg-risk { color: #cbd5e1; font-size: 12.5px; }
          .eg-meta {
            background: rgba(2, 6, 23, 0.55);
            border: 1px solid rgba(255, 255, 255, 0.08);
            border-radius: 9px;
            padding: 9px 11px;
            display: flex;
            flex-direction: column;
            gap: 5px;
            font-size: 11.5px;
          }
          .eg-meta-row {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 8px;
          }
          .eg-meta-label { color: #94a3b8; flex-shrink: 0; }
          .eg-meta-val {
            color: #e2e8f0;
            font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
            overflow: hidden;
            text-overflow: ellipsis;
            white-space: nowrap;
            text-align: right;
          }
          .eg-warn-invis {
            color: #fbbf24;
            font-size: 11.5px;
            background: rgba(245, 158, 11, 0.12);
            border-radius: 6px;
            padding: 5px 8px;
          }
          .eg-locate-btn {
            border: 1px solid rgba(239, 68, 68, 0.45);
            background: rgba(239, 68, 68, 0.12);
            color: #fca5a5;
            border-radius: 6px;
            padding: 3px 9px;
            font-size: 11.5px;
            cursor: pointer;
            align-self: flex-start;
          }
          .eg-locate-btn:hover { background: rgba(239, 68, 68, 0.24); }
          .eg-scope {
            display: grid;
            grid-template-columns: repeat(3, 1fr);
            gap: 5px;
            background: rgba(2, 6, 23, 0.5);
            padding: 3px;
            border-radius: 8px;
            border: 1px solid rgba(255, 255, 255, 0.08);
          }
          .eg-scope button {
            border: none;
            background: transparent;
            color: #94a3b8;
            font-size: 11.5px;
            padding: 5px 4px;
            border-radius: 6px;
            cursor: pointer;
            transition: all 0.12s ease;
          }
          .eg-scope button.active {
            background: rgba(59, 130, 246, 0.24);
            color: #93c5fd;
            font-weight: 600;
          }
          .eg-actions {
            display: grid;
            grid-template-columns: 1fr 1fr;
            gap: 8px;
          }
          .eg-btn {
            border: none;
            border-radius: 9px;
            padding: 9px 12px;
            font-size: 13px;
            font-weight: 600;
            cursor: pointer;
            transition: filter 0.12s ease, transform 0.08s ease;
          }
          .eg-btn:active { transform: scale(0.98); }
          .eg-btn-block {
            background: linear-gradient(135deg, #ef4444, #dc2626);
            color: #ffffff;
            box-shadow: 0 4px 14px rgba(220, 38, 38, 0.35);
          }
          .eg-btn-allow {
            background: rgba(30, 41, 59, 0.95);
            color: #e2e8f0;
            border: 1px solid rgba(148, 163, 184, 0.3);
          }
          .eg-btn:hover { filter: brightness(1.08); }
          .eg-batch {
            display: flex;
            justify-content: space-between;
            padding: 8px 14px;
            background: rgba(2, 6, 23, 0.55);
            border-top: 1px solid rgba(255, 255, 255, 0.08);
            font-size: 11.5px;
          }
          .eg-link-btn {
            border: none;
            background: none;
            color: #94a3b8;
            cursor: pointer;
            font-size: 11.5px;
          }
          .eg-link-btn:hover { color: #f8fafc; text-decoration: underline; }
          .eg-pill {
            display: inline-flex;
            align-items: center;
            gap: 8px;
            padding: 7px 12px;
            border-radius: 999px;
            background: rgba(15, 23, 42, 0.9);
            backdrop-filter: blur(12px);
            border: 1px solid rgba(255, 255, 255, 0.14);
            color: #e2e8f0;
            font-size: 12px;
            cursor: pointer;
            box-shadow: 0 8px 24px rgba(0, 0, 0, 0.35);
          }
          .eg-pill.has-pending { border-color: rgba(239, 68, 68, 0.65); }
          .eg-pill-num { font-weight: 700; font-variant-numeric: tabular-nums; }
          .eg-pill-b { color: #f87171; }
          .eg-pill-a { color: #34d399; }
          .eg-pill-p { color: #fbbf24; }
          .eg-log-drawer {
            width: 396px;
            max-width: calc(100vw - 32px);
            background: rgba(15, 23, 42, 0.95);
            backdrop-filter: blur(16px);
            -webkit-backdrop-filter: blur(16px);
            border: 1px solid rgba(239, 68, 68, 0.35);
            border-radius: 14px;
            color: #f1f5f9;
            box-shadow: 0 20px 50px rgba(0, 0, 0, 0.52);
            overflow: hidden;
            margin-bottom: 8px;
          }
          .eg-log-controls {
            display: flex;
            align-items: center;
            gap: 6px;
          }
          .eg-log-select {
            background: rgba(2, 6, 23, 0.7);
            border: 1px solid rgba(148, 163, 184, 0.25);
            color: #cbd5e1;
            border-radius: 6px;
            font-size: 11px;
            padding: 2px 5px;
            outline: none;
          }
          .eg-log-list {
            max-height: 310px;
            overflow-y: auto;
            padding: 8px;
            display: flex;
            flex-direction: column;
            gap: 6px;
          }
          .eg-log-item {
            background: rgba(2, 6, 23, 0.62);
            border: 1px solid rgba(255, 255, 255, 0.07);
            border-radius: 9px;
            overflow: hidden;
          }
          .eg-log-row {
            width: 100%;
            background: none;
            border: none;
            color: #e2e8f0;
            padding: 8px 10px;
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 8px;
            cursor: pointer;
            text-align: left;
            font-size: 12px;
          }
          .eg-log-row:hover { background: rgba(255, 255, 255, 0.04); }
          .eg-log-left {
            display: flex;
            align-items: center;
            gap: 6px;
            min-width: 0;
            flex: 1;
          }
          .eg-kind {
            font-size: 10px;
            font-weight: 700;
            padding: 1px 5px;
            border-radius: 4px;
            flex-shrink: 0;
          }
          .eg-kind-trig {
            background: rgba(239, 68, 68, 0.26);
            color: #fca5a5;
            border: 1px solid rgba(239, 68, 68, 0.5);
          }
          .eg-kind-reg {
            background: rgba(148, 163, 184, 0.14);
            color: #cbd5e1;
            border: 1px solid rgba(148, 163, 184, 0.28);
          }
          .eg-log-ev {
            font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
            font-weight: 700;
            color: #f8fafc;
            flex-shrink: 0;
          }
          .eg-log-target {
            font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
            font-size: 11px;
            color: #94a3b8;
            overflow: hidden;
            text-overflow: ellipsis;
            white-space: nowrap;
          }
          .eg-log-time {
            font-size: 10.5px;
            color: #64748b;
            font-variant-numeric: tabular-nums;
            flex-shrink: 0;
          }
          .eg-snippet-box {
            border-top: 1px solid rgba(255, 255, 255, 0.08);
            padding: 8px 10px;
            background: rgba(2, 6, 23, 0.9);
            display: flex;
            flex-direction: column;
            gap: 6px;
          }
          .eg-snippet-meta {
            font-size: 11px;
            color: #94a3b8;
            display: flex;
            justify-content: space-between;
            gap: 8px;
          }
          .eg-snippet-pre {
            font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
            font-size: 11px;
            line-height: 1.5;
            color: #fca5a5;
            background: rgba(15, 23, 42, 0.85);
            border: 1px solid rgba(239, 68, 68, 0.22);
            border-radius: 6px;
            padding: 7px 8px;
            max-height: 160px;
            overflow: auto;
            white-space: pre-wrap;
            word-break: break-all;
          }
          .eg-log-empty {
            text-align: center;
            color: #64748b;
            font-size: 12px;
            padding: 18px 8px;
          }
          .eg-stack { display: flex; flex-direction: column; align-items: flex-end; }
        </style>
        <div id="root"></div>
      `;
      mountToRoot(host);
    }

    function escapeHtml(str) {
      return String(str || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
    }

    function formatTime(ts) {
      try {
        const d = new Date(ts);
        return d.toTimeString().slice(0, 8);
      } catch {
        return '';
      }
    }

    function renderLogDrawerHtml() {
      if (!logDrawerOpen) return '';
      const visible = blockedLogs.slice(0, logLimit);
      const rowsHtml =
        visible.length === 0
          ? `<div class="eg-log-empty">${t('noLogs')}</div>`
          : visible
              .map((entry) => {
                const isExp = expandedLogId === entry.logId;
                const snip = isExp ? snippetCache.get(entry.logId) : null;
                let snippetHtml = '';
                if (isExp) {
                  if (!snip) {
                    snippetHtml = `<div class="eg-snippet-box"><span class="eg-snippet-meta">${t('loadingCode')}</span></div>`;
                  } else {
                    const isNative = snippetCode(snip).includes('[native code]');
                    snippetHtml = `
                      <div class="eg-snippet-box">
                        <div class="eg-snippet-meta">
                          <span>${t('functionLabel')}${escapeHtml(snip.fnName || t('anonymous'))}</span>
                          <span>${escapeHtml(snip.callsite || entry.callsite || '')}</span>
                        </div>
                        <pre class="eg-snippet-pre">${escapeHtml(snippetCode(snip))}${
                          snip.truncated ? `\n${t('truncated').replace('{n}', Number(snip.totalLength))}` : ''
                        }</pre>
                        ${
                          isNative
                            ? `<div class="eg-snippet-meta">${t('boundHint')}</div>`
                            : ''
                        }
                      </div>
                    `;
                  }
                }
                return `
                  <div class="eg-log-item">
                    <button class="eg-log-row" data-log-id="${escapeHtml(entry.logId)}">
                      <span class="eg-log-left">
                        <span class="eg-kind ${entry.kind === 'triggered' ? 'eg-kind-trig' : 'eg-kind-reg'}">${
                          entry.kind === 'triggered' ? t('trigger') : t('register')
                        }</span>
                        <span class="eg-log-ev">${escapeHtml(entry.eventType)}</span>
                        <span class="eg-log-target" title="${escapeHtml(entry.targetLabel)}">${escapeHtml(entry.targetLabel)}</span>
                      </span>
                      <span class="eg-log-time">${formatTime(entry.timestamp)}</span>
                    </button>
                    ${snippetHtml}
                  </div>
                `;
              })
              .join('');

      return `
        <div class="eg-log-drawer">
          <div class="eg-header">
            <div class="eg-brand">
              <span class="eg-dot"></span>
              <span>${t('logs')}</span>
            </div>
            <div class="eg-log-controls">
              <select class="eg-log-select" id="eg-log-limit" title="${t('limit')}">
                <option value="10" ${logLimit === 10 ? 'selected' : ''}>${t('top10')}</option>
                <option value="20" ${logLimit === 20 ? 'selected' : ''}>${t('top20')}</option>
                <option value="50" ${logLimit === 50 ? 'selected' : ''}>${t('top50')}</option>
              </select>
              <button class="eg-icon-btn" id="eg-log-close" title="${t('collapse')}">—</button>
            </div>
          </div>
          <div class="eg-log-list">${rowsHtml}</div>
        </div>
      `;
    }

    function bindLogDrawerEvents(root) {
      root.querySelector('#eg-log-close')?.addEventListener('click', () => {
        logDrawerOpen = false;
        render();
      });
      root.querySelector('#eg-log-limit')?.addEventListener('change', (e) => {
        logLimit = Number(e.target.value) || 20;
        render();
      });
      root.querySelectorAll('.eg-log-row').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const logId = btn.dataset.logId;
          if (expandedLogId === logId) {
            expandedLogId = null;
            render();
            return;
          }
          expandedLogId = logId;
          render();
          if (!snippetCache.has(logId) && onInspectBlockedLog) {
            const entry = blockedLogs.find((e) => e.logId === logId);
            if (entry) {
              const snippet = await onInspectBlockedLog(entry);
              snippetCache.set(logId, snippet);
              if (expandedLogId === logId && logDrawerOpen) {
                render();
              }
            }
          }
        });
      });
    }

    function render() {
      ensureMounted();
      const root = shadow.getElementById('root');
      root.lang = i18n.language;

      if (cards.length === 0 || collapsed) {
        const showPill = stats.blocked > 0 || stats.allowed > 0 || cards.length > 0 || blockedLogs.length > 0;
        if (!showPill) {
          root.innerHTML = '';
          return;
        }
        root.innerHTML = `
          <div class="eg-stack">
            ${renderLogDrawerHtml()}
            <button class="eg-pill ${cards.length > 0 ? 'has-pending' : ''}" id="eg-expand" title="${t('expand')}">
              <span class="eg-dot"></span>
              <span>EventGuard</span>
              <span>${t('shortBlock')} <b class="eg-pill-num eg-pill-b">${stats.blocked}</b></span>
              <span>${t('shortAllow')} <b class="eg-pill-num eg-pill-a">${stats.allowed}</b></span>
              ${cards.length > 0 ? `<span>${t('shortAsk')} <b class="eg-pill-num eg-pill-p">${cards.length}</b></span>` : ''}
              <span style="color:#94a3b8;font-size:11px;">${logDrawerOpen ? '▾' : '▸'}</span>
            </button>
          </div>
        `;
        bindLogDrawerEvents(root);
        const expandBtn = root.querySelector('#eg-expand');
        if (expandBtn) {
          expandBtn.addEventListener('click', () => {
            if (cards.length > 0 && collapsed) {
              collapsed = false;
              logDrawerOpen = false;
              render();
              onSelectCard?.(cards[activeIdx]);
            } else {
              logDrawerOpen = !logDrawerOpen;
              render();
            }
          });
        }
        return;
      }

      activeIdx = Math.min(activeIdx, cards.length - 1);
      const card = cards[activeIdx];
      const info = describeEvent(card.eventType);
      const isSubFrame = card.frameId && card.frameId !== 0;

      root.innerHTML = `
        <div class="eg-card">
          <div class="eg-header">
            <div class="eg-brand">
              <span class="eg-dot"></span>
              <span>${t('prompt')}</span>
            </div>
            <div class="eg-nav">
              <span class="eg-counter">${activeIdx + 1} / ${cards.length}</span>
              ${
                cards.length > 1
                  ? `<button class="eg-icon-btn" id="eg-prev" title="${t('prev')}">‹</button>
                     <button class="eg-icon-btn" id="eg-next" title="${t('next')}">›</button>`
                  : ''
              }
              <button class="eg-icon-btn" id="eg-collapse" title="${t('collapse')}">—</button>
            </div>
          </div>

          <div class="eg-body">
            <div class="eg-event-row">
              <span class="eg-event-pill">${escapeHtml(card.eventType)}</span>
              <span class="eg-title">${escapeHtml(info.label)}</span>
              ${card.count > 1 ? `<span class="eg-badge">×${card.count} ${t('bindings')}</span>` : ''}
              ${card.isGroup ? `<span class="eg-badge">${card.targetCount} ${t('targets')}</span>` : ''}
            </div>

            <p class="eg-risk">${escapeHtml(info.risk)}</p>
            ${saveError ? `<p role="alert" style="color:#fca5a5">${escapeHtml(t('retry') + saveError)}</p>` : ''}

            <div class="eg-meta">
              <div class="eg-meta-row">
                <span class="eg-meta-label">${t('target')}</span>
                <span class="eg-meta-val" title="${escapeHtml(card.targetLabel)}">${escapeHtml(card.targetLabel)}</span>
              </div>
              <div class="eg-meta-row">
                <span class="eg-meta-label">${t('method')}</span>
                <span class="eg-meta-val">${card.method === 'onprop' ? `on${escapeHtml(card.eventType)} ${t('property')}` : 'addEventListener'}</span>
              </div>
              ${
                card.callsite
                  ? `<div class="eg-meta-row">
                       <span class="eg-meta-label">${t('source')}</span>
                       <span class="eg-meta-val" title="${escapeHtml(card.callsite)}">${escapeHtml(card.callsite)}</span>
                     </div>`
                  : ''
              }
              ${
                isSubFrame
                  ? `<div class="eg-meta-row">
                       <span class="eg-meta-label">${t('iframe')}</span>
                       <span class="eg-meta-val">${escapeHtml(card.frameOrigin || t('child'))}</span>
                     </div>`
                  : ''
              }
            </div>

            ${
              !card.isVisible && card.targetKind === 'element'
                ? `<div class="eg-warn-invis">${t('invisible')}</div>`
                : `<button class="eg-locate-btn" id="eg-locate">${t('locate')}</button>`
            }

            <div class="eg-scope" role="radiogroup">
              <button data-scope="once" class="${selectedScope === 'once' ? 'active' : ''}">${t('once')}</button>
              <button data-scope="url" class="${selectedScope === 'url' ? 'active' : ''}">${t('urlScope')}</button>
              <button data-scope="global" class="${selectedScope === 'global' ? 'active' : ''}">${t('globalScope')}</button>
            </div>

            <div class="eg-actions">
              <button class="eg-btn eg-btn-block" id="eg-block">${t('blockListener')}</button>
              <button class="eg-btn eg-btn-allow" id="eg-allow">${t('allowListener')}</button>
            </div>
          </div>

          ${
            cards.length > 1
              ? `<div class="eg-batch">
                   <button class="eg-link-btn" id="eg-block-all">${t('blockAll')} (${cards.length})</button>
                   <button class="eg-link-btn" id="eg-allow-all">${t('allowAll')} (${cards.length})</button>
                 </div>`
              : ''
          }
        </div>
      `;

      root.querySelector('#eg-prev')?.addEventListener('click', () => {
        activeIdx = (activeIdx - 1 + cards.length) % cards.length;
        render();
        onSelectCard?.(cards[activeIdx]);
      });
      root.querySelector('#eg-next')?.addEventListener('click', () => {
        activeIdx = (activeIdx + 1) % cards.length;
        render();
        onSelectCard?.(cards[activeIdx]);
      });
      root.querySelector('#eg-collapse')?.addEventListener('click', () => {
        collapsed = true;
        render();
        onSelectCard?.(null);
      });
      root.querySelector('#eg-locate')?.addEventListener('click', () => {
        onLocate?.(card);
      });
      root.querySelectorAll('.eg-scope button').forEach((btn) => {
        btn.addEventListener('click', () => {
          selectedScope = btn.dataset.scope;
          render();
        });
      });
      root.querySelector('#eg-block')?.addEventListener('click', () => {
        onDecision?.(card, 'block', selectedScope);
      });
      root.querySelector('#eg-allow')?.addEventListener('click', () => {
        onDecision?.(card, 'allow', selectedScope);
      });
      root.querySelector('#eg-block-all')?.addEventListener('click', () => {
        onBatchDecision?.('block');
      });
      root.querySelector('#eg-allow-all')?.addEventListener('click', () => {
        onBatchDecision?.('allow');
      });
    }

    function showError(message) {
      if (!host || !cards.length) return;
      saveError = message;
      render();
    }

    function updateQueue(nextCards) {
      saveError = '';
      const hadCards = cards.length > 0;
      cards = nextCards;
      if (!hadCards && cards.length > 0) collapsed = false;
      activeIdx = Math.min(activeIdx, Math.max(0, cards.length - 1));
      render();
      if (!collapsed && cards.length > 0) {
        onSelectCard?.(cards[activeIdx]);
      } else {
        onSelectCard?.(null);
      }
    }

    function updateStats(nextStats) {
      stats = { ...nextStats };
      if (collapsed || cards.length === 0) {
        render();
      }
    }

    function updateBlockedLogs(nextLogs) {
      blockedLogs = Array.isArray(nextLogs) ? nextLogs.slice() : [];
      // Zero DOM work while log drawer is collapsed!
      if (!logDrawerOpen) return;
      if (logRafScheduled) return;
      logRafScheduled = true;
      requestAnimationFrame(() => {
        logRafScheduled = false;
        if (logDrawerOpen && (cards.length === 0 || collapsed)) {
          render();
        }
      });
    }

    function destroy() {
      cards = [];
      activeIdx = 0;
      collapsed = logDrawerOpen = false;
      selectedScope = 'once';
      expandedLogId = null;
      blockedLogs = [];
      snippetCache.clear();
      stats = { blocked: 0, allowed: 0, pending: 0 };
      if (host && host.parentNode) host.parentNode.removeChild(host);
      host = null;
      shadow = null;
    }

    i18n.watch(() => {
      if (host) render();
    });

    return { updateQueue, updateStats, updateBlockedLogs, showError, destroy };
  }

  globalThis.__EventGuardUI = {
    createHighlighter,
    createAlertUI,
    describeEvent,
  };
})();
