// MyMemory: official free API (no key, ~5k chars/day). Used as a fallback.
// It requires an explicit source language, so we default to English when detection is unknown.

export const id = 'mymemory';

export async function translate(text, { to, from = 'auto', signal } = {}) {
  const src = from === 'auto' ? 'en' : from;
  const url = new URL('https://api.mymemory.translated.net/get');
  url.searchParams.set('q', text);
  url.searchParams.set('langpair', `${src}|${to}`);

  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`mymemory ${res.status}`);
  const json = await res.json();
  const translation = String(json?.responseData?.translatedText ?? '').trim();
  if (json?.responseStatus !== 200 || !translation || /MYMEMORY WARNING|QUERY LENGTH LIMIT/i.test(translation)) {
    throw new Error('mymemory unusable');
  }
  return { translation, detectedLang: src };
}
