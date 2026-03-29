/**
 * ╔══════════════════════════════════════════════════════════════════╗
 * ║          VINTED SNEAKER SPY — EURO EDITION v4.1                 ║
 * ║  Multi-idioma · Anti-Ropa · Verificación Real de Ventas         ║
 * ╚══════════════════════════════════════════════════════════════════╝
 */

'use strict';

require('dotenv').config();
const axios       = require('axios');
const https       = require('https');
const mongoose    = require('mongoose');
const TelegramBot = require('node-telegram-bot-api');
const http        = require('http');
const { BRANDS, COUNTRIES, CATALOG_IDS, getActiveBrands, PRICE_FILTERS } = require('./config');

// ─── SERVIDOR HTTP ────────────────────────────────────────────────────────────
const PORT = process.env.PORT || 3000;
http.createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ status: 'online', uptime: Math.round(process.uptime()) }));
}).listen(PORT, () => console.log(`[HTTP] Puerto ${PORT}`));

// ─── TELEGRAM ─────────────────────────────────────────────────────────────────
const bot     = new TelegramBot(process.env.TELEGRAM_TOKEN, { polling: true });
const CHAT_ID = process.env.TELEGRAM_CHAT_ID;

// ─── ESTADO GLOBAL ────────────────────────────────────────────────────────────
let isScanning    = false;
let isChecking    = false;
const cookieCache = {};

// ─── SCHEMAS MONGODB ──────────────────────────────────────────────────────────
const ItemSchema = new mongoose.Schema({
  vintedId:    { type: String, required: true, unique: true },
  country:     { type: String, index: true },
  brand:       { type: String, index: true },
  brandRaw:    String,
  title:       String,
  price:       { type: Number, index: true },
  size:        String,
  favs:        { type: Number, default: 0 },
  url:         String,
  condition:   String,
  imageUrl:    String,
  scannedAt:   { type: Date, default: Date.now, index: true },
  checkedAt:   { type: Date, default: Date.now },
  soldAt:      Date,
  isSold:      { type: Boolean, default: false, index: true },
  hoursToSell: Number,
  score:       Number,
  notified:    { type: Boolean, default: false },
  hotNotified: { type: Boolean, default: false },
});

const DailyStatsSchema = new mongoose.Schema({
  date:         { type: String, required: true, unique: true },
  totalScanned: { type: Number, default: 0 },
  totalSold:    { type: Number, default: 0 },
  fastSellers:  { type: Number, default: 0 },
  byBrand:      { type: Map, of: Number, default: {} },
  byCountry:    { type: Map, of: Number, default: {} },
});

const Item       = mongoose.model('Item',       ItemSchema);
const DailyStats = mongoose.model('DailyStats', DailyStatsSchema);

mongoose.connect(process.env.MONGO_URI)
  .then(() => log('✅ MongoDB conectado.'))
  .catch(e  => console.error('❌ MongoDB error:', e.message));

// ─── UTILIDADES ───────────────────────────────────────────────────────────────
const sleep       = ms => new Promise(r => setTimeout(r, ms));
const randomDelay = (min = 800, max = 2500) => sleep(min + Math.random() * (max - min));

async function log(msg, important = false) {
  const t = new Date().toLocaleTimeString('es-ES');
  console.log(`[${t}] ${msg.replace(/<[^>]+>/g, '')}`);
  try {
    await bot.sendMessage(CHAT_ID, `<code>[${t}]</code> ${important ? '🔔 ' : ''}${msg}`, { parse_mode: 'HTML' });
  } catch (e) { console.error('[log] Telegram error:', e.message); }
}

function calcScore(favs, hoursToSell, price) {
  let s = (favs || 0) * 10;
  if (hoursToSell) s += Math.max(0, (24 - hoursToSell)) * 5;
  if (price >= 20 && price <= 120) s += 30;
  return Math.round(s);
}

// ─── FILTRADO MULTI-IDIOMA EUROPA ─────────────────────────────────────────────

