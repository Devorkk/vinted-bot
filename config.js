'use strict';

/**
 * ╔══════════════════════════════════════════════════════════════╗
 * ║              CONFIGURACIÓN CENTRAL v4.1                       ║
 * ╚══════════════════════════════════════════════════════════════╝
 */

const CATALOG_IDS = {
  // IDs de Vinted: 1231 (Hombre > Zapatos), 16 (Mujer > Zapatos), 1242 (Zapatillas Mujer)
  shoes: [1231, 16, 1242, 1238, 1241, 1240, 1239, 1237, 1236, 1235, 1234, 1233, 1232, 1231, 5, 237, 238, 239, 240, 241]
};

const NOT_SHOES_KEYWORDS = [
  'camiseta', 'camisetas', 'sudadera', 'sudaderas', 'pantalón', 'pantalones',
  'chaqueta', 'chaquetas', 'vestido', 'vestidos', 'falda', 'faldas',
  'calcetines', 'calcetín', 'cordones', 'plantilla', 'plantillas',
  't-shirt', 'hoodie', 'sweatshirt', 'jersey', 'shorts', 'leggings',
  'bolso', 'bolsos', 'mochila', 'mochilas', 'gorra', 'gorras', 'gafas',
  'perfume', 'crema', 'reloj', 'relojes', 'cinturón', 'bermudas', 'vaqueros'
];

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

const COUNTRIES = {
  ES: { domain: 'vinted.es', lang: 'es-ES,es;q=0.9', currency: 'EUR', flag: '🇪🇸', active: true, cookie: process.env.COOKIE_ES, csrf: process.env.CSRF_ES },
  FR: { domain: 'vinted.fr', lang: 'fr-FR,fr;q=0.9', currency: 'EUR', flag: '🇫🇷', active: false, cookie: process.env.COOKIE_FR, csrf: process.env.CSRF_FR },
  IT: { domain: 'vinted.it', lang: 'it-IT,it;q=0.9', currency: 'EUR', flag: '🇮🇹', active: false, cookie: process.env.COOKIE_IT, csrf: process.env.CSRF_IT },
};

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

const PRICE_FILTERS = {
  min: process.env.PRICE_MIN || null,
  max: process.env.PRICE_MAX || null,
};

module.exports = {
  BRANDS,
  COUNTRIES,
  CATALOG_IDS,
  NOT_SHOES_KEYWORDS,
  getActiveBrands,
  getCurrentSeason,
  PRICE_FILTERS,
};
