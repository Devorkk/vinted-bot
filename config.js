'use strict';

const CATALOG_IDS = {
  shoes: [1231, 1242, 5, 16], 
};

const BRANDS = {
  ADIDAS: {
    displayName: 'Adidas',
    searchTerms: ['adidas samba', 'adidas gazelle', 'adidas campus', 'adidas spezial', 'adidas sl72'],
    hotModels: ['samba', 'gazelle', 'campus', 'spezial', 'sl72'],
  },
  NIKE: {
    displayName: 'Nike',
    searchTerms: ['nike dunk', 'nike air force 1', 'jordan 1', 'nike sb', 'nike air max'],
    hotModels: ['dunk', 'air force', 'jordan', 'sb'],
  },
  NEW_BALANCE: {
    displayName: 'New Balance',
    searchTerms: ['new balance 550', 'new balance 2002r', 'new balance 9060', 'new balance 1906'],
    hotModels: ['550', '2002r', '9060', '1906', '530'],
  },
  ASICS: {
    displayName: 'Asics',
    searchTerms: ['asics gel kayano', 'asics gel 1130', 'asics gel nyc'],
    hotModels: ['kayano', '1130', 'nyc'],
  },
  PUMA: {
    displayName: 'Puma',
    searchTerms: ['puma speedcat', 'puma palermo'],
    hotModels: ['speedcat', 'palermo'],
  },
  SALOMON: {
    displayName: 'Salomon',
    searchTerms: ['salomon xt-6', 'salomon xt-4'],
    hotModels: ['xt-6', 'xt-4'],
  },
  UGG: {
    displayName: 'UGG',
    searchTerms: ['ugg ultra mini', 'ugg tasman', 'ugg tazz'],
    hotModels: ['ultra mini', 'tasman', 'tazz'],
  }
};

const COUNTRIES = {
  ES: { domain: 'vinted.es', lang: 'es-ES,es;q=0.9', flag: '🇪🇸', active: true },
  FR: { domain: 'vinted.fr', lang: 'fr-FR,fr;q=0.9', flag: '🇫🇷', active: false },
  IT: { domain: 'vinted.it', lang: 'it-IT,it;q=0.9', flag: '🇮🇹', active: false }
};

module.exports = {
  BRANDS,
  COUNTRIES,
  CATALOG_IDS,
  getActiveBrands: () => Object.keys(BRANDS)
};