const NOT_SHOES_KEYWORDS = [
  'camiseta', 'sudadera', 'pantalón', 'chaqueta', 'vestido', 'bolso', 'gorra', 'reloj', 'cinturón', 't-shirt', 
  'maillot', 'pull', 'sweat', 'pantalon', 'veste', 'sac', 'casquette', 'maglia', 'felpa', 'pantaloni', 'giacca', 
  'borsa', 'calze', 'cappellino', 'shirt', 'hoodie', 'pants', 'jacket', 'bag', 'socks', 'cap', 'watch', 'belt', 
  'accessory', 'hose', 'mütze', 'tasche'
];

const SHOE_KEYWORDS = [
  'sneakers', 'shoes', 'chaussures', 'scarpe', 'zapatillas', 'zapatos', 'baskets', 
  'schuhe', 'boots', 'botas', 'stivali', 'tenis', 'low', 'high', 'mid', 'retro', 'og'
];

function looksLikeShoes(title) {
  if (!title) return false;
  const lower = title.toLowerCase();
  if (NOT_SHOES_KEYWORDS.some(kw => lower.includes(kw))) return false;
  const hasShoeKeyword = SHOE_KEYWORDS.some(kw => lower.includes(kw));
  if (title.length < 15 && !hasShoeKeyword) return false;
  return true;
}

// ─── GESTIÓN DE COOKIES ───────────────────────────────────────────────────────

async function fetchFreshCookie(country) {
  const { domain, lang } = COUNTRIES[country];
  try {
    const res = await axios.get(`https://www.${domain}`, {
      headers: { 'User-Agent': getAgent(), 'Accept-Language': lang },
      timeout: 15000,
      validateStatus: () => true,
    });
    const setCookies = res.headers['set-cookie'] || [];
    if (!setCookies.length) return null;
    const cookieStr = setCookies.map(c => c.split(';')[0]).join('; ');
    cookieCache[country] = { value: cookieStr, updatedAt: Date.now() };
    return cookieStr;
  } catch (e) { return null; }
}

async function getCookie(country) {
  const cached = cookieCache[country];
  if (cached && Date.now() - cached.updatedAt < 90 * 60 * 1000) return cached.value;
  return await fetchFreshCookie(country);
}

const AGENTS = [
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
];
const getAgent = () => AGENTS[Math.floor(Math.random() * AGENTS.length)];

async function buildHeaders(country) {
  const { domain, lang } = COUNTRIES[country];
  const cookie = await getCookie(country);
  return {
    'Cookie': cookie || '',
    'User-Agent': getAgent(),
    'Accept': 'application/json, text/plain, */*',
    'Accept-Language': lang,
    'Referer': `https://www.${domain}/`,
  };
}

// ─── ESCANEO ──────────────────────────────────────────────────────────────────

async function scanCountryBrand(country, brandKey) {
  const { domain, currency } = COUNTRIES[country];
  const brand    = BRANDS[brandKey];
  const baseUrl  = `https://www.${domain}/api/v2/catalog/items`;
  let saved = 0, found = 0;

  for (const searchTerm of brand.searchTerms) {
    try {
      await randomDelay(1200, 2500);
      const params = new URLSearchParams({
        per_page: '96',
        catalog_ids: CATALOG_IDS.shoes.join(','),
        order: 'newest_first',
        search_text: searchTerm,
        currency,
      });
      if (PRICE_FILTERS.min) params.append('price_from', PRICE_FILTERS.min);
      if (PRICE_FILTERS.max) params.append('price_to', PRICE_FILTERS.max);

      const headers = await buildHeaders(country);
      const res     = await axios.get(`${baseUrl}?${params}`, { headers, timeout: 12000 });
      const items   = res.data?.items || [];
      found += items.length;

      for (const apiItem of items) {
        if (!looksLikeShoes(apiItem.title)) continue;

        try {
          const exists = await Item.findOne({ vintedId: String(apiItem.id) });
          if (!exists) {
            await Item.create({
              vintedId:  String(apiItem.id),
              country,
              brand:     brandKey,
              brandRaw:  apiItem.brand_title,
              title:     apiItem.title,
              price:     parseFloat(apiItem.price?.amount || 0),
              size:      apiItem.size_title || 'N/A',
              favs:      apiItem.favourite_count || 0,
              url:       `https://www.${domain}${apiItem.path}`,
              imageUrl:  apiItem.photo?.url || null,
            });
            saved++;
          }
        } catch (e) {}
      }
    } catch (e) {
      if (e.response?.status === 401) delete cookieCache[country];
    }
  }
  return { found, saved };
}

