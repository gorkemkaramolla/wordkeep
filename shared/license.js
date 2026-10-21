// Entitlement hook. Everything is unlocked today; a future paid tier plugs in here
// (e.g. validate a license key stored in chrome.storage.sync) without touching callers.

export const FEATURES = Object.freeze({
  EXPORT: 'export',
  TAGS: 'tags',
  UNLIMITED: 'unlimited',
});

export async function isPro() {
  return true;
}

export async function can(_feature) {
  return isPro();
}
