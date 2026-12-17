import './event-text.js';

export const CORE_BLOCK_EVENTS = Object.freeze([
  'visibilitychange',
  'webkitvisibilitychange',
  'blur',
  'beforeunload',
  'pagehide',
  'unload',
]);

export const DEFAULT_ALLOW_EVENTS = Object.freeze([
  'scroll',
  'scrollend',
  'resize',
  'wheel',
  'load',
  'DOMContentLoaded',
  'readystatechange',
  'transitionend',
  'transitionstart',
  'animationend',
  'animationstart',
  'pointermove',
  'mousemove',
  'mouseover',
  'mouseout',
  'mouseenter',
  'focus',
  'focusin',
  'input',
  'change',
  'click',
  'mousedown',
  'mouseup',
  'pointerdown',
  'pointerup',
  'touchstart',
  'touchmove',
  'touchend',
]);

export const DEFAULT_ASK_EVENTS = Object.freeze([
  'copy',
  'cut',
  'paste',
  'contextmenu',
  'mouseleave',
  'keydown',
  'keyup',
  'keypress',
  'fullscreenchange',
  'selectionchange',
  'devicemotion',
  'deviceorientation',
  'storage',
  'popstate',
]);

export const EVENT_DESCRIPTIONS = globalThis.__EventGuardEvents.chineseEvents;

export function createDefaultSettings() {
  const eventRules = {};
  for (const ev of CORE_BLOCK_EVENTS) eventRules[ev] = 'block';
  for (const ev of DEFAULT_ALLOW_EVENTS) eventRules[ev] = 'allow';
  for (const ev of DEFAULT_ASK_EVENTS) eventRules[ev] = 'ask';

  return {
    eventRules,
    defaultAction: 'ask',
    blurScope: 'window_document',
    spoofVisibility: true,
    gateRememberDefault: true,
  };
}

export function getEventInfo(eventType, language = 'zh') {
  const info = globalThis.__EventGuardEvents.describe(eventType, language);
  if (info) return { eventType, ...info };
  return {
    eventType,
    label: language === 'en' ? 'Custom event' : '自定义事件',
    risk: language === 'en'
      ? 'Check the target and source before allowing this listener.'
      : '请结合目标元素和来源确认是否放行此监听。',
    category: language === 'en' ? 'Other events' : '其他事件',
  };
}
