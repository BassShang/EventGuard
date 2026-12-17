import test from 'node:test';
import assert from 'node:assert/strict';
import { createDefaultSettings } from '../extension/src/shared/event-catalog.js';
import { resolveEventAction } from '../extension/src/shared/policy-engine.js';
import { normalizeUrl, parseGateTarget, isLanUrl } from '../extension/src/shared/url-utils.js';
import {
  buildDynamicRules,
  buildExactUrlCondition,
  buildSessionAllowRule,
} from '../extension/src/background/dnr-rules.js';
import '../extension/src/content/queue-logic.js';
import { controller, hook, A, B } from './helpers.mjs';

test('48 条内置规则按拦截、询问、放行分组', () => {
  const actions = Object.values(createDefaultSettings().eventRules);
  assert.equal(actions.length, 48);
  assert.deepEqual(
    ['block', 'ask', 'allow'].map((a) => actions.filter((v) => v === a).length),
    [6, 14, 28],
  );
});

test('输入框失焦例外、未知事件、精确网址优先级', () => {
  const settings = createDefaultSettings();
  assert.equal(resolveEventAction('blur', 'window', settings), 'block');
  assert.equal(resolveEventAction('blur', 'element', settings), 'allow');
  assert.equal(resolveEventAction('custom', 'document', settings), 'ask');
  assert.equal(
    resolveEventAction('blur', 'element', settings, { perEventOverrides: { blur: 'block' } }),
    'block',
  );
});

test('URL 规范化保留参数及非默认端口，忽略片段，拒绝内部页', () => {
  assert.equal(normalizeUrl(A + '#test'), A);
  assert.notEqual(normalizeUrl(A), normalizeUrl(B));
  assert.equal(parseGateTarget('?target=' + A + '&a=2', '#x'), A + '&a=2#x');
  assert.equal(normalizeUrl('chrome://extensions'), null);
  assert.equal(isLanUrl(A), true);
  assert.equal(isLanUrl('http://172.32.0.1'), false);
});

test('门禁限定顶层 GET，已选地址精确放行，关闭总开关时移除规则', () => {
  const [gate, pass] = buildDynamicRules({
    masterEnabled: true,
    gatePageUrl: 'gate',
    urlPolicies: { [A]: {} },
  });
  assert.deepEqual(gate.condition.resourceTypes, ['main_frame']);
  assert.deepEqual(gate.condition.requestMethods, ['get']);
  assert.equal(pass.condition.urlFilter, '|' + A + '|');
  assert.equal(pass.condition.isUrlFilterCaseSensitive, true);
  assert.ok(pass.priority > gate.priority);
  assert.deepEqual(buildDynamicRules({ masterEnabled: false }), []);
  assert.deepEqual(buildSessionAllowRule({ ruleId: 9, tabId: 5, normalizedUrl: B }).condition.tabIds, [5]);
  const regex = new RegExp(buildExactUrlCondition(A + '*').regexFilter);
  assert.ok(regex.test(A + '*') && !regex.test(A + 'any'));
});

test('记住 A 拦截、B 放行，删除 B 恢复默认', async () => {
  const { decide, policy, send } = controller();
  await decide(A, 'intercept', true);
  await decide(B, 'bypass', true);
  assert.equal((await policy(A + '#test', 2)).mode, 'intercept');
  assert.equal((await policy(B, 3)).mode, 'bypass');
  await send({ type: 'DELETE_URL_POLICY', url: B });
  assert.equal((await policy(B)).urlPolicy, null);
});

test('临时选择仅限原标签页，关闭标签时清除', async () => {
  const { decide, policy, worker } = controller();
  await decide(A, 'bypass', false);
  assert.equal((await policy(A)).mode, 'bypass');
  assert.equal((await policy(A, 2)).mode, 'intercept');
  await worker.handleTabRemoved(1);
  assert.equal((await policy(A)).urlPolicy, null);
});

test('同名事件跨框架分开，超过 5 个目标聚合，批量决定保留每个 frameId', () => {
  const q = globalThis.__EventGuardQueue.createQueueState();
  for (let frameId = 0; frameId < 6; frameId++) {
    q.enqueue({ frameId, eventType: 'copy', id: 'r-1', targetKey: 'sample' });
    if (frameId === 1) assert.equal(q.getCards().length, 2);
  }
  const [card] = q.getCards();
  assert.equal(card.targetCount, 6);
  const { resolvedRecords } = q.resolveCard(card.cardId, 'block');
  assert.equal(new Set(resolvedRecords.map((r) => r.frameId)).size, 6);
  assert.equal(q.getCards().length, 0);
});

test('实际 hook 区分窗口与输入框失焦，允许点击并保持 once 语义', () => {
  const { init, window, element } = hook();
  init();
  let events = [];
  for (const [el, name] of [
    [window, 'window'],
    [element, 'input'],
  ]) {
    el.addEventListener('blur', () => events.push(name));
    el.dispatchEvent(new Event('blur'));
  }
  element.addEventListener('click', () => events.push('click'), { once: true });
  element.dispatchEvent(new Event('click'));
  element.dispatchEvent(new Event('click'));
  assert.deepEqual(events, ['input', 'click']);
});

for (const decision of ['allow', 'block']) {
  test('copy 等待决定时不执行，决定 ' + decision + ' 后仅影响后续事件', () => {
    const { init, element, messages, send } = hook();
    init();
    let count = 0;
    element.addEventListener('copy', () => count++);
    element.dispatchEvent(new Event('copy'));
    assert.equal(count, 0);
    const request = messages.find((m) => m.type === 'ASK_REGISTERED');
    send({ type: 'RESOLVE_ASK', recordIds: [request.record.id], decision });
    element.dispatchEvent(new Event('copy'));
    assert.equal(count, decision === 'allow' ? 1 : 0);
  });
}

test('关闭防护后，挂起和新增的监听均能工作', () => {
  const { init, update, element } = hook();
  init();
  let count = 0;
  element.addEventListener('copy', () => count++);
  update({}, 'off');
  element.addEventListener('copy', () => count++);
  element.dispatchEvent(new Event('copy'));
  assert.equal(count, 2);
});
