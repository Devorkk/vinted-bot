/**
 * ╔══════════════════════════════════════════════════════════════╗
 * ║        VINTED SNEAKER SPY v3 — AUTO-COOKIE EDITION          ║
 * ║   Multi-país · Multi-marca · Renovación automática cookie   ║
 * ╚══════════════════════════════════════════════════════════════╝
 */

require('dotenv').config();
const axios    = require('axios');
const https    = require('https');
const mongoose = require('mongoose');
const TelegramBot = require('node-telegram-bot-api');
const http     = require('http');
const { BRANDS, COUNTRIES, getActiveBrands, PRICE_FILTERS } = require('./config');

// ─── SERVIDOR HTTP ────────────────────────────────────────────────────────────
const port = process.env.PORT || 3000;
http.createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ status: 'online', uptime: process.uptime() }));
}).listen(port, () => console.log(`[HTTP] Puerto ${port} activo`));

// ─── TELEGRAM ─────────────────────────────────────────────────────────────────
const bot = new TelegramBot(process.env.TELEGRAM_TOKEN, { polling: true });
const CHAT_ID = process.env.TELEGRAM_CHAT_ID;
let isScanning = false;

// ─── MONGODB ──────────────────────────────────────────────────────────────────
const ItemSchema = new mongoose.Schema({
  vintedId:    { type: String, required: true, unique: true },
  country:     String,
  brand:       String,
  title:       String,
  price:       Number,
  size:        String,
  favs:        { type: Number, default: 0 },
  url:         String,
  condition:   String,
  imageUrl:    String,
  scannedAt:   { type: Date, default: Date.now },
  soldAt:      Date,
  isSold:      { type: Boolean, default: false },
  hoursToSell: Number,
  score:       Number,
  checkedAt:   Date,
  notified:    { type: Boolean, default: false },
  hotNotified: { type: Boolean, default: false }
});

ItemSchema.index({ brand: 1, isSold: 1 });
ItemSchema.index({ country: 1, isSold: 1 });
ItemSchema.index({ hoursToSell: 1 });
ItemSchema.index({ scannedAt: -1 });

const Item = mongoose.model('Item', ItemSchema);

const DailyStatsSchema = new mongoose.Schema({
  date:         { type: String, required: true, unique: true },
  totalScanned: { type: Number, default: 0 },
  totalSold:    { type: Number, default: 0 },
  byBrand:      { type: Map, of: Number, default: {} },
  byCountry:    { type: Map, of: Number, default: {} },
  fastSellers:  { type: Number, default: 0 }
});
const DailyStats = mongoose.model('DailyStats', DailyStatsSchema);

mongoose.connect(process.env.MONGO_URI)
  .then(() => log('✅ MongoDB Atlas conectado.'))
  .catch(err => console.error('❌ Error DB:', err.message));

// ─── GESTIÓN DE COOKIES (AUTO-RENOVACIÓN) ────────────────────────────────────

/**
 * Cache de cookies en memoria por país.
 * Se renueva automáticamente cuando Vinted devuelve 401.
 */
const cookieCache = {};

/**
 * Obtiene una cookie fresca de Vinted visitando la página como invitado.
 * No requiere cuenta — Vinted genera una sesión anónima automáticamente.
 */
async function fetchFreshCookie(country) {
  const countryConfig = COUNTRIES[country];
  const domain = countryConfig.domain;

  try {
    console.log(`[Cookie] Renovando cookie para ${country}...`);

    const res = await axios.get(`https://www.${domain}`, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': countryConfig.lang,
        'Accept-Encoding': 'gzip, deflate, br',
      },
      maxRedirects: 5,
      timeout: 15000,
      // Capturamos los Set-Cookie de la respuesta
      validateStatus: () => true,
    });

    // Extraemos todas las cookies del header Set-Cookie
    const setCookies = res.headers['set-cookie'] || [];
    if (!setCookies.length) {
      console.log(`[Cookie] Sin Set-Cookie en respuesta para ${country}`);
      return null;
    }

    // Construimos la cookie string combinando todos los valores
    const cookieStr = setCookies
      .map(c => c.split(';')[0]) // Solo "nombre=valor", sin atributos
      .join('; ');

    cookieCache[country] = {
      value: cookieStr,
      updatedAt: Date.now()
    };

    console.log(`[Cookie] Cookie renovada para ${country} ✓`);
    return cookieStr;

  } catch (e) {
    console.error(`[Cookie] Error renovando ${country}:`, e.message);
    return null;
  }
}

