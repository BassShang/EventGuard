import test from 'node:test';
import assert from 'node:assert/strict';
import { controller, hook, A, B } from './helpers.mjs';
import '../extension/src/content/queue-logic.js';

const reject = async () => {
  throw new Error('simulated failure');
};

test('不同标签页的临时选择并发保存和清理不互相覆盖', async () => {
  const { worker, decide, policy, api } = controller();
  await Promise.all([decide(A, 'bypass', false, 2), decide(B, 'bypass', false, 3)]);
  assert.equal((await policy(A, 2)).mode, 'bypass');
  assert.equal((await policy(B, 3)).mode, 'bypass');
  await Promise.all([worker.handleTabRemoved(2), decide(A, 'bypass', false, 4)]);
  assert.equal((await policy(A, 2)).urlPolicy, null);
  assert.deepEqual(
    (await api.declarativeNetRequest.getSessionRules()).map((r) => r.condition.tabIds),
    [[3], [4]],
  );
});

test('并发设置不同事件、同网址覆写及单项偏好全部保留', async () => {
  const { send } = controller();
  await Promise.all(
    ['global', 'url']
      .flatMap((scope) =>
        ['copy', 'paste'].map((eventType) =>
          send({ type: 'SET_EVENT_RULE', scope, url: A, eventType, action: 'block' }),
        ),
      )
      .concat(send({ type: 'UPDATE_SETTINGS', patch: { gateRememberDefault: false } })),
  );
  const state = await send({ type: 'GET_STATE' });
  assert.equal(state.settings.gateRememberDefault, false);
  for (const key of ['copy', 'paste']) {
    assert.equal(state.settings.eventRules[key], 'block');
    assert.equal(state.urlPolicies[A].perEventOverrides[key], 'block');
  }
});

test('规则写入失败不覆盖或删除旧策略，不广播成功，失败后可继续保存', async () => {
  const { api, send, decide, policy } = controller();
  await decide(A, 'intercept', true);
  const sent = [];
  api.tabs.query = async () => [
    { id: 1, url: A },
    { id: 2, url: A + '#fragment' },
    { id: 3, url: B },
  ];
  api.tabs.sendMessage = async (id, msg) => sent.push([id, msg]);
  const dnr = api.declarativeNetRequest;
  const update = dnr.updateDynamicRules;
  dnr.updateDynamicRules = reject;
  const change = { type: 'SET_URL_POLICY', url: A, mode: 'bypass' };
  await assert.rejects(send(change), /simulated/);
  await assert.rejects(send({ type: 'DELETE_URL_POLICY', url: A }), /simulated/);
  await assert.rejects(
    send({ type: 'SET_EVENT_RULE', url: A, scope: 'url', eventType: 'copy', action: 'block' }),
    /simulated/,
  );
  assert.deepEqual((await policy(A)).urlPolicy.perEventOverrides, {});
  assert.equal((await policy(A)).mode, 'intercept');
  assert.equal(sent.length, 0);
  dnr.updateDynamicRules = update;
  await send(change);
  assert.deepEqual(
    sent.map(([id, m]) => [id, m.mode]),
    [
      [1, 'bypass'],
      [2, 'bypass'],
    ],
  );
});

test('存储提交失败会恢复浏览器动态规则和临时规则', async () => {
  const { api, decide, policy } = controller();
  await decide(A, 'bypass', true);
  await decide(B, 'bypass', false, 5);
  const dnr = api.declarativeNetRequest;
  const before = await dnr.getDynamicRules();
  const temp = await dnr.getSessionRules();
  api.storage.local.set = reject;
  api.storage.session.set = reject;
  await assert.rejects(decide(B, 'intercept', true), /simulated/);
  await assert.rejects(decide(A, 'intercept', false, 5), /simulated/);
  assert.deepEqual(await dnr.getDynamicRules(), before);
  assert.deepEqual(await dnr.getSessionRules(), temp);
  assert.equal((await policy(B, 5)).mode, 'bypass');
  assert.equal((await policy(B, 1)).urlPolicy, null);
});

test('浏览器拒绝临时规则和总开关更新都不应写入新状态', async () => {
  const { api, decide, policy, send } = controller();
  api.declarativeNetRequest.updateSessionRules = reject;
  await assert.rejects(decide(A, 'bypass', false), /simulated/);
  assert.equal((await policy(A)).urlPolicy, null);
  api.declarativeNetRequest.updateDynamicRules = reject;
  await assert.rejects(send({ type: 'SET_MASTER_ENABLED', enabled: false }), /simulated/);
  assert.equal((await send({ type: 'GET_STATE' })).masterEnabled, true);
});

test('关闭后重新开启，取消临时会话并重新分发持久策略', async () => {
  const { api, decide, send, policy } = controller();
  await decide(A, 'bypass', false);
  await decide(B, 'bypass', true);
  const modes = [];
  api.tabs.query = async () => [
    { id: 1, url: A },
    { id: 2, url: B },
  ];
  api.tabs.sendMessage = async (id, msg) => modes.push([id, msg.mode]);
  await send({ type: 'SET_MASTER_ENABLED', enabled: false });
  await send({ type: 'SET_MASTER_ENABLED', enabled: true });
  assert.deepEqual(modes, [
    [1, 'off'],
    [2, 'off'],
    [1, 'intercept'],
    [2, 'bypass'],
  ]);
  assert.equal((await policy(A)).urlPolicy, null);
  assert.deepEqual(await api.declarativeNetRequest.getSessionRules(), []);
});

