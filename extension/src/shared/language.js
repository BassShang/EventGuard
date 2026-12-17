import './i18n.js';

export const { t, diagnostic, snippetCode } = globalThis.__EventGuardI18n;

// Only touch marked static nodes. Preserve the active tab, inputs and pending decisions.
export function bindLanguage(refresh) {
  const button = document.getElementById('language');
  button.addEventListener('click', async () => {
    button.disabled = true;
    try {
      await chrome.storage.local.set({ uiLanguage: button.lang });
    } catch (error) {
      window.alert(`${t('languageError')}: ${error.message}`);
    } finally {
      button.disabled = false;
    }
  });
  return globalThis.__EventGuardI18n.watch((language) => {
    document.documentElement.lang = language === 'zh' ? 'zh-CN' : 'en';
    button.lang = language === 'en' ? 'zh' : 'en';
    button.textContent = language === 'en' ? '中文' : 'English';
    for (const el of document.querySelectorAll('[data-i18n]')) el.textContent = t(el.dataset.i18n);
    for (const el of document.querySelectorAll('[data-placeholder]')) el.placeholder = t(el.dataset.placeholder);
    for (const el of document.querySelectorAll('[data-title]')) el.title = t(el.dataset.title);
    refresh();
  });
}