/**
 * Devuelve la cookie para un país.
 * Prioridad: 1) Env var manual, 2) Cache en memoria, 3) Fetch automático
 */
async function getCookie(country) {
  const countryConfig = COUNTRIES[country];

  // 1. Si hay cookie manual en env vars, úsala (el usuario la renovó manualmente)
  const manualCookie = (countryConfig.cookie || '').replace(/[\r\n\t]/g, '').trim();
  if (manualCookie && manualCookie.length > 20) return manualCookie;

  // 2. Si hay en cache y tiene menos de 2 horas, reutiliza
  const cached = cookieCache[country];
  if (cached && (Date.now() - cached.updatedAt) < 2 * 60 * 60 * 1000) {
    return cached.value;
  }

  // 3. Fetch automático
  return await fetchFreshCookie(country);
}

/**
 * Extrae el CSRF token de la cookie.
 */
function extractCsrf(cookieStr) {
  const match = cookieStr?.match(/_vinted_fr_session=([^;]+)/);
  if (match) return match[1].substring(0, 64); // Máx 64 chars
  const uuid = cookieStr?.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
  if (uuid) return uuid[0];
  return '';
}

/**
 * Construye los headers para Vinted con cookie fresca.
 */
async function buildHeaders(country) {
  const agents = [
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
  ];
  const agent = agents[Math.floor(Math.random() * agents.length)];
  const countryConfig = COUNTRIES[country];
  const cookie = await getCookie(country);
  const csrf = (countryConfig.csrf || process.env.VINTED_CSRF || extractCsrf(cookie) || '').replace(/[\r\n\t]/g, '').trim();

  return {
    'Cookie':          cookie || '',
    'x-csrf-token':    csrf,
    'User-Agent':      agent,
    'Accept':          'application/json, text/plain, */*',
    'Accept-Language': countryConfig.lang,
    'Referer':         `https://www.${countryConfig.domain}/`,
    'x-anon-id':       process.env.ANON_ID || '5aee4f70-ffda-4996-bb41-bd665b623dc3'
  };
}

// ─── UTILIDADES ───────────────────────────────────────────────────────────────

async function log(msg, important = false) {
  const time = new Date().toLocaleTimeString('es-ES');
  console.log(`[${time}] ${msg.replace(/<[^>]+>/g, '')}`);
  try {
    const prefix = important ? '🔔 ' : '';
    await bot.sendMessage(CHAT_ID, `<code>[${time}]</code> ${prefix}${msg}`, { parse_mode: 'HTML' });
  } catch (e) {
    console.error('Error log Telegram:', e.message);
  }
}

const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const randomDelay = (min = 800, max = 2500) => sleep(min + Math.random() * (max - min));

function calcScore(favs, hoursToSell, price) {
  let score = 0;
  score += favs * 10;
  if (hoursToSell) score += Math.max(0, (24 - hoursToSell)) * 5;
  if (price >= 20 && price <= 120) score += 30;
  if (price >= 30 && price <= 80)  score += 20;
  return Math.round(score);
}

// ─── ESCANEO ──────────────────────────────────────────────────────────────────

