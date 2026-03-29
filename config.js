/**
 * ╔══════════════════════════════════════════════════════════════╗
 * ║                    CONFIGURACIÓN CENTRAL                     ║
 * ║        Marcas · Países · Estacionalidad · Filtros           ║
 * ╚══════════════════════════════════════════════════════════════╝
 */

// ─── MARCAS ───────────────────────────────────────────────────────────────────
// catalogIds: IDs de Vinted para la categoría de zapatillas de cada marca
// Ajusta estos IDs haciendo fetch a /api/v2/catalog/categories si cambian

const BRANDS = {
  ADIDAS: {
    displayName: 'Adidas',
    searchTerms: ['adidas'],
    catalogIds: ['1231', '1242'], // Zapatillas hombre + mujer
    // Temporadas en que este brand tiene más salida
    seasons: ['all'],
    // Modelos que históricamente vuelan (para filtrar título)
    hotModels: ['samba', 'gazelle', 'campus', 'forum', 'spezial', 'sl72', 'stan smith', 'superstar'],
  },
  NIKE: {
    displayName: 'Nike',
    searchTerms: ['nike'],
    catalogIds: ['1231', '1242'],
    seasons: ['all'],
    hotModels: ['dunk', 'air force', 'air max', 'jordan', 'cortez', 'blazer', 'sb'],
  },
  ASICS: {
    displayName: 'Asics',
    searchTerms: ['asics'],
    catalogIds: ['1231', '1242'],
    seasons: ['spring', 'summer', 'fall'],
    hotModels: ['gel lyte', 'gel kayano', 'gel nimbus', 'gt-2000', 'novablast', 'kayano'],
  },
  NEW_BALANCE: {
    displayName: 'New Balance',
    searchTerms: ['new balance'],
    catalogIds: ['1231', '1242'],
    seasons: ['all'],
    hotModels: ['550', '990', '992', '993', '574', '530', '2002r', '9060'],
  },
  PUMA: {
    displayName: 'Puma',
    searchTerms: ['puma'],
    catalogIds: ['1231', '1242'],
    seasons: ['spring', 'summer', 'fall'],
    hotModels: ['suede', 'palermo', 'speedcat', 'clyde', 'rs-x'],
  },
  VANS: {
    displayName: 'Vans',
    searchTerms: ['vans'],
    catalogIds: ['1231', '1242'],
    seasons: ['spring', 'summer', 'fall'],
    hotModels: ['old skool', 'sk8-hi', 'authentic', 'era', 'slip-on'],
  },
  CONVERSE: {
    displayName: 'Converse',
    searchTerms: ['converse'],
    catalogIds: ['1231', '1242'],
    seasons: ['spring', 'summer'],
    hotModels: ['chuck taylor', 'all star', 'run star', 'chuck 70'],
  },
  SALOMON: {
    displayName: 'Salomon',
    searchTerms: ['salomon'],
    catalogIds: ['1231', '1242'],
    seasons: ['fall', 'winter'],
    hotModels: ['xt-6', 'xt-4', 'speedcross', 'xa pro', 'pulsar'],
  },
  UGG: {
    displayName: 'UGG',
    searchTerms: ['ugg'],
    catalogIds: ['1231', '1242', '231'], // zapatillas + botas
    seasons: ['fall', 'winter'],
    hotModels: ['classic', 'ultra mini', 'tazz', 'tasman', 'neumel', 'fluff yeah'],
  },
  THE_NORTH_FACE: {
    displayName: 'The North Face',
    searchTerms: ['the north face', 'north face'],
    catalogIds: ['1231', '1242', '231'],
    seasons: ['fall', 'winter'],
    hotModels: ['nuptse', 'vectiv', 'back-to-berkeley'],
  },
  REEBOK: {
    displayName: 'Reebok',
    searchTerms: ['reebok'],
    catalogIds: ['1231', '1242'],
    seasons: ['all'],
    hotModels: ['classic', 'club c', 'workout', 'instapump', 'freestyle'],
  },
  BIRKENSTOCK: {
    displayName: 'Birkenstock',
    searchTerms: ['birkenstock'],
    catalogIds: ['1231', '1242', '231'],
    seasons: ['spring', 'summer'],
    hotModels: ['arizona', 'boston', 'mayari', 'gizeh', 'milano'],
  },
  ON_RUNNING: {
    displayName: 'On Running',
    searchTerms: ['on running', 'on cloud'],
    catalogIds: ['1231', '1242'],
    seasons: ['spring', 'summer', 'fall'],
    hotModels: ['cloudmonster', 'cloudnova', 'cloud 5', 'cloudstratus'],
  },
};

// ─── PAÍSES ───────────────────────────────────────────────────────────────────
// Necesitas una cookie válida POR PAÍS para los que actives.
// Las vars de entorno siguen el patrón: COOKIE_ES, CSRF_ES, COOKIE_FR, etc.

