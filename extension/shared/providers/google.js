// Unofficial Google Translate web endpoint. No key, generous limits, but not an
// official API: it can change without notice, which is why translate.js chains providers.

export const id = 'google';

export async function translate(text, { to, from = 'auto', signal } = {}) {
  const url = new URL('https://translate.googleapis.com/translate_a/single');
  url.searchParams.set('client', 'gtx');
  url.searchParams.set('sl', from);
  url.searchParams.set('tl', to);
  url.searchParams.append('dt', 't');
  url.searchParams.append('dt', 'bd'); // dictionary entries: alternative meanings for single words
  url.searchParams.set('q', text);

  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`google ${res.status}`);
  const json = await res.json();
  const segments = Array.isArray(json?.[0]) ? json[0] : [];
  const translation = segments.map((s) => (Array.isArray(s) ? s[0] : '')).filter(Boolean).join('').trim();
  if (!translation) throw new Error('google empty');
  const alternatives = [];
  if (Array.isArray(json?.[1])) {
    const seen = new Set([translation.toLowerCase()]);
    for (const entry of json[1]) {
      for (const term of Array.isArray(entry?.[1]) ? entry[1] : []) {
        const t = String(term).trim();
        if (t && !seen.has(t.toLowerCase())) { seen.add(t.toLowerCase()); alternatives.push(t); }
        if (alternatives.length >= 5) break;
      }
      if (alternatives.length >= 5) break;
    }
  }
  return { translation, detectedLang: typeof json?.[2] === 'string' ? json[2] : '', alternatives };
}