async function scanCountryBrand(country, brandKey) {
  const countryConfig = COUNTRIES[country];
  const brand  = BRANDS[brandKey];
  const baseUrl = `https://www.${countryConfig.domain}/api/v2/catalog/items`;

  let totalFound = 0, totalSaved = 0;

  for (const catalogId of brand.catalogIds) {
    try {
      await randomDelay(1000, 2500);

      const params = new URLSearchParams({
        per_page:    '50',
        catalog_ids: catalogId,
        order:       'newest_first',
        search_text: brand.searchTerms[0],
        currency:    countryConfig.currency,
      });

      if (PRICE_FILTERS.min) params.append('price_from', PRICE_FILTERS.min);
      if (PRICE_FILTERS.max) params.append('price_to',   PRICE_FILTERS.max);

      const headers = await buildHeaders(country);
      const res = await axios.get(`${baseUrl}?${params}`, { headers, timeout: 12000 });
      const items = res.data?.items || [];
      totalFound += items.length;

      for (const item of items) {
        const exists = await Item.findOne({ vintedId: String(item.id) });
        if (!exists) {
          await Item.create({
            vintedId:  String(item.id),
            country,
            brand:     brandKey,
            title:     item.title,
            price:     parseFloat(item.price?.amount || 0),
            size:      item.size_title || 'N/A',
            favs:      item.favourite_count || 0,
            url:       `https://www.${countryConfig.domain}${item.path}`,
            condition: item.status || 'unknown',
            imageUrl:  item.photo?.url || null,
            scannedAt: new Date(),
            checkedAt: new Date(),
          });
          totalSaved++;
          await sleep(80);
        }
      }

    } catch (e) {
      const status = e.response?.status;
      if (status === 401) {
        // Cookie inválida → limpiar cache y renovar automáticamente
        console.log(`[${country}] 401 → renovando cookie automáticamente...`);
        delete cookieCache[country];
        await fetchFreshCookie(country);
        await log(`🔄 Cookie renovada automáticamente en [${country}]`);
      } else if (status === 429) {
        console.log(`[${country}/${brandKey}] Rate limit. Esperando 90s...`);
        await sleep(90000);
      } else {
        console.error(`Error [${country}/${brandKey}]:`, e.message);
      }
    }
  }

  return { found: totalFound, saved: totalSaved };
}

async function runFullScan() {
  if (isScanning) {
    console.log('⚠️ Escaneo ya en curso, saltando...');
    return;
  }
  isScanning = true;

  try {
    const activeBrands   = getActiveBrands();
    const activeCountries = Object.keys(COUNTRIES).filter(c => COUNTRIES[c].active);

    await log(`🔎 <b>Escaneo iniciado</b> — ${activeBrands.length} marcas · ${activeCountries.length} países`);

    let totalFound = 0, totalSaved = 0;
    const todayKey = new Date().toISOString().slice(0, 10);

    for (const country of activeCountries) {
      for (const brandKey of activeBrands) {
        const result = await scanCountryBrand(country, brandKey);
        totalFound += result.found;
        totalSaved += result.saved;

        await DailyStats.findOneAndUpdate(
          { date: todayKey },
          { $inc: {
            totalScanned: result.found,
            [`byCountry.${country}`]: result.saved,
            [`byBrand.${brandKey}`]:  result.saved,
          }},
          { upsert: true }
        );

        await sleep(8000); // Pausa entre marca/país
      }
    }

    await log(`📊 Escaneo completo. Vistos: <b>${totalFound}</b> | Nuevos: <b>${totalSaved}</b>`);

  } catch (e) {
    console.error('Error runFullScan:', e.message);
  } finally {
    isScanning = false;
  }
}

// ─── DETECCIÓN DE VENTAS ──────────────────────────────────────────────────────

async function checkItemStatus(item) {
  const countryConfig = COUNTRIES[item.country] || COUNTRIES['ES'];

  const doRequest = async () => {
    const headers = await buildHeaders(item.country);
    const res = await axios.get(
      `https://www.${countryConfig.domain}/api/v2/items/${item.vintedId}`,
      { headers, timeout: 12000 }
    );
    return res.data?.item;
  };

  try {
    const v = await doRequest();
    if (!v) return 'error';

    // Activo claro
    if (v.is_visible === true && !v.is_sold && !v.is_closed) return 'active';

    // Vendido claro — doble confirmación: esperamos 8s y volvemos a pedir
    if (v.is_sold || v.is_closed || v.is_reserved || v.is_visible === false) {
      await sleep(8000);
      try {
        const v2 = await doRequest();
        if (!v2) return 'sold'; // 2a vez sin datos = vendido
        if (v2.is_sold || v2.is_closed || v2.is_visible === false) return 'sold';
        return 'active'; // Falso positivo — sigue vivo
      } catch (e2) {
        if (e2.response?.status === 404) return 'sold';
        return 'error';
      }
    }

    return 'active';
  } catch (e) {
    // 404 confirmado = vendido. Cualquier otro error (timeout, 403, 429) = no sabemos
    if (e.response?.status === 404) {
      // Doble confirmación también para 404
      await sleep(5000);
      try {
        await doRequest();
        return 'active'; // Si ahora responde, era un error temporal
      } catch (e2) {
        if (e2.response?.status === 404) return 'sold';
        return 'error';
      }
    }
    return 'error'; // timeout, 403, 429 etc → no marcar como vendido
  }
}

