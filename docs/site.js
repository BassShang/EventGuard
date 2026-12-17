'use strict';
const en = document.documentElement.lang === 'en';
const lang = document.querySelector('.language');
lang.onclick = () => { lang.hash = location.hash; };

const motion = matchMedia('(prefers-reduced-motion: reduce)');
for (const film of document.querySelectorAll('figure')) {
  const link = film.querySelector('a');
  const img = link.querySelector('img');
  const poster = img.src;
  const control = document.createElement('button');
  film.querySelector('figcaption').append(control);
  function play(active) {
    img.src = active ? link.href : poster;
    control.textContent = active ? (en ? 'Stop' : '停止') : (en ? 'Play' : '播放');
  }
  control.onclick = () => play(img.src === poster);
  motion.addEventListener('change', () => play(!motion.matches));
  play(!motion.matches);
}

const byId = (id) => document.getElementById(id);
const menu = byId('menu');
const nav = byId('nav');
function toggleNav(open) {
  menu.setAttribute('aria-expanded', String(open));
  menu.textContent = open ? '×' : '☰';
  nav.classList.toggle('open', open);
  if (open) document.addEventListener('keydown', closeOnEscape);
  else document.removeEventListener('keydown', closeOnEscape);
}
menu.onclick = () => toggleNav(!nav.classList.contains('open'));
nav.onclick = () => toggleNav(false);
function closeOnEscape(e) {
  if (e.key === 'Escape' && nav.classList.contains('open')) {
    toggleNav(false);
    menu.focus();
  }
}

const art = document.querySelector('.art');
const messages = [en ? 'BLOCKED!' : '已拦截', 'blur ×', 'pagehide ×', 'unload ×'];
let messageIndex = 0;
art.onclick = () => {
  messageIndex = (messageIndex + 1) % messages.length;
  art.querySelector('.bubble').textContent = messages[messageIndex];
  art.classList.add('hit');
};
art.onanimationend = (e) => {
  if (e.animationName === 'hop') art.classList.remove('hit');
};

const picker = byId('event-picker');
const choices = [...document.querySelectorAll('[data-event]')];
const states = en ? { ask: 'Your call', block: 'Blocked', allow: 'Allowed' } : { ask: '等待确认', block: '已拦截', allow: '已放行' };
const headings = en ? {
  copy: 'A page wants to listen for copies',
  visibilitychange: 'A page wants to detect tab switches',
  keydown: 'A page wants to detect key presses',
  click: 'A page wants to respond to clicks',
} : {
  copy: '网页想监听你的复制操作',
  visibilitychange: '网页想知道你是否切走了标签页',
  keydown: '网页想监听你按下的键',
  click: '网页想响应你的点击',
};
for (const item of eventCatalog) {
  if (en) Object.assign(item, item.en);
  picker.add(new Option(item.label + ' · ' + item.name, item.name));
}
let current;
function show(name, decision) {
  current = eventCatalog.find((item) => item.name === name);
  const action = decision || current.action;
  const waiting = action === 'ask';
  choices.forEach((button) => button.setAttribute('aria-pressed', String(button.dataset.event === name)));
  picker.value = choices.some((button) => button.dataset.event === name) ? '' : name;
  byId('event-name').textContent = name;
  byId('state').textContent = (waiting || decision ? '' : en ? 'Default: ' : '默认') + states[action];
  byId('state').dataset.mode = action;
  byId('request').textContent = headings[name] || (en ? 'Listener · ' : '监听请求 · ') + current.label;
  const note = name !== 'blur' ? '' : en ? 'This example uses window blur. Field blur is allowed. ' : '这里模拟窗口失焦，输入框失焦默认放行。';
  const result = en
    ? action === 'block' ? 'This listener will not run.' : 'This listener can respond to future events.'
    : action === 'block' ? '这条监听的回调不会执行。' : '网页可以响应这个事件。';
  byId('explanation').textContent = decision ? result : note + current.risk;
  byId('decide').hidden = !waiting;
  byId('reset').hidden = !decision;
}
choices.forEach((button) => (button.onclick = () => show(button.dataset.event)));
picker.onchange = () => show(picker.value || 'copy');
byId('decide').onclick = (e) => {
  if (!e.target.value) return;
  show(current.name, e.target.value);
  byId('reset').focus({ preventScroll: true });
};
byId('reset').onclick = () => {
  show(current.name);
  byId('decide').querySelector('button').focus({ preventScroll: true });
};
show('copy');

const copyButton = byId('copy-address');
let restoreLabel;
copyButton.onclick = async () => {
  const address = copyButton.previousElementSibling;
  try {
    await navigator.clipboard.writeText(address.textContent);
    copyButton.textContent = en ? 'Copied' : '已复制';
  } catch {
    const range = document.createRange();
    range.selectNodeContents(address);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    copyButton.textContent = en ? 'Copy manually' : '请手动复制';
  }
  clearTimeout(restoreLabel);
  restoreLabel = setTimeout(() => {
    copyButton.textContent = en ? 'Copy address' : '复制地址';
  }, 2500);
};
