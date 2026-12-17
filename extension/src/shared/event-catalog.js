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

export const EVENT_DESCRIPTIONS = Object.freeze({
  visibilitychange: {
    label: '标签页可见性变化',
    risk: '检测你是否切换到其他标签页或最小化浏览器窗口，常用于监控专注度或暂停页面。',
    category: '切屏与离页监控',
  },
  webkitvisibilitychange: {
    label: '标签页可见性变化（旧版）',
    risk: '与 visibilitychange 相同，用于探测你是否离开当前标签页。',
    category: '切屏与离页监控',
  },
  blur: {
    label: '窗口/元素失焦',
    risk: '监听窗口失去焦点（切换到其他软件或弹窗），常被用来追踪切屏行为。',
    category: '切屏与离页监控',
  },
  beforeunload: {
    label: '关闭/离开页面前',
    risk: '在你关闭标签页或跳转前触发，常用于弹出“确认离开”挽留框或上报离页数据。',
    category: '切屏与离页监控',
  },
  pagehide: {
    label: '页面隐藏/卸载',
    risk: '在页面被关闭、切走或进入缓存时触发，常用于静默发送离页埋点请求。',
    category: '切屏与离页监控',
  },
  unload: {
    label: '页面卸载',
    risk: '在关闭或离开页面时执行回调，常用于上报停留时长与离开轨迹。',
    category: '切屏与离页监控',
  },
  copy: {
    label: '复制内容',
    risk: '监听你的复制动作，可能读取、记录、阻止复制，或向剪贴板注入额外内容。',
    category: '剪贴板与右键',
  },
  cut: {
    label: '剪切内容',
    risk: '监听你的剪切动作，可能记录或拦截你剪切的文本。',
    category: '剪贴板与右键',
  },
  paste: {
    label: '粘贴内容',
    risk: '监听你的粘贴动作，可能探测你从外部粘贴进页面的内容或阻止粘贴。',
    category: '剪贴板与右键',
  },
  contextmenu: {
    label: '右键菜单',
    risk: '监听或屏蔽浏览器右键菜单，常用于禁止检查元素、另存为或复制。',
    category: '剪贴板与右键',
  },
  mouseleave: {
    label: '鼠标移出区域',
    risk: '监测鼠标指针是否移出页面或特定区域，常用于探测离开意图或触发挽留弹窗。',
    category: '敏感行为探测',
  },
  keydown: {
    label: '键盘按下',
    risk: '监听键盘按键，可能记录输入习惯、捕获快捷键（如 F12 / Ctrl+C / 截屏键）。',
    category: '键盘与输入监控',
  },
  keyup: {
    label: '键盘抬起',
    risk: '监听按键释放时机，可能用于键盘记录或行为指纹分析。',
    category: '键盘与输入监控',
  },
  keypress: {
    label: '字符按键（旧版）',
    risk: '监听字符输入事件，可能捕获你的敲击内容。',
    category: '键盘与输入监控',
  },
  fullscreenchange: {
    label: '全屏状态变化',
    risk: '监测你是否退出或进入全屏模式，常用于强约束页面检测退出全屏。',
    category: '切屏与离页监控',
  },
  selectionchange: {
    label: '文本选中变化',
    risk: '实时追踪你在页面上划选了哪些文字。',
    category: '敏感行为探测',
  },
  devicemotion: {
    label: '设备加速度传感器',
    risk: '读取设备移动与加速度数据，可能用于设备指纹或姿态追踪。',
    category: '传感器与状态',
  },
  deviceorientation: {
    label: '设备方向传感器',
    risk: '读取设备倾斜与朝向数据，可能用于设备指纹识别。',
    category: '传感器与状态',
  },
  storage: {
    label: '跨标签本地存储变化',
    risk: '监听同源其他标签页修改 localStorage，可用于跨标签协同或探测多开窗口。',
    category: '传感器与状态',
  },
  popstate: {
    label: '浏览器前进/后退',
    risk: '监听你点击浏览器返回或前进按钮，可能用于拦截返回操作。',
    category: '敏感行为探测',
  },
  scroll: { label: '页面滚动', risk: '常规滚动交互监听。', category: '高频常规交互' },
  scrollend: { label: '滚动结束', risk: '常规滚动结束回调。', category: '高频常规交互' },
  resize: { label: '窗口尺寸变化', risk: '常规布局适配监听（也可能用于探测打开开发者工具）。', category: '高频常规交互' },
  wheel: { label: '滚轮滚动', risk: '常规滚轮缩放或滚动交互。', category: '高频常规交互' },
  load: { label: '资源加载完成', risk: '页面或资源加载完成通知。', category: '页面生命周期' },
  DOMContentLoaded: { label: 'DOM 解析完成', risk: '页面基础结构加载完成初始化回调。', category: '页面生命周期' },
  readystatechange: { label: '文档状态变化', risk: '文档加载阶段变化通知。', category: '页面生命周期' },
  transitionend: { label: 'CSS 过渡结束', risk: '动画过渡结束回调。', category: '高频常规交互' },
  transitionstart: { label: 'CSS 过渡开始', risk: '动画过渡开始回调。', category: '高频常规交互' },
  animationend: { label: 'CSS 动画结束', risk: '动画结束回调。', category: '高频常规交互' },
  animationstart: { label: 'CSS 动画开始', risk: '动画开始回调。', category: '高频常规交互' },
  pointermove: { label: '指针移动', risk: '常规指针追踪（高频）。', category: '高频常规交互' },
  mousemove: { label: '鼠标移动', risk: '常规鼠标轨迹交互（高频）。', category: '高频常规交互' },
  mouseover: { label: '鼠标移入', risk: '悬停样式与提示交互。', category: '高频常规交互' },
  mouseout: { label: '鼠标移出元素', risk: '悬停结束交互。', category: '高频常规交互' },
  mouseenter: { label: '鼠标进入元素', risk: '悬停进入交互。', category: '高频常规交互' },
  focus: { label: '获得焦点', risk: '输入框或窗口获得焦点通知。', category: '高频常规交互' },
  focusin: { label: '焦点进入（冒泡）', risk: '子元素获得焦点通知。', category: '高频常规交互' },
  input: { label: '表单输入', risk: '表单控件实时输入内容变化。', category: '高频常规交互' },
  change: { label: '表单值变更', risk: '表单控件值确认变更。', category: '高频常规交互' },
  click: { label: '鼠标点击', risk: '常规按钮或链接点击交互。', category: '高频常规交互' },
  mousedown: { label: '鼠标按下', risk: '常规按下交互。', category: '高频常规交互' },
  mouseup: { label: '鼠标松开', risk: '常规松开交互。', category: '高频常规交互' },
  pointerdown: { label: '指针按下', risk: '常规指针按下交互。', category: '高频常规交互' },
  pointerup: { label: '指针松开', risk: '常规指针松开交互。', category: '高频常规交互' },
  touchstart: { label: '触控开始', risk: '常规触控交互。', category: '高频常规交互' },
  touchmove: { label: '触控移动', risk: '常规触控滑动交互。', category: '高频常规交互' },
  touchend: { label: '触控结束', risk: '常规触控结束交互。', category: '高频常规交互' },
});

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

export function getEventInfo(eventType) {
  const found = EVENT_DESCRIPTIONS[eventType];
  if (found) {
    return { eventType, ...found };
  }
  return {
    eventType,
    label: `自定义/非常见事件 (${eventType})`,
    risk: `网页正在监听 "${eventType}" 事件，请结合目标元素确认是否符合预期功能。`,
    category: '其他事件',
  };
}