async function runFullScan() {
  if (isScanning) return;
  isScanning = true;
  try {
    const brands = getActiveBrands();
    const countries = Object.keys(COUNTRIES).filter(c => COUNTRIES[c].active);
    for (const country of countries) {
      for (const brandKey of brands) {
        const r = await scanCountryBrand(country, brandKey);
        if (r.saved > 0) {
          await DailyStats.findOneAndUpdate({ date: new Date().toISOString().slice(0,10) }, {
            $inc: { totalScanned: r.found, [`byBrand.${brandKey}`]: r.saved, [`byCountry.${country}`]: r.saved }
          }, { upsert: true });
        }
        await sleep(5000);
      }
    }
  } finally { isScanning = false; }
}

// ─── VERIFICACIÓN DE VENTAS REALES ────────────────────────────────────────────

async function checkItemStatus(item) {
  const { domain } = COUNTRIES[item.country] || COUNTRIES['ES'];
  try {
    const headers = await buildHeaders(item.country);
    const res = await axios.get(`https://www.${domain}/api/v2/items/${item.vintedId}`, { headers, timeout: 12000 });
    const v = res.data?.item;
    if (!v) return 'error';
    if (v.is_sold || v.is_closed) return 'sold'; // Verificación real de venta
    return 'active';
  } catch (e) {
    if (e.response?.status === 404) {
      await sleep(30000); // Reintento tras 30s por si es error temporal
      try {
        const h2 = await buildHeaders(item.country);
        await axios.get(`https://www.${domain}/api/v2/items/${item.vintedId}`, { headers: h2 });
        return 'active';
      } catch (e2) {
        return e2.response?.status === 404 ? 'sold' : 'error';
      }
    }
    return 'error';
  }
}

async function runWinnerCheck() {
  if (isChecking) return;
  isChecking = true;
  try {
    const cutoff = new Date(Date.now() - 60 * 60 * 1000);
    const items  = await Item.find({ isSold: false, scannedAt: { $lt: cutoff } }).limit(40);
    for (const item of items) {
      await randomDelay(4000, 7000);
      const status = await checkItemStatus(item);
      if (status === 'sold') {
        const hours = (Date.now() - item.scannedAt.getTime()) / 3600000;
        item.isSold = true;
        item.soldAt = new Date();
        item.hoursToSell = parseFloat(hours.toFixed(2));
        item.score = calcScore(item.favs, hours, item.price);
        if (hours < 24 && !item.notified) {
          await notifyWinner(item);
          item.notified = true;
        }
      }
      item.checkedAt = new Date();
      await item.save();
    }
  } finally { isChecking = false; }
}

// ─── NOTIFICACIONES ───────────────────────────────────────────────────────────

async function notifyWinner(item) {
  const cf = COUNTRIES[item.country] || {};
  const text = [
    `⚡ <b>GANADOR · ${item.hoursToSell.toFixed(1)}h</b>`,
    `<b>${item.title}</b>`,
    `👟 ${item.brand} | ${cf.flag} ${item.country}`,
    `💰 ${item.price}€ · ❤️ ${item.favs} favs`,
    `🔗 <a href="${item.url}">Ver en Vinted</a>`,
  ].join('\n');
  try {
    await bot.sendPhoto(CHAT_ID, item.imageUrl, { caption: text, parse_mode: 'HTML' });
  } catch (e) {
    await bot.sendMessage(CHAT_ID, text, { parse_mode: 'HTML' });
  }
}

// ─── ARRANQUE ─────────────────────────────────────────────────────────────────
(async () => {
  await log('🚀 <b>Bot Activo</b> — Filtro Europa Activado');
  setInterval(runFullScan, 15 * 60 * 1000);
  setInterval(runWinnerCheck, 30 * 60 * 1000);
  runFullScan();
  runWinnerCheck();
})();
