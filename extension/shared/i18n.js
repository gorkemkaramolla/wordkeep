// Thin wrapper over chrome.i18n plus a declarative DOM pass.
//   <span data-i18n="save"></span>                → textContent
//   <input data-i18n-placeholder="searchPlaceholder">
//   <button data-i18n-title="close" data-i18n-aria="close">

export const t = (key, ...subs) => {
  const msg = chrome.i18n.getMessage(key, subs.map(String));
  return msg || key;
};

/** The locale the UI strings are actually shown in, so dates and numbers match the text. */
export const uiLocale = () =>
  chrome.i18n.getMessage('localeCode') || chrome.i18n.getUILanguage?.() || navigator.language;

export function localizeDocument(root = document) {
  for (const el of root.querySelectorAll('[data-i18n]')) el.textContent = t(el.dataset.i18n);
  for (const el of root.querySelectorAll('[data-i18n-placeholder]')) el.placeholder = t(el.dataset.i18nPlaceholder);
  for (const el of root.querySelectorAll('[data-i18n-title]')) el.title = t(el.dataset.i18nTitle);
  for (const el of root.querySelectorAll('[data-i18n-aria]')) el.setAttribute('aria-label', t(el.dataset.i18nAria));
  const title = root.querySelector?.('title[data-i18n]');
  if (title) document.title = t(title.dataset.i18n);
  document.documentElement.lang = uiLocale().split('-')[0];
}
