// Second Google web endpoint (the one Chrome's dictionary extension uses). Separate
// quota from translate_a/single, so it helps when that one starts throttling.

export const id = 'google-dict';

export async function translate(text, { to, from = 'auto', signal } = {}) {
  const url = new URL('https://clients5.google.com/translate_a/t');
  url.searchParams.set('client', 'dict-chrome-ex');
  url.searchParams.set('sl', from);
  url.searchParams.set('tl', to);
  url.searchParams.set('q', text);

  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`google-dict ${res.status}`);
  const json = await res.json();
  const first = Array.isArray(json) ? json[0] : null;
  const translation = String(Array.isArray(first) ? first[0] : first ?? '').trim();
  const detectedLang = Array.isArray(first) && typeof first[1] === 'string' ? first[1] : '';
  if (!translation) throw new Error('google-dict empty');
  return { translation, detectedLang };
}
