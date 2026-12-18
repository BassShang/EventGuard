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
const states = en
  ? { ask: 'Default: Ask', block: 'Default: Block', allow: 'Default: Allow' }
  : { ask: '默认询问', block: '默认拦截', allow: '默认放行' };
for (const item of eventCatalog) {
  if (en) Object.assign(item, item.en);
  picker.add(new Option(item.label + ' · ' + item.name, item.name));
}
function show(name) {
  const current = eventCatalog.find((item) => item.name === name);
  choices.forEach((button) => button.setAttribute('aria-pressed', String(button.dataset.event === name)));
  picker.value = choices.some((button) => button.dataset.event === name) ? '' : name;
  byId('event-name').textContent = name;
  byId('state').textContent = states[current.action];
  byId('state').dataset.mode = current.action;
  byId('request').textContent = current.label;
  const scope = name !== 'blur' ? '' : en ? 'Field blur is allowed. ' : '默认只拦截窗口和文档失焦，输入框失焦放行。';
  byId('explanation').textContent = scope + current.risk;
}
choices.forEach((button) => (button.onclick = () => show(button.dataset.event)));
picker.onchange = () => show(picker.value || 'copy');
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
