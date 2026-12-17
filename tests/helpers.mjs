import { createController } from '../extension/src/background/service-worker.js';
import { createDefaultSettings } from '../extension/src/shared/event-catalog.js';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

export const A = 'http://127.0.0.1:8765/?case=A';
export const B = 'http://127.0.0.1:8765/?case=B';

function area(data = {}) {
  return {
    async get(keys) {
      return structuredClone(Object.fromEntries(keys.map((key) => [key, data[key]])));
    },
    async set(update) {
      Object.assign(data, structuredClone(update));
    },
  };
}

function ruleSet() {
  const rules = new Map();
  return {
    get: async () => structuredClone([...rules.values()]),
    update: async ({ removeRuleIds = [], addRules = [] }) => {
      for (const id of removeRuleIds) rules.delete(id);
      for (const rule of addRules) rules.set(rule.id, structuredClone(rule));
    },
  };
}

export function controller() {
  const dynamic = ruleSet();
  const session = ruleSet();
  const api = {
    storage: { local: area({ masterEnabled: true, settings: createDefaultSettings() }), session: area() },
    runtime: { getURL: (path) => 'chrome-extension://test/' + path },
    tabs: { query: async () => [] },
    scripting: { getRegisteredContentScripts: async () => [], registerContentScripts: async () => {} },
    declarativeNetRequest: {
      getSessionRules: session.get,
      getDynamicRules: dynamic.get,
      updateDynamicRules: dynamic.update,
      updateSessionRules: session.update,
    },
  };
  const worker = createController(api);
  const send = worker.handleMessage;
  return {
    api,
    worker,
    send,
    decide: (targetUrl, mode, remember, tabId = 1) =>
      send({ type: 'DECIDE_GATE', tabId, targetUrl, mode, remember }),
    policy: (url, id = 1) => send({ type: 'GET_TAB_POLICY', url }, { tab: { id, url } }),
  };
}

// Run the original content script against a small EventTarget implementation.
// The browser's navigation, renderer isolation and extension UI are outside this model.
export function hook() {
  class Target extends EventTarget {}
  // A native property slot interprets a false return, unlike addEventListener.
  class HTMLElement extends Target {
    #onclick = null;
    #call = (event) => {
      if (this.#onclick?.call(this, event) === false) event.preventDefault();
    };
    get onclick() {
      return this.#onclick;
    }
    set onclick(fn) {
      this.#onclick = fn;
      if (fn) EventTarget.prototype.addEventListener.call(this, 'click', this.#call);
      else EventTarget.prototype.removeEventListener.call(this, 'click', this.#call);
    }
  }
  const window = new Target();
  const document = new Target();
  const messages = [];
  window.postMessage = (message) => messages.push(message);
  const source = readFileSync(new URL('../extension/src/content/hook-main.js', import.meta.url), 'utf8');
  runInNewContext(source, { window, document, EventTarget: Target, Node: Target, HTMLElement });
  const { frameToken } = messages[0];
  const send = (data) =>
    window.dispatchEvent(
      Object.assign(new Event('message'), {
        source: window,
        data: { __eg: 'BRIDGE', frameToken, nonce: 'test', ...data },
      }),
    );
  const configure = (type, rules, mode = 'intercept') => {
    const settings = createDefaultSettings();
    Object.assign(settings.eventRules, rules);
    send({ type, settings, mode });
  };
  return {
    window,
    document,
    element: new HTMLElement(),
    messages,
    send,
    init: (rules) => configure('INIT_CONFIG', rules),
    update: (rules, mode) => configure('UPDATE_CONFIG', rules, mode),
  };
}
