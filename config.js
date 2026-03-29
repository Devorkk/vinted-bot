'use strict';

const CATALOG_IDS = {
  shoes: [1231, 1242, 5, 16], 
};

const BRANDS = {
  ADIDAS: {
    displayName: 'Adidas',
    searchTerms: ['adidas samba', 'adidas gazelle', 'adidas spezial', 'adidas sl72', 'adidas wales bonner'],
    hotModels: ['samba', 'gazelle', 'spezial', 'sl72', 'wales bonner', 'handball', 'campus'],
  },
  NIKE: {
    displayName: 'Nike',
    searchTerms: ['nike dunk', 'jordan 1', 'nike v2k run', 'nike p-6000', 'nike shox', 'nike cortez'],
    hotModels: ['dunk', 'jordan', 'v2k', 'p-6000', 'shox', 'cortez', 'air max plus'],
  },
  NEW_BALANCE: {
    displayName: 'New Balance',
    searchTerms: ['new balance 1906r', 'new balance 2002r', 'new balance 9060', 'new balance 530', 'new balance 1000'],
    hotModels: ['1906r', '2002r', '9060', '530', '1000', '550'],
  },
  ASICS: {
    displayName: 'Asics',
    searchTerms: ['asics gel-kayano 14', 'asics gel-1130', 'asics gel-nyc', 'asics gt-2160'],
    hotModels: ['kayano 14', '1130', 'nyc', '2160'],
  },
  PUMA: {
    displayName: 'Puma',
    searchTerms: ['puma speedcat', 'puma palermo', 'puma mostro'],
    hotModels: ['speedcat', 'palermo', 'mostro'],
  },
  ON_RUNNING: {
    displayName: 'On Running',
    searchTerms: ['on cloudmonster', 'on cloudsurfer', 'on cloud tilt', 'on roger'],
    hotModels: ['cloudmonster', 'cloudsurfer', 'tilt', 'loewe'],
  },
  HOKA: {
    displayName: 'Hoka',
    searchTerms: ['hoka clifton 9', 'hoka bondi 8', 'hoka tor summit'],
    hotModels: ['clifton', 'bondi', 'tor', 'mafate'],
  },
  SALOMON: {
    displayName: 'Salomon',
    searchTerms: ['salomon xt-6', 'salomon xt-4', 'salomon speedcross'],
    hotModels: ['xt-6', 'xt-4', 'acs pro'],
  },
  UGG: {
    displayName: 'UGG',
    searchTerms: ['ugg ultra mini braidx', 'ugg tazz', 'ugg tasman'],
    hotModels: ['ultra mini', 'tazz', 'tasman', 'disquette'],
  },
  MIU_MIU: {
    displayName: 'Miu Miu',
    searchTerms: ['miu miu x new balance', 'miu miu loafers'],
    hotModels: ['530 miu miu', 'nb 530'],
  },
  CORTEIZ: {
    displayName: 'Corteiz',
    searchTerms: ['corteiz air max 95', 'corteiz rtw'],
    hotModels: ['air max 95', '95'],
  }
};

const COUNTRIES = {
  ES: { domain: 'vinted.es', lang: 'es-ES,es;q=0.9', flag: '🇪🇸', active: true },
  FR: { domain: 'vinted.fr', lang: 'fr-FR,fr;q=0.9', flag: '🇫🇷', active: false },
  IT: { domain: 'vinted.it', lang: 'it-IT,it;q=0.9', flag: '🇮🇹', active: false },
  BE: { domain: 'vinted.be', lang: 'fr-BE,fr;q=0.9', flag: '🇧🇪', active: false }
};

module.exports = {
  BRANDS,
  COUNTRIES,
  CATALOG_IDS,
  getActiveBrands: () => Object.keys(BRANDS)
};
