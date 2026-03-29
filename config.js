'use strict';

const CATALOG_IDS = {
  // 1231: Calzado Hombre, 16: Calzado Mujer, 1242: Zapatillas Mujer
  shoes: [1231, 1242, 5, 16] 
};

const BRANDS = {
  ADIDAS: { searchTerms: ['adidas samba', 'adidas gazelle', 'adidas campus', 'adidas spezial', 'adidas sl72'] },
  NIKE: { searchTerms: ['nike dunk', 'nike air force 1', 'jordan 1', 'nike sb', 'nike air max'] },
  NEW_BALANCE: { searchTerms: ['new balance 550', 'new balance 2002r', 'new balance 9060', 'new balance 1906', 'new balance 530'] },
  ASICS: { searchTerms: ['asics gel kayano', 'asics gel 1130', 'asics gel nyc'] },
  PUMA: { searchTerms: ['puma speedcat', 'puma palermo', 'puma suede'] },
  SALOMON: { searchTerms: ['salomon xt-6', 'salomon xt-4', 'salomon acs pro'] },
  UGG: { searchTerms: ['ugg ultra mini', 'ugg tasman', 'ugg tazz'] },
  BIRKENSTOCK: { searchTerms: ['birkenstock boston', 'birkenstock arizona'] },
  VANS: { searchTerms: ['vans knu skool', 'vans old skool'] },
  CONVERSE: { searchTerms: ['converse chuck 70', 'converse run star'] }
};

const COUNTRIES = {
  ES: { domain: 'vinted.es', lang: 'es-ES,es;q=0.9', flag: '🇪🇸', active: true },
  FR: { domain: 'vinted.fr', lang: 'fr-FR,fr;q=0.9', flag: '🇫🇷', active: true },
  IT: { domain: 'vinted.it', lang: 'it-IT,it;q=0.9', flag: '🇮🇹', active: true }
};

module.exports = {
  BRANDS,
  COUNTRIES,
  CATALOG_IDS,
  getActiveBrands: () => Object.keys(BRANDS)
};
