(() => {
  'use strict';

  const INSTALLED_SYM = Symbol.for('eventguard.installed');
  if (window[INSTALLED_SYM]) return;
  try {
    Object.defineProperty(window, INSTALLED_SYM, {
      value: true,
      configurable: true,
      enumerable: false,
      writable: false,
    });
  } catch {
    return;
  }

  const nativeAdd = EventTarget.prototype.addEventListener;
  const nativeRemove = EventTarget.prototype.removeEventListener;
  const nativePostMessage = window.postMessage.bind(window);

  const CORE_BOOT_BLOCK = new Set([
    'visibilitychange',
    'webkitvisibilitychange',
    'blur',
    'beforeunload',
    'pagehide',
    'unload',
  ]);

  const BOOT_LIFECYCLE_ALLOW = new Set([
    'DOMContentLoaded',
    'readystatechange',
    'load',
  ]);

  const frameToken = `eg-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

  let state = {
    mode: 'booting', // 'booting' | 'intercept' | 'bypass' | 'off'
    nonce: null,
    settings: null,
    urlPolicy: null,
    restored: false,
  };

  let nextRecordId = 1;
  let nextTargetId = 1;
  let nextLogId = 1;
  const MAX_BLOCKED_LOGS = 50;
  const MAX_SNIPPET_CHARS = 1500;
  const blockedLogs = []; // newest first, bounded to MAX_BLOCKED_LOGS
  const blockedLogMap = new Map(); // logId -> internal log record
  const pendingBootLogs = []; // emitted once INIT_CONFIG confirms intercept
  const targetIdMap = new WeakMap();
  const listenerStore = new WeakMap(); // target -> Map<type, Array<Entry>>
  const onPropStore = new WeakMap(); // target -> Map<propName, { raw, entry }>
  const wrappedTargets = new Set(); // WeakRef<EventTarget> for clean unwrapping on bypass
  const wrappedTargetSeen = new WeakSet();
  const recordMap = new Map(); // id -> { entry, targetRef }
  const bootedRecords = [];
  const savedDescriptors = [];
  const activeCaptureBlockers = new Map(); // eventType -> fn
  const stats = { blocked: 0, allowed: 0, pending: 0 };

  let origHiddenDesc = null;
  let origVisStateDesc = null;
  let origHasFocus = null;
  let spoofActive = false;

  function isDomTarget(target) {
    if (!target || typeof target !== 'object') return false;
    if (target === window || target === document) return true;
    if (typeof Node !== 'undefined' && target instanceof Node) return true;
    if (typeof ShadowRoot !== 'undefined' && target instanceof ShadowRoot) return true;
    return false;
  }

  function getTargetKind(target) {
    if (target === window) return 'window';
    if (target === document) return 'document';
    if (typeof ShadowRoot !== 'undefined' && target instanceof ShadowRoot) return 'shadow';
    return 'element';
  }

  function getTargetKey(target) {
    if (target === window) return 'window';
    if (target === document) return 'document';
    let id = targetIdMap.get(target);
    if (!id) {
      id = `el-${nextTargetId++}`;
      targetIdMap.set(target, id);
    }
    return id;
  }

  function getTargetLabel(target) {
    if (target === window) return 'window (全局窗口)';
    if (target === document) return 'document (整个文档)';
    if (typeof ShadowRoot !== 'undefined' && target instanceof ShadowRoot) return '#shadow-root';
    try {
      const tag = (target.tagName || 'node').toLowerCase();
      const idPart = target.id ? `#${target.id}` : '';
      let clsPart = '';
      if (typeof target.className === 'string' && target.className.trim()) {
        clsPart = '.' + target.className.trim().split(/\s+/).slice(0, 2).join('.');
      }
      return `<${tag}${idPart}${clsPart}>`;
    } catch {
      return '<element>';
    }
  }

  function measureTarget(target) {
    const kind = getTargetKind(target);
    if (kind === 'window' || kind === 'document') {
      return { rect: null, isVisible: true };
    }
    try {
      if (target.isConnected === false) {
        return { rect: null, isVisible: false };
      }
      if (typeof target.getBoundingClientRect === 'function') {
        const r = target.getBoundingClientRect();
        const isVisible = r.width > 0 && r.height > 0;
        return {
          rect: { left: r.left, top: r.top, width: r.width, height: r.height },
          isVisible,
        };
      }
    } catch {
      // ignore measurement failure
    }
    return { rect: null, isVisible: false };
  }

  function captureCallsite() {
    try {
      const stack = new Error().stack;
      if (!stack) return '';
      const lines = stack.split('\n').slice(1);
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        if (trimmed.includes('hook-main.js')) continue;
        if (trimmed.includes('chrome-extension://')) continue;
        return trimmed.replace(/^at\s+/, '').slice(0, 140);
      }
    } catch {
      // ignore
    }
    return '';
  }

  function resolveAction(eventType, targetKind) {
    if (state.mode === 'bypass' || state.mode === 'off') return 'allow';

    if (state.mode === 'booting') {
      if (eventType === 'blur') {
        return targetKind === 'window' || targetKind === 'document' ? 'block' : 'allow';
      }
      if (CORE_BOOT_BLOCK.has(eventType)) return 'block';
      if (BOOT_LIFECYCLE_ALLOW.has(eventType)) return 'allow';
      return 'booting';
    }

    const override = state.urlPolicy?.perEventOverrides?.[eventType];
    const baseAction =
      override ??
      state.settings?.eventRules?.[eventType] ??
      state.settings?.defaultAction ??
      'ask';

    if (
      eventType === 'blur' &&
      !override &&
      state.settings?.blurScope !== 'all' &&
      targetKind !== 'window' &&
      targetKind !== 'document'
    ) {
      return 'allow';
    }

    return baseAction;
  }

  function emitBlockedLogEntry(pubEntry) {
    if (!state.nonce) return;
    try {
      nativePostMessage(
        {
          __eg: 'MAIN',
          type: 'BLOCKED_LOG_ENTRY',
          nonce: state.nonce,
          entry: pubEntry,
        },
        '*'
      );
    } catch {
      // ignore
    }
  }

  function pushBlockedLog({ recordId, kind, eventType, method, targetLabel, callsite, inlineCode = null }) {
    const logId = `bl-${nextLogId++}`;
    const pubEntry = {
      logId,
      recordId: recordId || null,
      kind, // 'triggered' | 'registered'
      eventType,
      method: method || 'addEventListener',
      targetLabel: targetLabel || '<element>',
      callsite: callsite || '',
      timestamp: Date.now(),
    };
    const internal = { pubEntry, inlineCode };
    blockedLogs.unshift(internal);
    blockedLogMap.set(logId, internal);
    while (blockedLogs.length > MAX_BLOCKED_LOGS) {
      const evicted = blockedLogs.pop();
      if (evicted) blockedLogMap.delete(evicted.pubEntry.logId);
    }

    if (state.mode === 'booting') {
      pendingBootLogs.push(pubEntry);
    } else if (state.mode === 'intercept') {
      emitBlockedLogEntry(pubEntry);
    }
  }

  function extractSnippetForLog(logId) {
    const item = blockedLogMap.get(logId);
    if (!item) {
      return {
        code: '// 该拦截记录已过期或已被清理',
        fnName: '',
        truncated: false,
        totalLength: 0,
        callsite: '',
      };
    }

    let rawCode = '';
    let fnName = '';
    if (typeof item.inlineCode === 'string' && item.inlineCode.trim()) {
      rawCode = item.inlineCode.trim();
      fnName = `HTML 内联 on${item.pubEntry.eventType}`;
    } else if (item.pubEntry.recordId) {
      const ref = recordMap.get(item.pubEntry.recordId);
      const listener = ref?.entry?.listener;
      if (typeof listener === 'function') {
        fnName = listener.name || '(匿名函数)';
        try {
          rawCode = Function.prototype.toString.call(listener);
        } catch {
          rawCode = '// 无法读取函数源码';
        }
      } else if (listener && typeof listener.handleEvent === 'function') {
        fnName = 'handleEvent';
        try {
          rawCode = Function.prototype.toString.call(listener.handleEvent);
        } catch {
          rawCode = '// 无法读取 handleEvent 源码';
        }
      } else {
        rawCode = '// 回调引用已被回收或不可读取';
      }
    } else {
      rawCode = '// 无可用回调源码';
    }

    const totalLength = rawCode.length;
    const truncated = totalLength > MAX_SNIPPET_CHARS;
    const code = truncated ? rawCode.slice(0, MAX_SNIPPET_CHARS) : rawCode;
    return {
      code,
      fnName,
      truncated,
      totalLength,
      callsite: item.pubEntry.callsite || '',
    };
  }

  function emitStats() {
    if (!state.nonce) return;
    try {
      nativePostMessage(
        {
          __eg: 'MAIN',
          type: 'STATS',
          nonce: state.nonce,
          stats: { ...stats },
        },
        '*'
      );
    } catch {
      // ignore
    }
  }

  function emitAsk(entry, target) {
    if (!state.nonce) return;
    const { rect, isVisible } = measureTarget(target);
    try {
      nativePostMessage(
        {
          __eg: 'MAIN',
          type: 'ASK_REGISTERED',
          nonce: state.nonce,
          record: {
            id: entry.id,
            eventType: entry.eventType,
            method: entry.method,
            targetKind: entry.targetKind,
            targetLabel: getTargetLabel(target),
            targetKey: getTargetKey(target),
            rect,
            isVisible,
            callsite: entry.callsite,
          },
        },
        '*'
      );
    } catch {
      // ignore
    }
  }

  function invokeRawListener(listener, ctx, event) {
    if (typeof listener === 'function') {
      return listener.call(ctx, event);
    }
    if (listener && typeof listener.handleEvent === 'function') {
      return listener.handleEvent(event);
    }
    return undefined;
  }

  function getCaptureFlag(options) {
    return typeof options === 'boolean' ? options : Boolean(options && options.capture);
  }

  function trackTarget(target) {
    if (wrappedTargetSeen.has(target)) return;
    wrappedTargetSeen.add(target);
    wrappedTargets.add(typeof WeakRef !== 'undefined' ? new WeakRef(target) : { deref: () => target });
  }

  function detachEntry(target, entry) {
    const typeMap = listenerStore.get(target);
    const entries = typeMap?.get(entry.eventType);
    if (entries) {
      const idx = entries.indexOf(entry);
      if (idx >= 0) entries.splice(idx, 1);
    }
    recordMap.delete(entry.id);
    try {
      nativeRemove.call(target, entry.eventType, entry.wrapped, entry.capture);
    } catch {
      // ignore
    }
  }

  function cloneOptionsWithoutOnce(options) {
    if (typeof options !== 'object' || options === null) return options;
    const out = {};
    if ('capture' in options) out.capture = Boolean(options.capture);
    if ('passive' in options) out.passive = Boolean(options.passive);
    if ('signal' in options) out.signal = options.signal;
    out.once = false;
    return out;
  }

  function registerWrapped(target, type, listener, options, method) {
    if (!listener || (typeof listener !== 'function' && typeof listener.handleEvent !== 'function')) {
      return nativeAdd.call(target, type, listener, options);
    }

    const signal = typeof options === 'object' && options !== null ? options.signal : undefined;
    if (signal?.aborted) {
      return nativeAdd.call(target, type, listener, options);
    }

    const capture = getCaptureFlag(options);
    const once = typeof options === 'object' && options !== null && Boolean(options.once);

    let typeMap = listenerStore.get(target);
    if (!typeMap) {
      typeMap = new Map();
      listenerStore.set(target, typeMap);
    }
    let entries = typeMap.get(type);
    if (!entries) {
      entries = [];
      typeMap.set(type, entries);
    }

    // Native addEventListener deduplicates identical (type, listener, capture)
    if (
      method === 'addEventListener' &&
      entries.some((e) => e.method === 'addEventListener' && e.listener === listener && e.capture === capture)
    ) {
      return undefined;
    }

    trackTarget(target);

    const targetKind = getTargetKind(target);
    const decision = resolveAction(type, targetKind);
    const id = `r-${nextRecordId++}`;

    const entry = {
      id,
      eventType: type,
      method,
      targetKind,
      listener,
      capture,
      once,
      rawOptions: options,
      decision, // 'allow' | 'block' | 'ask' | 'booting'
      explicitDecision: null,
      callsite: captureCallsite(),
      wrapped: null,
    };

    entry.wrapped = function eventGuardProxy(event) {
      // Never expose internal EventGuard bridge messages or nonce to page scripts
      if (
        event?.type === 'message' &&
        event.data &&
        typeof event.data === 'object' &&
        (event.data.__eg === 'BRIDGE' || event.data.__eg === 'MAIN')
      ) {
        return undefined;
      }

      if (state.mode === 'bypass' || state.mode === 'off') {
        if (entry.once) detachEntry(target, entry);
        return invokeRawListener(entry.listener, this, event);
      }

      const effective = entry.explicitDecision ?? entry.decision;
      if (effective === 'allow') {
        if (entry.once) detachEntry(target, entry);
        return invokeRawListener(entry.listener, this, event);
      }

      if (effective === 'block') {
        pushBlockedLog({
          recordId: entry.id,
          kind: 'triggered',
          eventType: entry.eventType,
          method: entry.method,
          targetLabel: getTargetLabel(target),
          callsite: entry.callsite,
        });
      }

      // Blocked, pending ask, or booting: drop callback completely (also suppresses beforeunload dialog)
      return undefined;
    };

    entries.push(entry);
    recordMap.set(id, {
      entry,
      targetRef: typeof WeakRef !== 'undefined' ? new WeakRef(target) : { deref: () => target },
    });

    if (signal && typeof signal.addEventListener === 'function') {
      signal.addEventListener('abort', () => detachEntry(target, entry), { once: true });
    }

    if (decision === 'booting') {
      bootedRecords.push(id);
    } else if (decision === 'block') {
      stats.blocked++;
      pushBlockedLog({
        recordId: entry.id,
        kind: 'registered',
        eventType: entry.eventType,
        method: entry.method,
        targetLabel: getTargetLabel(target),
        callsite: entry.callsite,
      });
      emitStats();
    } else if (decision === 'allow') {
      stats.allowed++;
      emitStats();
    } else if (decision === 'ask') {
      stats.pending++;
      emitStats();
      emitAsk(entry, target);
    }

    // Avoid Chrome Permissions-Policy violation ("unload is not allowed in this document")
    if (type === 'unload' && decision === 'block') {
      return undefined;
    }

    const nativeOpts = once ? cloneOptionsWithoutOnce(options) : options;
    return nativeAdd.call(target, type, entry.wrapped, nativeOpts);
  }

  function removeWrapped(target, type, listener, options) {
    const capture = getCaptureFlag(options);
    const typeMap = listenerStore.get(target);
    const entries = typeMap?.get(type);
    if (entries) {
      const idx = entries.findIndex((e) => e.listener === listener && e.capture === capture);
      if (idx >= 0) {
        const [removed] = entries.splice(idx, 1);
        recordMap.delete(removed.id);
        return nativeRemove.call(target, type, removed.wrapped, options);
      }
    }
    return nativeRemove.call(target, type, listener, options);
  }

  // Patch EventTarget.prototype
  EventTarget.prototype.addEventListener = function patchedAddEventListener(type, listener, options) {
    if (state.restored || !isDomTarget(this)) {
      return nativeAdd.call(this, type, listener, options);
    }
    return registerWrapped(this, String(type), listener, options, 'addEventListener');
  };

  EventTarget.prototype.removeEventListener = function patchedRemoveEventListener(type, listener, options) {
    if (state.restored || !isDomTarget(this)) {
      return nativeRemove.call(this, type, listener, options);
    }
    return removeWrapped(this, String(type), listener, options);
  };

  // Patch on* property descriptors across DOM prototypes
  function patchOnPropsOnObject(obj) {
    if (!obj) return;
    let names;
    try {
      names = Object.getOwnPropertyNames(obj);
    } catch {
      return;
    }

    for (const prop of names) {
      if (!prop.startsWith('on') || prop.length <= 2) continue;
      let desc;
      try {
        desc = Object.getOwnPropertyDescriptor(obj, prop);
      } catch {
        continue;
      }
      if (!desc || !desc.configurable || (!desc.get && !desc.set)) continue;

      const eventType = prop.slice(2);
      savedDescriptors.push({ obj, prop, desc });

      try {
        Object.defineProperty(obj, prop, {
          configurable: true,
          enumerable: desc.enumerable,
          get() {
            if (state.restored || !isDomTarget(this)) {
              return desc.get ? desc.get.call(this) : null;
            }
            const map = onPropStore.get(this);
            return map && map.has(prop) ? map.get(prop).raw : null;
          },
          set(fn) {
            if (state.restored || !isDomTarget(this)) {
              if (desc.set) desc.set.call(this, fn);
              return;
            }
            let map = onPropStore.get(this);
            if (!map) {
              map = new Map();
              onPropStore.set(this, map);
            }
            const prev = map.get(prop);
            if (prev?.entry) {
              nativeRemove.call(this, eventType, prev.entry.wrapped, false);
              recordMap.delete(prev.entry.id);
              const typeMap = listenerStore.get(this);
              const list = typeMap?.get(eventType);
              if (list) {
                const idx = list.indexOf(prev.entry);
                if (idx >= 0) list.splice(idx, 1);
              }
            }

            if (typeof fn === 'function') {
              registerWrapped(this, eventType, fn, false, 'onprop');
              const typeMap = listenerStore.get(this);
              const list = typeMap?.get(eventType);
              const latest = list ? list[list.length - 1] : null;
              map.set(prop, { raw: fn, entry: latest });
            } else {
              map.set(prop, { raw: null, entry: null });
            }
          },
        });
      } catch {
        savedDescriptors.pop();
      }
    }
  }

  patchOnPropsOnObject(typeof Window !== 'undefined' ? Window.prototype : null);
  patchOnPropsOnObject(window);
  patchOnPropsOnObject(typeof Document !== 'undefined' ? Document.prototype : null);
  patchOnPropsOnObject(typeof HTMLElement !== 'undefined' ? HTMLElement.prototype : null);
  patchOnPropsOnObject(typeof Element !== 'undefined' ? Element.prototype : null);
  patchOnPropsOnObject(typeof SVGElement !== 'undefined' ? SVGElement.prototype : null);

  function syncCaptureBlockers() {
    for (const [ev, fn] of activeCaptureBlockers.entries()) {
      nativeRemove.call(window, ev, fn, true);
    }
    activeCaptureBlockers.clear();

    if (state.mode !== 'intercept') return;

    const rules = state.settings?.eventRules || {};
    const overrides = state.urlPolicy?.perEventOverrides || {};
    const candidates = new Set([...Object.keys(rules), ...Object.keys(overrides)]);

    for (const ev of candidates) {
      // Never register proactive capture blocker for 'unload' (triggers Chrome Permissions-Policy violation)
      if (ev === 'unload') continue;
      const winAction = resolveAction(ev, 'window');
      const docAction = resolveAction(ev, 'document');
      const elAction = resolveAction(ev, 'element');
      if (winAction !== 'block' && docAction !== 'block' && elAction !== 'block') continue;

      const blocker = function captureBlocker(event) {
        if (state.mode !== 'intercept') return;
        const t = event?.target;
        const kind = !t || t === window ? 'window' : t === document ? 'document' : 'element';
        if (resolveAction(ev, kind) === 'block') {
          if (typeof event.stopImmediatePropagation === 'function') {
            event.stopImmediatePropagation();
          }
          try {
            const inlineAttr =
              t && typeof t.getAttribute === 'function' ? t.getAttribute(`on${ev}`) : null;
            if (inlineAttr) {
              pushBlockedLog({
                recordId: null,
                kind: 'triggered',
                eventType: ev,
                method: 'inline',
                targetLabel: getTargetLabel(t),
                callsite: `HTML on${ev} 属性`,
                inlineCode: inlineAttr,
              });
            }
          } catch {
            // ignore
          }
        }
      };

      activeCaptureBlockers.set(ev, blocker);
      nativeAdd.call(window, ev, blocker, true);
    }
  }

  function applyVisibilitySpoof() {
    const shouldSpoof =
      state.mode === 'intercept' &&
      Boolean(state.settings?.spoofVisibility) &&
      (resolveAction('visibilitychange', 'document') === 'block' ||
        resolveAction('blur', 'window') === 'block');

    if (shouldSpoof && !spoofActive) {
      try {
        const docProto = Object.getPrototypeOf(document);
        origHiddenDesc =
          Object.getOwnPropertyDescriptor(document, 'hidden') ||
          Object.getOwnPropertyDescriptor(docProto, 'hidden');
        origVisStateDesc =
          Object.getOwnPropertyDescriptor(document, 'visibilityState') ||
          Object.getOwnPropertyDescriptor(docProto, 'visibilityState');
        origHasFocus = document.hasFocus;

        Object.defineProperty(document, 'hidden', {
          configurable: true,
          get: () => false,
        });
        Object.defineProperty(document, 'visibilityState', {
          configurable: true,
          get: () => 'visible',
        });
        Object.defineProperty(document, 'hasFocus', {
          configurable: true,
          writable: true,
          value: () => true,
        });
        spoofActive = true;
      } catch {
        // ignore in locked environments
      }
    } else if (!shouldSpoof && spoofActive) {
      restoreVisibilitySpoof();
    }
  }

  function restoreVisibilitySpoof() {
    if (!spoofActive) return;
    try {
      delete document.hidden;
      delete document.visibilityState;
      if (origHasFocus) {
        Object.defineProperty(document, 'hasFocus', {
          configurable: true,
          writable: true,
          value: origHasFocus,
        });
      }
    } catch {
      // ignore
    }
    spoofActive = false;
  }

  function restoreNative() {
    if (state.restored) return;
    state.restored = true;
    EventTarget.prototype.addEventListener = nativeAdd;
    EventTarget.prototype.removeEventListener = nativeRemove;

    for (let i = savedDescriptors.length - 1; i >= 0; i--) {
      const { obj, prop, desc } = savedDescriptors[i];
      try {
        Object.defineProperty(obj, prop, desc);
      } catch {
        // ignore
      }
    }
    savedDescriptors.length = 0;

    for (const [ev, fn] of activeCaptureBlockers.entries()) {
      nativeRemove.call(window, ev, fn, true);
    }
    activeCaptureBlockers.clear();
    restoreVisibilitySpoof();

    // Unwrap live addEventListener and on* handlers attached before bypass
    for (const ref of wrappedTargets) {
      const target = ref.deref();
      if (!target) continue;

      const typeMap = listenerStore.get(target);
      if (typeMap) {
        for (const [ev, entries] of typeMap.entries()) {
          for (const entry of entries) {
            try {
              nativeRemove.call(target, ev, entry.wrapped, entry.capture);
              if (entry.method === 'addEventListener') {
                nativeAdd.call(target, ev, entry.listener, entry.rawOptions);
              }
            } catch {
              // ignore
            }
          }
        }
        listenerStore.delete(target);
      }

      const propMap = onPropStore.get(target);
      if (propMap) {
        for (const [prop, rec] of propMap.entries()) {
          try {
            if (rec?.raw) target[prop] = rec.raw;
          } catch {
            // ignore
          }
        }
        onPropStore.delete(target);
      }
    }
    wrappedTargets.clear();
    recordMap.clear();
  }

  function reconcileAfterConfig(isInitial) {
    if (state.mode === 'bypass' || state.mode === 'off') {
      restoreNative();
      bootedRecords.length = 0;
      return;
    }

    syncCaptureBlockers();
    applyVisibilitySpoof();

    if (isInitial) {
      for (const pub of pendingBootLogs) {
        emitBlockedLogEntry(pub);
      }
      pendingBootLogs.length = 0;

      for (const id of bootedRecords) {
        const ref = recordMap.get(id);
        if (!ref) continue;
        const { entry, targetRef } = ref;
        const target = targetRef.deref();
        if (!target) continue;
        const action = resolveAction(entry.eventType, entry.targetKind);
        entry.decision = action;
        if (action === 'block') {
          stats.blocked++;
          pushBlockedLog({
            recordId: entry.id,
            kind: 'registered',
            eventType: entry.eventType,
            method: entry.method,
            targetLabel: getTargetLabel(target),
            callsite: entry.callsite,
          });
        } else if (action === 'allow') stats.allowed++;
        else if (action === 'ask') {
          stats.pending++;
          emitAsk(entry, target);
        }
      }
      bootedRecords.length = 0;
    } else {
      // Re-evaluate non-explicit records when rules update live
      for (const [, ref] of recordMap.entries()) {
        const { entry } = ref;
        if (entry.explicitDecision !== null) continue;
        const nextAction = resolveAction(entry.eventType, entry.targetKind);
        if (entry.decision === 'ask' && nextAction !== 'ask') {
          stats.pending = Math.max(0, stats.pending - 1);
          if (nextAction === 'block') stats.blocked++;
          else if (nextAction === 'allow') stats.allowed++;
        }
        entry.decision = nextAction;
      }
    }

    emitStats();
  }

  function onBridgeMessage(event) {
    if (event.source !== window) return;
    const msg = event.data;
    if (!msg || msg.__eg !== 'BRIDGE') return;

    if (typeof event.stopImmediatePropagation === 'function') {
      event.stopImmediatePropagation();
    }

    if (msg.type === 'PING') {
      nativePostMessage({ __eg: 'MAIN', type: 'READY', frameToken }, '*');
      return;
    }

    if (msg.type === 'INIT_CONFIG') {
      if (msg.frameToken !== frameToken) return;
      state.nonce = msg.nonce;
      state.mode = msg.mode || 'intercept';
      state.settings = msg.settings || null;
      state.urlPolicy = msg.urlPolicy || null;
      reconcileAfterConfig(true);
      return;
    }

    if (!state.nonce || msg.nonce !== state.nonce) return;

    if (msg.type === 'UPDATE_CONFIG') {
      state.mode = msg.mode || state.mode;
      if (msg.settings !== undefined) state.settings = msg.settings;
      if (msg.urlPolicy !== undefined) state.urlPolicy = msg.urlPolicy;
      reconcileAfterConfig(false);
      return;
    }

    if (msg.type === 'RESOLVE_ASK') {
      const ids = Array.isArray(msg.recordIds) ? msg.recordIds : [];
      const decision = msg.decision === 'allow' ? 'allow' : 'block';
      for (const id of ids) {
        const ref = recordMap.get(id);
        if (!ref) continue;
        const { entry } = ref;
        if (entry.decision === 'ask' && entry.explicitDecision === null) {
          stats.pending = Math.max(0, stats.pending - 1);
        }
        entry.explicitDecision = decision;
        entry.decision = decision;
        if (decision === 'allow') stats.allowed++;
        else {
          stats.blocked++;
          const target = ref.targetRef?.deref();
          pushBlockedLog({
            recordId: entry.id,
            kind: 'registered',
            eventType: entry.eventType,
            method: entry.method,
            targetLabel: target ? getTargetLabel(target) : '<element>',
            callsite: entry.callsite,
          });
        }
      }
      emitStats();
      return;
    }

    if (msg.type === 'GET_BLOCKED_LOGS') {
      const limit = Math.max(1, Math.min(MAX_BLOCKED_LOGS, Number(msg.limit) || 20));
      nativePostMessage(
        {
          __eg: 'MAIN',
          type: 'BLOCKED_LOGS',
          nonce: state.nonce,
          requestId: msg.requestId,
          entries: blockedLogs.slice(0, limit).map((item) => item.pubEntry),
          totalBuffered: blockedLogs.length,
        },
        '*'
      );
      return;
    }

    if (msg.type === 'GET_BLOCKED_SNIPPET') {
      const snippet = extractSnippetForLog(msg.logId);
      nativePostMessage(
        {
          __eg: 'MAIN',
          type: 'BLOCKED_SNIPPET',
          nonce: state.nonce,
          requestId: msg.requestId,
          logId: msg.logId,
          ...snippet,
        },
        '*'
      );
      return;
    }

    if (msg.type === 'INSPECT_TARGET') {
      const ref = recordMap.get(msg.recordId);
      const target = ref?.targetRef?.deref();
      if (!target) {
        nativePostMessage(
          {
            __eg: 'MAIN',
            type: 'HIGHLIGHT_DATA',
            nonce: state.nonce,
            requestId: msg.requestId,
            rect: null,
            isVisible: false,
            targetKind: 'element',
            targetLabel: '(元素已移除)',
          },
          '*'
        );
        return;
      }

      if (msg.scrollIntoView && typeof target.scrollIntoView === 'function') {
        try {
          target.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'center' });
        } catch {
          // ignore
        }
      }

      const { rect, isVisible } = measureTarget(target);
      nativePostMessage(
        {
          __eg: 'MAIN',
          type: 'HIGHLIGHT_DATA',
          nonce: state.nonce,
          requestId: msg.requestId,
          rect,
          isVisible,
          targetKind: getTargetKind(target),
          targetLabel: getTargetLabel(target),
        },
        '*'
      );
    }
  }

  nativeAdd.call(window, 'message', onBridgeMessage, true);

  // Install initial capture blockers for core events during booting (skip 'unload' to avoid Permissions-Policy violation)
  for (const ev of CORE_BOOT_BLOCK) {
    if (ev === 'unload') continue;
    const bootBlocker = function bootCaptureBlocker(event) {
      if (state.mode !== 'booting') return;
      const t = event?.target;
      const kind = !t || t === window ? 'window' : t === document ? 'document' : 'element';
      if (resolveAction(ev, kind) === 'block' && typeof event.stopImmediatePropagation === 'function') {
        event.stopImmediatePropagation();
      }
    };
    activeCaptureBlockers.set(ev, bootBlocker);
    nativeAdd.call(window, ev, bootBlocker, true);
  }

  nativePostMessage({ __eg: 'MAIN', type: 'READY', frameToken }, '*');
})();