test('早期放行、拦截、延迟注册都服从最终配置，重复初始化不重复计数', () => {
  const { window, init, messages } = hook();
  let calls = 0;
  for (const ev of ['load', 'blur', 'unload']) window.addEventListener(ev, () => calls++);
  init({ load: 'ask', blur: 'allow', unload: 'allow' });
  init({ load: 'block', blur: 'block', unload: 'block' });
  for (const ev of ['load', 'blur', 'unload']) window.dispatchEvent(new Event(ev));
  assert.equal(calls, 2);
  assert.deepEqual(
    messages.filter((m) => m.type === 'ASK_REGISTERED').map((m) => m.record.eventType),
    ['load'],
  );
  assert.equal(messages.filter((m) => m.type === 'BLOCKED_LOG_ENTRY').length, 0);
});

test('多次改为询问不重复排队，移除和终止监听会撤销审批', () => {
  const { element, init, update, messages } = hook();
  init({ copy: 'block' });
  const ac = new AbortController();
  const fn = () => {};
  element.addEventListener('copy', fn);
  element.addEventListener('copy', () => {}, { signal: ac.signal });
  update({ copy: 'ask' });
  update({ copy: 'ask' });
  element.removeEventListener('copy', fn);
  ac.abort();
  assert.equal(messages.filter((m) => m.type === 'ASK_REGISTERED').length, 2);
  assert.equal(messages.filter((m) => m.type === 'ASK_CANCELLED').length, 2);
  assert.equal(messages.at(-1).stats.pending, 0);
});

test('合并审批只撤掉指定框架的记录并更换高亮目标', () => {
  const q = globalThis.__EventGuardQueue.createQueueState();
  for (let i = 0; i < 6; i++) {
    q.enqueue({
      id: 'r-1', frameId: i, eventType: 'copy', targetKey: 'sample',
      targetLabel: 'sample-' + i, isVisible: i > 0, rect: { x: i },
    });
  }
  assert.equal(q.cancelRecord(0, 'r-1'), true);
  assert.equal(q.cancelRecord(0, 'r-1'), false);
  const [card] = q.getCards();
  assert.equal(card.count, 5);
  assert.equal(card.targetCount, 5);
  assert.equal(card.frameId, 1);
  assert.equal(card.targetLabel, 'sample-1');
  assert.equal(card.isVisible, true);
  assert.deepEqual(card.rect, { x: 1 });
});

test('多次关闭和放行后重新接管新监听，旧监听不重复执行', () => {
  const { init, update, element, messages } = hook();
  init();
  let calls = 0;
  for (const mode of ['off', 'bypass', 'off']) {
    const fn = () => calls++;
    element.addEventListener('copy', fn);
    element.dispatchEvent(new Event('copy'));
    update({}, mode);
    element.dispatchEvent(new Event('copy'));
    element.removeEventListener('copy', fn);
    update({}, 'intercept');
  }
  assert.equal(calls, 3);
  assert.equal(messages.filter((m) => m.type === 'ASK_REGISTERED').length, 3);
});

test('启动同步保留已注册的脚本，仅补齐丢失项', async () => {
  const { api, worker, send } = controller();
  const scripts = [{ id: 'event-guard-main' }];
  api.scripting.getRegisteredContentScripts = async () => [...scripts];
  api.scripting.unregisterContentScripts = async () => assert.fail('unexpected unregistration');
  api.scripting.registerContentScripts = async (items) => scripts.push(...items);
  await send({ type: 'GET_STATE' });
  await worker.syncAll();
  await worker.syncAll();
  assert.deepEqual(
    scripts.map((s) => s.id),
    ['event-guard-main', 'event-guard-isolated'],
  );
});

test('upgrade the persisted isolated scripts once without removing the main hook', async () => {
  const { api, worker } = controller();
  const main = { id: 'event-guard-main' };
  let isolated = { id: 'event-guard-isolated', js: ['src/content/overlay-ui.js'] };
  let updates = 0;
  api.scripting.getRegisteredContentScripts = async () => [main, isolated];
  api.scripting.updateContentScripts = async ([next]) => {
    assert.equal(next.id, isolated.id);
    isolated = next;
    updates++;
  };
  await worker.syncAll();
  await worker.syncAll();
  assert.equal(updates, 1);
  assert.deepEqual(isolated.js.slice(0, 2), ['src/shared/i18n.js', 'src/shared/event-text.js']);
});

test('总开关写入失败时恢复动态规则、临时规则、临时选择和内容脚本', async () => {
  const { api, worker, send, decide, policy } = controller();
  let scripts = [];
  api.scripting.getRegisteredContentScripts = async () => scripts;
  api.scripting.registerContentScripts = async (items) => {
    scripts = items;
  };
  api.scripting.unregisterContentScripts = async () => {
    scripts = [];
  };
  await worker.syncAll();
  await decide(A, 'bypass', false);
  const dnr = api.declarativeNetRequest;
  const dynamic = await dnr.getDynamicRules();
  const session = await dnr.getSessionRules();
  api.storage.local.set = reject;
  await assert.rejects(send({ type: 'SET_MASTER_ENABLED', enabled: false }), /simulated/);
  assert.deepEqual(await dnr.getDynamicRules(), dynamic);
  assert.deepEqual(await dnr.getSessionRules(), session);
  assert.equal((await policy(A)).mode, 'bypass');
  assert.equal(scripts.length, 2);
});