const COUNTRIES = {
  ES: {
    domain:   'vinted.es',
    lang:     'es-ES,es;q=0.9',
    currency: 'EUR',
    flag:     '🇪🇸',
    active:   true,
    cookie:   process.env.COOKIE_ES,
    csrf:     process.env.CSRF_ES,
  },
  FR: {
    domain:   'vinted.fr',
    lang:     'fr-FR,fr;q=0.9',
    currency: 'EUR',
    flag:     '🇫🇷',
    active:   false,
    cookie:   process.env.COOKIE_FR,
    csrf:     process.env.CSRF_FR,
  },
  IT: {
    domain:   'vinted.it',
    lang:     'it-IT,it;q=0.9',
    currency: 'EUR',
    flag:     '🇮🇹',
    active:   false,
    cookie:   process.env.COOKIE_IT,
    csrf:     process.env.CSRF_IT,
  },
  PT: {
    domain:   'vinted.pt',
    lang:     'pt-PT,pt;q=0.9',
    currency: 'EUR',
    flag:     '🇵🇹',
    active:   false,
    cookie:   process.env.COOKIE_PT,
    csrf:     process.env.CSRF_PT,
  },
  DE: {
    domain:   'vinted.de',
    lang:     'de-DE,de;q=0.9',
    currency: 'EUR',
    flag:     '🇩🇪',
    active:   false,
    cookie:   process.env.COOKIE_DE,
    csrf:     process.env.CSRF_DE,
  },
  NL: {
    domain:   'vinted.nl',
    lang:     'nl-NL,nl;q=0.9',
    currency: 'EUR',
    flag:     '🇳🇱',
    active:   false,
    cookie:   process.env.COOKIE_NL,
    csrf:     process.env.CSRF_NL,
  },
  BE: {
    domain:   'vinted.be',
    lang:     'fr-BE,fr;q=0.9',
    currency: 'EUR',
    flag:     '🇧🇪',
    active:   false,
    cookie:   process.env.COOKIE_BE,
    csrf:     process.env.CSRF_BE,
  },
  PL: {
    domain:   'vinted.pl',
    lang:     'pl-PL,pl;q=0.9',
    currency: 'PLN',
    flag:     '🇵🇱',
    active:   false,
    cookie:   process.env.COOKIE_PL,
    csrf:     process.env.CSRF_PL,
  },
  CZ: {
    domain:   'vinted.cz',
    lang:     'cs-CZ,cs;q=0.9',
    currency: 'CZK',
    flag:     '🇨🇿',
    active:   false,  // Actívalo cuando tengas la cookie
    cookie:   process.env.COOKIE_CZ,
    csrf:     process.env.CSRF_CZ,
  },
  UK: {
    domain:   'vinted.co.uk',
    lang:     'en-GB,en;q=0.9',
    currency: 'GBP',
    flag:     '🇬🇧',
    active:   false,  // Actívalo cuando tengas la cookie
    cookie:   process.env.COOKIE_UK,
    csrf:     process.env.CSRF_UK,
  },
};

// ─── LÓGICA ESTACIONAL ────────────────────────────────────────────────────────

/**
 * Devuelve la temporada actual basándose en el mes.
 * Puedes ajustar los rangos si tu mercado es más cálido/frío.
 */
function getCurrentSeason() {
  const month = new Date().getMonth() + 1; // 1-12
  if (month >= 3  && month <= 5)  return 'spring';
  if (month >= 6  && month <= 8)  return 'summer';
  if (month >= 9  && month <= 11) return 'fall';
  return 'winter'; // dic, ene, feb
}

/**
 * Devuelve las marcas a escanear en este momento.
 * Combina las que son "all" + las que coinciden con la temporada actual.
 * 
 * Lógica:
 *   - 'all'    → siempre activa
 *   - 'summer' → junio-agosto
 *   - 'winter' → dic-feb (UGG, TNF, etc.)
 *   - 'spring' → mar-may
 *   - 'fall'   → sep-nov
 */
function getActiveBrands() {
  const season = getCurrentSeason();
  return Object.keys(BRANDS).filter(key => {
    const s = BRANDS[key].seasons;
    return s.includes('all') || s.includes(season);
  });
}

// ─── FILTROS DE PRECIO ────────────────────────────────────────────────────────
// Define tu rango de precio de interés.
// null = sin límite

const PRICE_FILTERS = {
  min: process.env.PRICE_MIN || null,  // Ej: "15"
  max: process.env.PRICE_MAX || null,  // Ej: "200"
};

// ─── EXPORTS ──────────────────────────────────────────────────────────────────
module.exports = { BRANDS, COUNTRIES, getActiveBrands, getCurrentSeason, PRICE_FILTERS };