async function runWinnerCheck() {
  await log('🕵️ Revisando productos vendidos...');

  const cutoff = new Date(Date.now() - 60 * 60 * 1000);
  const items  = await Item.find({ isSold: false, scannedAt: { $lt: cutoff } })
    .sort({ checkedAt: 1 })
    .limit(60);

  let vendidos = 0;
  const todayKey = new Date().toISOString().slice(0, 10);

  for (const item of items) {
    await randomDelay(4000, 7000);
    const status = await checkItemStatus(item);
    item.checkedAt = new Date();

    if (status === 'sold') {
      const hours = (Date.now() - item.scannedAt.getTime()) / 3600000;
      item.isSold      = true;
      item.soldAt      = new Date();
      item.hoursToSell = parseFloat(hours.toFixed(2));
      item.score       = calcScore(item.favs, hours, item.price);
      vendidos++;

      await DailyStats.findOneAndUpdate(
        { date: todayKey },
        { $inc: { totalSold: 1, ...(hours < 24 ? { fastSellers: 1 } : {}) }},
        { upsert: true }
      );

      if (hours < 24 && !item.notified) {
        await notifyWinner(item);
        item.notified = true;
      }
    }

    await item.save();
  }

  await log(`🏁 Revisión completa. Vendidos: <b>${vendidos}</b>`);
}

// ─── DETECTOR DE LIKES RÁPIDOS ────────────────────────────────────────────────

const HOT_LIKES_THRESHOLD = parseInt(process.env.HOT_LIKES_MIN   || '8');
const HOT_LIKES_HOURS     = parseInt(process.env.HOT_LIKES_HOURS || '3');

async function runHotCheck() {
  const activeCountries = Object.keys(COUNTRIES).filter(c => COUNTRIES[c].active);
  let hotFound = 0;

  for (const country of activeCountries) {
    const countryConfig = COUNTRIES[country];

    for (const brandKey of getActiveBrands()) {
      try {
        await randomDelay(600, 1500);
        const brand  = BRANDS[brandKey];
        const params = new URLSearchParams({
          per_page:    '50',
          catalog_ids: brand.catalogIds[0],
          order:       'newest_first',
          search_text: brand.searchTerms[0],
        });

        const headers = await buildHeaders(country);
        const res   = await axios.get(
          `https://www.${countryConfig.domain}/api/v2/catalog/items?${params}`,
          { headers, timeout: 10000 }
        );
        const items = res.data?.items || [];

        for (const apiItem of items) {
          const stored = await Item.findOne({ vintedId: String(apiItem.id) });
          if (!stored || stored.isSold) continue;

          const newFavs  = apiItem.favourite_count || 0;
          const gained   = newFavs - (stored.favs || 0);
          const ageHours = (Date.now() - stored.scannedAt.getTime()) / 3600000;

          stored.favs = newFavs;

          if (gained >= HOT_LIKES_THRESHOLD && ageHours <= HOT_LIKES_HOURS && !stored.hotNotified) {
            await notifyHot(stored, gained, ageHours);
            stored.hotNotified = true;
            hotFound++;
          }

          await stored.save();
        }
      } catch (e) {
        if (e.response?.status === 401) {
          delete cookieCache[country];
          await fetchFreshCookie(country);
        }
        console.error(`Error hotCheck [${country}/${brandKey}]:`, e.message);
      }
    }
  }

  if (hotFound > 0) await log(`🔥 Productos calientes esta ronda: <b>${hotFound}</b>`);
}

