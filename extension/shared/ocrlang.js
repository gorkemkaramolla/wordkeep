// Which Tesseract model reads a given language or script. Models other than English are
// downloaded once from the tesseract.js-data CDN and cached by Tesseract in IndexedDB.

// chrome.i18n.detectLanguage (CLD) codes → Tesseract model names
const BY_LANG = {
  af: 'afr', am: 'amh', ar: 'ara', az: 'aze', be: 'bel', bg: 'bul', bn: 'ben', bs: 'bos', ca: 'cat', ceb: 'ceb',
  cs: 'ces', cy: 'cym', da: 'dan', de: 'deu', el: 'ell', en: 'eng', eo: 'epo', es: 'spa', et: 'est', eu: 'eus',
  fa: 'fas', fi: 'fin', fil: 'tgl', fr: 'fra', ga: 'gle', gl: 'glg', gu: 'guj', he: 'heb', hi: 'hin', hr: 'hrv',
  ht: 'hat', hu: 'hun', hy: 'hye', id: 'ind', is: 'isl', it: 'ita', iw: 'heb', ja: 'jpn', jv: 'jav', ka: 'kat',
  kk: 'kaz', km: 'khm', kn: 'kan', ko: 'kor', ku: 'kur', ky: 'kir', la: 'lat', lo: 'lao', lt: 'lit', lv: 'lav',
  mk: 'mkd', ml: 'mal', mr: 'mar', ms: 'msa', mt: 'mlt', my: 'mya', ne: 'nep', nl: 'nld', no: 'nor', nb: 'nor',
  pa: 'pan', pl: 'pol', ps: 'pus', pt: 'por', ro: 'ron', ru: 'rus', si: 'sin', sk: 'slk', sl: 'slv', sq: 'sqi',
  sr: 'srp', sv: 'swe', sw: 'swa', ta: 'tam', te: 'tel', tg: 'tgk', th: 'tha', tl: 'tgl', tr: 'tur', uk: 'ukr',
  ur: 'urd', uz: 'uzb', vi: 'vie', yi: 'yid', zh: 'chi_sim', 'zh-Hans': 'chi_sim', 'zh-Hant': 'chi_tra', 'zh-TW': 'chi_tra',
};

// Tesseract OSD script names → the most common language written in it
const BY_SCRIPT = {
  Arabic: 'ara', Armenian: 'hye', Bengali: 'ben', Cyrillic: 'rus', Devanagari: 'hin', Ethiopic: 'amh',
  Georgian: 'kat', Greek: 'ell', Gujarati: 'guj', Gurmukhi: 'pan', Han: 'chi_sim', Hangul: 'kor', Korean: 'kor',
  Hebrew: 'heb', Hiragana: 'jpn', Japanese: 'jpn', Kannada: 'kan', Katakana: 'jpn', Khmer: 'khm', Lao: 'lao',
  Malayalam: 'mal', Myanmar: 'mya', Oriya: 'ori', Sinhala: 'sin', Tamil: 'tam', Telugu: 'tel', Thai: 'tha', Tibetan: 'bod',
};

/** Tesseract model for a CLD language code, or null. */
export const modelForLang = (code) => (code && (BY_LANG[code] || BY_LANG[code.split('-')[0]])) || null;
/** Tesseract model for an OSD script name, or null (Latin is read by the first pass). */
export const modelForScript = (script) => BY_SCRIPT[script] || null;
