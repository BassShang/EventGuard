// These are desired behaviors. Failures expose regressions in the unmodified 1.0.0 logic.
import test from 'node:test';
import assert from 'node:assert/strict';
import { controller, hook, A, B } from './helpers.mjs';

test('并发保存 A 和 B，不应丢失任一网址', async () => {
  const { decide, send } = controller();
  await Promise.all([decide(A, 'intercept', true, 1), decide(B, 'bypass', true, 2)]);
  const state = await send({ type: 'GET_STATE' });
  assert.deepEqual(Object.keys(state.urlPolicies).sort(), [A, B]);
});

test('初始化前注册的窗口失焦监听应服从用户的放行设置', () => {
  const { init, window } = hook();
  let calls = 0;
  window.addEventListener('blur', () => calls++);
  init({ blur: 'allow' });
  window.dispatchEvent(new Event('blur'));
  assert.equal(calls, 1);
});

test('已注册监听从允许改为询问，应该有待确认卡片', () => {
  const { init, update, element, messages } = hook();
  init({ copy: 'allow' });
  element.addEventListener('copy', () => {});
  update({ copy: 'ask' });
  assert.equal(messages.filter((m) => m.type === 'ASK_REGISTERED').length, 1);
});

test('门禁规则写入被拒绝，不能显示新网址选择已生效', async () => {
  const { api, decide, send } = controller();
  api.declarativeNetRequest.updateDynamicRules = async () => {
    throw Error('simulated failure');
  };
  await assert.rejects(decide(A, 'bypass', true), /simulated failure/);
  const state = await send({ type: 'GET_STATE' });
  assert.equal(state.urlPolicies[A], undefined);
});

test('从放行模式切回拦截，报告拦截中时应能接管新注册的监听', () => {
  const { init, update, element, messages } = hook();
  init();
  update({}, 'bypass');
  update({}, 'intercept');
  element.addEventListener('copy', () => {});
  assert.equal(messages.filter((m) => m.type === 'ASK_REGISTERED').length, 1);
});