// ─── NOTIFICACIONES ───────────────────────────────────────────────────────────

function urgencyLabel(hours) {
  if (hours < 2)  return '⚡ ULTRA RÁPIDO';
  if (hours < 6)  return '🔥 MUY RÁPIDO';
  if (hours < 12) return '🚀 RÁPIDO';
  return '✅ MENOS DE 24H';
}

async function sendMsg(msg) {
  try {
    await bot.sendMessage(CHAT_ID, msg, { parse_mode: 'HTML', disable_web_page_preview: false });
  } catch (e) {
    console.error('Error sendMsg:', e.message);
  }
}

async function notifyWinner(item) {
  const cf  = COUNTRIES[item.country] || {};
  const br  = BRANDS[item.brand] || {};
  const msg = [
    `${urgencyLabel(item.hoursToSell)} <b>PRODUCTO GANADOR</b>`,
    '',
    `🏷️ <b>${item.title}</b>`,
    `👟 Marca: <b>${br.displayName || item.brand}</b>`,
    `🌍 País: <b>${cf.flag || ''} ${item.country}</b>`,
    `💰 Precio: <b>${item.price}€</b>`,
    `📏 Talla: <b>${item.size}</b>`,
    `❤️ Favoritos: <b>${item.favs}</b>`,
    `⏱️ Vendido en: <b>${item.hoursToSell.toFixed(1)}h</b>`,
    `⭐ Score: <b>${item.score}</b>`,
    `🔗 <a href="${item.url}">Ver en Vinted</a>`,
    '',
    '💡 <i>Busca este modelo en tu proveedor</i>',
  ].join('\n');

  try {
    if (item.imageUrl) {
      await bot.sendPhoto(CHAT_ID, item.imageUrl, { caption: msg, parse_mode: 'HTML' });
    } else {
      await sendMsg(msg);
    }
  } catch (e) {
    await sendMsg(msg);
  }
}

async function notifyHot(item, gained, ageHours) {
  const cf  = COUNTRIES[item.country] || {};
  const br  = BRANDS[item.brand] || {};
  const msg = [
    '🔥 <b>PRODUCTO CALIENTE — LIKES DISPARADOS</b>',
    '',
    `🏷️ <b>${item.title}</b>`,
    `👟 Marca: <b>${br.displayName || item.brand}</b>`,
    `🌍 País: <b>${cf.flag || ''} ${item.country}</b>`,
    `💰 Precio: <b>${item.price}€</b>`,
    `📏 Talla: <b>${item.size}</b>`,
    `❤️ Likes totales: <b>${item.favs}</b>`,
    `📈 Ganados en ${ageHours.toFixed(1)}h: <b>+${gained} likes</b>`,
    `🔗 <a href="${item.url}">Ver en Vinted</a>`,
    '',
    '💡 <i>Alta demanda — busca este modelo en tu proveedor</i>',
  ].join('\n');

  try {
    if (item.imageUrl) {
      await bot.sendPhoto(CHAT_ID, item.imageUrl, { caption: msg, parse_mode: 'HTML' });
    } else {
      await sendMsg(msg);
    }
  } catch (e) {
    await sendMsg(msg);
  }
}

// ─── COMANDOS DE TELEGRAM ─────────────────────────────────────────────────────

bot.onText(/\/start/, async (msg) => {
  await bot.sendMessage(msg.chat.id, [
    '👟 <b>Vinted Sneaker Spy</b> — Online',
    '',
    'Comandos:',
    '/stats — Estadísticas del día',
    '/top — Top 10 ganadores',
    '/hot — Productos calientes por likes',
    '/marca [nombre] — Stats de marca (ej: /marca NIKE)',
    '/pais [código] — Stats de país (ej: /pais ES)',
    '/scan — Forzar escaneo ahora',
    '/check — Forzar revisión de ventas',
    '/temporada — Marcas activas esta temporada',
    '/cookie — Renovar cookies ahora',
  ].join('\n'), { parse_mode: 'HTML' });
});

