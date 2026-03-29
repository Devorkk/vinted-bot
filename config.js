'use strict';

/**
 * ╔══════════════════════════════════════════════════════════════╗
 * ║              CONFIGURACIÓN CENTRAL v4                        ║
 * ╚══════════════════════════════════════════════════════════════╝
 */

// ─── IDs DE CATÁLOGO REALES (extraídos del HAR de vinted.es) ─────────────────
// Verificados directamente en la API de Vinted ES.
// 1231 = Calzado Hombre (contiene: zapatillas, botas, zapatos vestir...)
// 1242 = Zapatillas Mujer (subcategoría dentro de 1231 en algunos endpoints)
// 16   = Calzado Mujer (categoría raíz mujer)
// Para máxima cobertura usamos 1231 que incluye todas las subcategorías.

const CATALOG_IDS = {
  shoes: [1231, 1242], // Solo calzado — hombre + mujer
};

// ─── MARCAS ───────────────────────────────────────────────────────────────────
// searchTerms: términos de búsqueda en la API. El primero es el principal.
// Se busca por término, no solo por ID de marca, para capturar también
// a vendedores que ponen "Sin marca" pero escriben la marca en el título.

const BRANDS = {
  ADIDAS: {
    displayName: 'Adidas',
    searchTerms: ['adidas samba', 'adidas gazelle', 'adidas campus', 'adidas'],
    seasons: ['all'],
    hotModels: ['samba', 'gazelle', 'campus', 'forum', 'spezial', 'sl72', 'stan smith', 'superstar', 'handball'],
  },
  NIKE: {
    displayName: 'Nike',
    searchTerms: ['nike dunk', 'nike air force', 'nike air max', 'jordan', 'nike'],
    seasons: ['all'],
    hotModels: ['dunk', 'air force 1', 'air max', 'jordan', 'cortez', 'blazer', 'sb dunk', 'huarache'],
  },
  NEW_BALANCE: {
    displayName: 'New Balance',
    searchTerms: ['new balance 550', 'new balance 990', 'new balance 9060', 'new balance'],
    seasons: ['all'],
    hotModels: ['550', '990', '992', '993', '574', '530', '2002r', '9060', '1906'],
  },
  ASICS: {
    displayName: 'Asics',
    searchTerms: ['asics gel', 'asics'],
    seasons: ['spring', 'summer', 'fall'],
    hotModels: ['gel lyte', 'gel kayano', 'gel nimbus', 'novablast', 'gt-2000', 'gel-1130'],
  },
  PUMA: {
    displayName: 'Puma',
    searchTerms: ['puma suede', 'puma palermo', 'puma speedcat', 'puma'],
    seasons: ['spring', 'summer', 'fall'],
    hotModels: ['suede', 'palermo', 'speedcat', 'clyde', 'rs-x'],
  },
  VANS: {
    displayName: 'Vans',
    searchTerms: ['vans old skool', 'vans sk8', 'vans'],
    seasons: ['spring', 'summer', 'fall'],
    hotModels: ['old skool', 'sk8-hi', 'authentic', 'era', 'slip-on'],
  },
  CONVERSE: {
    displayName: 'Converse',
    searchTerms: ['converse chuck', 'converse all star', 'converse'],
    seasons: ['spring', 'summer'],
    hotModels: ['chuck taylor', 'chuck 70', 'all star', 'run star'],
  },
  SALOMON: {
    displayName: 'Salomon',
    searchTerms: ['salomon xt', 'salomon'],
    seasons: ['fall', 'winter'],
    hotModels: ['xt-6', 'xt-4', 'speedcross', 'xa pro', 'pulsar'],
  },
  UGG: {
    displayName: 'UGG',
    searchTerms: ['ugg ultra mini', 'ugg tazz', 'ugg tasman', 'ugg classic', 'ugg'],
    seasons: ['fall', 'winter'],
    hotModels: ['ultra mini', 'tazz', 'tasman', 'neumel', 'fluff yeah', 'classic'],
  },
  THE_NORTH_FACE: {
    displayName: 'The North Face',
    searchTerms: ['north face nuptse', 'north face vectiv', 'north face'],
    seasons: ['fall', 'winter'],
    hotModels: ['nuptse', 'vectiv', 'back-to-berkeley', 'berkeley'],
  },
  REEBOK: {
    displayName: 'Reebok',
    searchTerms: ['reebok club c', 'reebok classic', 'reebok'],
    seasons: ['all'],
    hotModels: ['club c', 'classic leather', 'workout', 'instapump', 'freestyle'],
  },
  BIRKENSTOCK: {
    displayName: 'Birkenstock',
    searchTerms: ['birkenstock arizona', 'birkenstock boston', 'birkenstock'],
    seasons: ['spring', 'summer'],
    hotModels: ['arizona', 'boston', 'mayari', 'gizeh', 'milano'],
  },
  ON_RUNNING: {
    displayName: 'On Running',
    searchTerms: ['on running cloud', 'on cloudmonster', 'on running'],
    seasons: ['spring', 'summer', 'fall'],
    hotModels: ['cloudmonster', 'cloudnova', 'cloud 5', 'cloudstratus', 'cloudsurfer'],
  },
};

// ─── PAÍSES ───────────────────────────────────────────────────────────────────
// active: false = país ignorado hasta que pongas su cookie en las env vars.
// Para activar un país: pon su cookie → cambia active a true.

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
    active:   false, // Activa cuando tengas COOKIE_FR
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
  UK: {
    domain:   'vinted.co.uk',
    lang:     'en-GB,en;q=0.9',
    currency: 'GBP',
    flag:     '🇬🇧',
    active:   false,
    cookie:   process.env.COOKIE_UK,
    csrf:     process.env.CSRF_UK,
  },
};

// ─── ESTACIONALIDAD ───────────────────────────────────────────────────────────

function getCurrentSeason() {
  const m = new Date().getMonth() + 1;
  if (m >= 3  && m <= 5)  return 'spring';
  if (m >= 6  && m <= 8)  return 'summer';
  if (m >= 9  && m <= 11) return 'fall';
  return 'winter';
}

function getActiveBrands() {
  const season = getCurrentSeason();
  return Object.keys(BRANDS).filter(k => {
    const s = BRANDS[k].seasons;
    return s.includes('all') || s.includes(season);
  });
}

// ─── FILTROS DE PRECIO ────────────────────────────────────────────────────────

const PRICE_FILTERS = {
  min: process.env.PRICE_MIN || null,
  max: process.env.PRICE_MAX || null,
};

// ─── EXPORTS ──────────────────────────────────────────────────────────────────

module.exports = {
  BRANDS,
  COUNTRIES,
  CATALOG_IDS,
  getActiveBrands,
  getCurrentSeason,
  PRICE_FILTERS,
};
