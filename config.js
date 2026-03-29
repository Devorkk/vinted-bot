'use strict';

const CATALOG_IDS = {
  shoes: [5, 16, 1231, 1242]
};

const BRANDS = {
  ADIDAS: {
    searchTerms: ['adidas samba', 'adidas gazelle', 'adidas campus', 'adidas spezial']
  },
  NIKE: {
    searchTerms: ['nike dunk', 'nike air force 1', 'jordan 1', 'nike sb']
  },
  NEW_BALANCE: {
    searchTerms: ['new balance 550', 'new balance 2002r', 'new balance 9060']
  },
  ASICS: {
    searchTerms: ['asics gel kayano', 'asics gel 1130']
  }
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