bot.onText(/\/stats/, async (msg) => {
  const todayKey = new Date().toISOString().slice(0, 10);
  const stats = await DailyStats.findOne({ date: todayKey });
  if (!stats) return bot.sendMessage(msg.chat.id, '📊 Sin datos hoy todavía.');

  await bot.sendMessage(msg.chat.id, [
    `📊 <b>Stats del ${todayKey}</b>`,
    '',
    `🔍 Escaneados: <b>${stats.totalScanned}</b>`,
    `💸 Vendidos: <b>${stats.totalSold}</b>`,
    `⚡ Ganadores (&lt;24h): <b>${stats.fastSellers}</b>`,
    '',
    '🏷️ <b>Por marca:</b>',
    ...[...stats.byBrand.entries()].map(([k, v]) => `  • ${k}: ${v}`),
    '',
    '🌍 <b>Por país:</b>',
    ...[...stats.byCountry.entries()].map(([k, v]) => `  • ${k}: ${v}`),
  ].join('\n'), { parse_mode: 'HTML' });
});

bot.onText(/\/top/, async (msg) => {
  const winners = await Item.find({ isSold: true, hoursToSell: { $lt: 24 } })
    .sort({ score: -1 }).limit(10);

  if (!winners.length) return bot.sendMessage(msg.chat.id, '🏆 Sin ganadores aún.');

  let text = '🏆 <b>Top 10 Ganadores</b>\n\n';
  winners.forEach((item, i) => {
    text += `${i + 1}. <b>${item.title}</b>\n`;
    text += `   💰 ${item.price}€ | ⏱ ${item.hoursToSell}h | ⭐ ${item.score} | 🌍 ${item.country}\n\n`;
  });
  await bot.sendMessage(msg.chat.id, text, { parse_mode: 'HTML' });
});

bot.onText(/\/hot/, async (msg) => {
  const hot = await Item.find({ hotNotified: true, isSold: false })
    .sort({ favs: -1 }).limit(10);

  if (!hot.length) return bot.sendMessage(msg.chat.id, '🔥 Sin productos calientes aún.');

  let text = '🔥 <b>Productos calientes activos</b>\n\n';
  hot.forEach((item, i) => {
    text += `${i + 1}. <b>${item.title}</b>\n`;
    text += `   ❤️ ${item.favs} likes | 💰 ${item.price}€ | 🌍 ${item.country}\n`;
    text += `   <a href="${item.url}">Ver</a>\n\n`;
  });
  await bot.sendMessage(msg.chat.id, text, { parse_mode: 'HTML' });
});

bot.onText(/\/marca (.+)/, async (msg, match) => {
  const brandKey = match[1].toUpperCase();
  const count = await Item.countDocuments({ brand: brandKey, isSold: true });
  const avg   = await Item.aggregate([
    { $match: { brand: brandKey, isSold: true, hoursToSell: { $exists: true } } },
    { $group: { _id: null, avgHours: { $avg: '$hoursToSell' }, avgPrice: { $avg: '$price' } } }
  ]);
  const a = avg[0] || {};
  await bot.sendMessage(msg.chat.id, [
    `👟 <b>Stats de ${brandKey}</b>`,
    '',
    `💸 Total vendidos: <b>${count}</b>`,
    `⏱ Tiempo medio: <b>${a.avgHours?.toFixed(1) || 'N/A'}h</b>`,
    `💰 Precio medio: <b>${a.avgPrice?.toFixed(2) || 'N/A'}€</b>`,
  ].join('\n'), { parse_mode: 'HTML' });
});

bot.onText(/\/pais (.+)/, async (msg, match) => {
  const country = match[1].toUpperCase();
  const count   = await Item.countDocuments({ country, isSold: true });
  const topBrand = await Item.aggregate([
    { $match: { country, isSold: true } },
    { $group: { _id: '$brand', total: { $sum: 1 } } },
    { $sort: { total: -1 } },
    { $limit: 3 }
  ]);
  await bot.sendMessage(msg.chat.id, [
    `🌍 <b>Stats de ${country}</b>`,
    '',
    `💸 Total vendidos: <b>${count}</b>`,
    '🏆 Top marcas:',
    ...topBrand.map((b, i) => `  ${i + 1}. ${b._id}: ${b.total}`),
  ].join('\n'), { parse_mode: 'HTML' });
});

bot.onText(/\/scan/, async (msg) => {
  if (isScanning) return bot.sendMessage(msg.chat.id, '⏳ Escaneo ya en marcha.');
  await bot.sendMessage(msg.chat.id, '🔎 Iniciando escaneo...');
  await runFullScan();
});

bot.onText(/\/check/, async (msg) => {
  await bot.sendMessage(msg.chat.id, '🕵️ Revisando ventas...');
  await runWinnerCheck();
});

bot.onText(/\/temporada/, async (msg) => {
  const active = getActiveBrands();
  const month  = new Date().getMonth() + 1;
  const season = month >= 6 && month <= 8 ? '☀️ Verano' :
                 month >= 12 || month <= 2 ? '❄️ Invierno' :
                 month >= 3 && month <= 5  ? '🌸 Primavera' : '🍂 Otoño';
  await bot.sendMessage(msg.chat.id, [
    `🗓️ <b>Temporada: ${season}</b>`,
    '',
    ...active.map(b => `  ✅ ${BRANDS[b]?.displayName || b}`),
  ].join('\n'), { parse_mode: 'HTML' });
});

// Comando para renovar cookies manualmente desde Telegram
bot.onText(/\/cookie/, async (msg) => {
  await bot.sendMessage(msg.chat.id, '🔄 Renovando cookies de todos los países activos...');
  const activeCountries = Object.keys(COUNTRIES).filter(c => COUNTRIES[c].active);
  for (const country of activeCountries) {
    delete cookieCache[country];
    await fetchFreshCookie(country);
    await sleep(2000);
  }
  await bot.sendMessage(msg.chat.id, '✅ Cookies renovadas. El bot seguirá escaneando.');
});

// ─── SELF-PING (fix: usa https, no http) ─────────────────────────────────────
const RENDER_URL = process.env.RENDER_URL || 'https://vinted-bot-l3da.onrender.com';

setInterval(() => {
  https.get(RENDER_URL, (res) => {
    console.log(`[Ping] ${res.statusCode}`);
  }).on('error', (e) => {
    console.error('[Ping] Error:', e.message);
  });
}, 5 * 60 * 1000);

// ─── ARRANQUE ─────────────────────────────────────────────────────────────────
(async () => {
  try {
    await log('🚀 <b>Vinted Sneaker Spy v3 Online</b>\nAuto-cookie · Multi-marca · Multi-país');

    // Pre-calentar cookies de todos los países activos
    const activeCountries = Object.keys(COUNTRIES).filter(c => COUNTRIES[c].active);
    for (const country of activeCountries) {
      await fetchFreshCookie(country);
      await sleep(1500);
    }

    await runFullScan();
    await runWinnerCheck();

    setInterval(runFullScan,   15 * 60 * 1000); // Cada 15 min
    setInterval(runWinnerCheck, 30 * 60 * 1000); // Cada 30 min
    setInterval(runHotCheck,    20 * 60 * 1000); // Cada 20 min

    // Resumen diario a las 9 AM
    setInterval(async () => {
      const now = new Date();
      if (now.getHours() === 9 && now.getMinutes() < 15) {
        const ayer = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
        const stats = await DailyStats.findOne({ date: ayer });
        if (stats) {
          await log([
            `📅 <b>Resumen de ayer (${ayer})</b>`,
            `🔍 Escaneados: ${stats.totalScanned}`,
            `💸 Vendidos: ${stats.totalSold}`,
            `⚡ Ganadores: ${stats.fastSellers}`,
          ].join('\n'), true);
        }
      }
    }, 15 * 60 * 1000);

  } catch (e) {
    console.error('Error crítico arranque:', e.message);
  }
})();
