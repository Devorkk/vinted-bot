/**
 * ╔══════════════════════════════════════════════════════════════╗
 * ║           VINTED SNEAKER SPY — BOT PROFESIONAL              ║
 * ║     Multi-país · Multi-marca · Inteligencia Estacional      ║
 * ╚══════════════════════════════════════════════════════════════╝
 */

require('dotenv').config();
const axios = require('axios');
const mongoose = require('mongoose');
const TelegramBot = require('node-telegram-bot-api');
const http = require('http');
const { BRANDS, COUNTRIES, getActiveBrands, PRICE_FILTERS } = require('./config');

// ─── SERVIDOR HTTP (para Render / Railway) ────────────────────────────────────
const port = process.env.PORT || 3000;
http.createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ status: 'online', uptime: process.uptime() }));
}).listen(port, () => console.log(`[HTTP] Servidor activo en puerto ${port}`));

// ─── TELEGRAM ─────────────────────────────────────────────────────────────────
const bot = new TelegramBot(process.env.TELEGRAM_TOKEN, { polling: true });
const CHAT_ID = process.env.TELEGRAM_CHAT_ID;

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
  score:       Number,     // Score de rentabilidad calculado
  checkedAt:   Date,       // Última vez que se verificó si sigue activo
  notified:    { type: Boolean, default: false },
  hotNotified: { type: Boolean, default: false }
});

// Índices para queries rápidas
ItemSchema.index({ brand: 1, isSold: 1 });
ItemSchema.index({ country: 1, isSold: 1 });
ItemSchema.index({ hoursToSell: 1 });
ItemSchema.index({ scannedAt: -1 });

const Item = mongoose.model('Item', ItemSchema);

// Schema para estadísticas agregadas diarias
const DailyStatsSchema = new mongoose.Schema({
  date:        { type: String, required: true, unique: true }, // "YYYY-MM-DD"
  totalScanned: { type: Number, default: 0 },
  totalSold:   { type: Number, default: 0 },
  byBrand:     { type: Map, of: Number, default: {} },
  byCountry:   { type: Map, of: Number, default: {} },
  avgHoursToSell: Number,
  fastSellers: { type: Number, default: 0 }  // vendidos en < 24h
});
const DailyStats = mongoose.model('DailyStats', DailyStatsSchema);

mongoose.connect(process.env.MONGO_URI)
  .then(() => log("✅ MongoDB Atlas conectado."))
  .catch(err => log("❌ Error DB: " + err.message));

// ─── UTILIDADES ───────────────────────────────────────────────────────────────

/** Log a consola + Telegram */
async function log(msg, important = false) {
  const time = new Date().toLocaleTimeString('es-ES');
  console.log(`[${time}] ${msg.replace(/<[^>]+>/g, '')}`);
  try {
    const prefix = important ? '🔔 ' : '';
    await bot.sendMessage(CHAT_ID, `<code>[${time}]</code> ${prefix}${msg}`, { parse_mode: 'HTML' });
  } catch (e) {
    console.error("Error enviando log:", e.message);
  }
}

/** Sleep helper */
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

/** Espera aleatoria para evitar detección de bot */
const randomDelay = (min = 800, max = 2500) => sleep(min + Math.random() * (max - min));

/**
 * Calcula el score de rentabilidad de un producto.
 * Fórmula: favoritos * 10 + (24 - hoursToSell) * 5 + bonus por precio
 */
function calcScore(favs, hoursToSell, price) {
  let score = 0;
  score += favs * 10;
  if (hoursToSell) score += Math.max(0, (24 - hoursToSell)) * 5;
  // Precio en rango rentable (20€ - 120€) puntúa más
  if (price >= 20 && price <= 120) score += 30;
  if (price >= 30 && price <= 80)  score += 20;
  return Math.round(score);
}

/**
 * Extrae el CSRF token de la cookie si no está definido por separado.
 * Busca _vinted_fr_session=VALOR o x-csrf-token=VALOR dentro de la cookie.
 */
function extractCsrf(cookieStr) {
  // Intenta sacar el valor de _vinted_fr_session (Vinted lo usa como CSRF en invitado)
  const match = cookieStr?.match(/_vinted_fr_session=([^;]+)/);
  if (match) return match[1];
  // Fallback: primer UUID que encuentre en la cookie
  const uuid = cookieStr?.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
  if (uuid) return uuid[0];
  return '';
}

/**
 * Construye headers realistas para la petición a Vinted.
 * Rota el User-Agent si hay múltiples definidos.
 * Si no hay CSRF definido, lo extrae automáticamente de la cookie.
 */
function buildHeaders(country) {
  const agents = (process.env.USER_AGENTS || process.env.USER_AGENT || '').split('|||');
  const agent = agents[Math.floor(Math.random() * agents.length)].trim();
  const countryConfig = COUNTRIES[country];

  const cookie = (countryConfig.cookie || process.env.VINTED_COOKIE || '').replace(/[\r\n\t]/g, '').trim();
  const csrf   = (countryConfig.csrf   || process.env.VINTED_CSRF   || extractCsrf(cookie)).replace(/[\r\n\t]/g, '').trim();

  return {
    'Cookie':          cookie,
    'x-csrf-token':    csrf,
    'User-Agent':      agent,
    'Accept':          'application/json, text/plain, */*',
    'Accept-Language': countryConfig.lang,
    'Referer':         `https://www.${countryConfig.domain}/`,
    'x-anon-id':       process.env.ANON_ID || extractCsrf(cookie) || '5aee4f70-ffda-4996-bb41-bd665b623dc3'
  };
}

// ─── ESCANEO ──────────────────────────────────────────────────────────────────

/**
 * Escanea un país + marca específicos.
 * Devuelve { found, saved, errors }
 */
/**
 * IDs de categorías de calzado en Vinted:
 * 1231: Zapatillas Hombre
 * 1242: Zapatillas Mujer
 * 257: Zapatillas Niños
 * 258: Zapatillas Niñas
 */
const SHOES_CATALOG_IDS = "1231,1242,257,258";

/**
 * Escanea un país + marca específicos con optimización para Render (Bajo consumo RAM)
 */
async function scanCountryBrand(country, brandKey) {
  const countryConfig = COUNTRIES[country];
  const brand = BRANDS[brandKey];
  const baseUrl = `https://www.${countryConfig.domain}/api/v2/catalog/items`;

  let totalFound = 0, totalSaved = 0, errors = 0;

  // Recorremos los IDs de catálogo de la marca (o los genéricos de calzado)
  for (const catalogId of brand.catalogIds) {
    try {
      // Pausa inicial para no entrar "a saco"
      await randomDelay(1000, 2000);

      const params = new URLSearchParams({
        per_page: '30',              // <--- REDUCIDO: Solo 30 para no saturar Render
        catalog_ids: SHOES_CATALOG_IDS, // <--- FILTRO: Solo calzado, nada de ropa
        order: 'newest_first',
        search_text: brand.searchTerms[0], // Ej: "Nike Jordan 1"
        currency: countryConfig.currency,
        brand_ids: brand.brandId || ""     // Si tienes el ID de marca oficial, es más preciso
      });

      // Filtros de precio si están configurados en tu config.js
      if (PRICE_FILTERS.min) params.append('price_from', PRICE_FILTERS.min);
      if (PRICE_FILTERS.max) params.append('price_to', PRICE_FILTERS.max);

      const res = await axios.get(`${baseUrl}?${params}`, {
        headers: buildHeaders(country),
        timeout: 10000
      });

      const items = res.data?.items || [];
      totalFound += items.length;

      // PROCESAMIENTO SECUENCIAL: Uno por uno para proteger la RAM
      for (const item of items) {
        const exists = await Item.findOne({ vintedId: String(item.id) });
        
        if (!exists) {
          await Item.create({
            vintedId:  String(item.id),
            country:   country,
            brand:     brandKey,
            title:     item.title,
            price:     parseFloat(item.price?.amount || 0),
            size:      item.size_title || 'N/A',
            favs:      item.favourite_count || 0,
            url:       `https://www.${countryConfig.domain}${item.path}`,
            condition: item.status || 'unknown',
            imageUrl:  item.photo?.url || null,
            scannedAt: new Date(),
            checkedAt: new Date() // Inicializamos para el cron de ventas
          });
          totalSaved++;
          
          // Micro-pausa de 100ms entre inserciones en DB para no bloquear el event loop
          await sleep(100); 
        }
      }
    } catch (e) {
      errors++;
      const status = e.response?.status;
      if (status === 401) {
        await log(`🚨 <b>COOKIE CADUCADA</b> en [${country}]`, true);
      } else if (status === 429) {
        await log(`⚠️ Rate limit en [${country}/${brandKey}]. Esperando 60s...`);
        await sleep(60000);
      } else {
        console.error(`Error en escaneo [${country}/${brandKey}]:`, e.message);
      }
    }
  }

  return { found: totalFound, saved: totalSaved, errors };
}

/**
 * Escaneo completo: todos los países activos × marcas activas (estacional).
 */
async function runFullScan() {
  const activeBrands = getActiveBrands();
  const activeCountries = Object.keys(COUNTRIES).filter(c => COUNTRIES[c].active);

  await log(`🔎 <b>Iniciando escaneo completo</b>\n📦 Marcas: ${activeBrands.join(', ')}\n🌍 Países: ${activeCountries.join(', ')}`);

  let totalFound = 0, totalSaved = 0;
  const todayKey = new Date().toISOString().slice(0, 10);

  for (const country of activeCountries) {
    for (const brandKey of activeBrands) {
      const result = await scanCountryBrand(country, brandKey);
      totalFound += result.found;
      totalSaved += result.saved;

      // Actualizar stats diarias
      await DailyStats.findOneAndUpdate(
        { date: todayKey },
        {
          $inc: {
            totalScanned: result.found,
            [`byCountry.${country}`]: result.saved,
            [`byBrand.${brandKey}`]: result.saved,
          }
        },
        { upsert: true }
      );

      await randomDelay(1000, 3000); // Pausa entre país/marca
    }
  }

  await log(`📊 Escaneo completo. Vistos: <b>${totalFound}</b> | Nuevos: <b>${totalSaved}</b>`);
}

// ─── DETECCIÓN DE VENTAS ──────────────────────────────────────────────────────

/**
 * Verifica si un item sigue activo en Vinted.
 * Devuelve: 'active' | 'sold' | 'error'
 */
async function checkItemStatus(item) {
  const countryConfig = COUNTRIES[item.country] || COUNTRIES['ES'];
  // Usamos el endpoint de "detalles" que es más preciso
  const apiUrl = `https://www.${countryConfig.domain}/api/v2/items/${item.vintedId}`;

  try {
    const res = await axios.get(apiUrl, {
      headers: buildHeaders(item.country),
      timeout: 10000
    });

    const vItem = res.data.item;

    // --- LÓGICA ANTIFALSOS ---
    // Solo es vendido si la API nos responde con datos claros de cierre.
    // Si is_visible es true, el item SIGUE ACTIVO.
    if (vItem.is_visible === true && !vItem.is_closed && !vItem.is_sold) {
      return 'active';
    }

    if (vItem.is_sold || vItem.is_closed || vItem.is_reserved || vItem.is_visible === false) {
      return 'sold';
    }

    return 'active';
  } catch (e) {
    // IMPORTANTE: Si hay un error 404, es venta confirmada.
    if (e.response?.status === 404) return 'sold';

    // Si hay un error 403 (bloqueo) o 429 (límite), NO es vendido.
    // Es un error de conexión. Devolvemos 'error' para que no lo marque como vendido.
    console.log(`[!] Error de conexión en ${item.vintedId}: ${e.response?.status || e.message}`);
    return 'error'; 
  }
}

/**
 * Revisa todos los items activos y detecta los vendidos.
 */
async function runWinnerCheck() {
  await log("🕵️ Revisando productos vendidos...");

  // Solo los items con más de 1h de antigüedad para evitar falsos positivos
  const cutoff = new Date(Date.now() - 60 * 60 * 1000);
  const items = await Item.find({
    isSold: false,
    scannedAt: { $lt: cutoff }
  }).limit(500); // Lote de 500 para no saturar

  let vendidos = 0;
  const todayKey = new Date().toISOString().slice(0, 10);

  for (const item of items) {
    await randomDelay(800, 2000);
const status = await checkItemStatus(item);

if (status === 'error') {
    // Si hay error de conexión, actualizamos checkedAt para no insistir 
    // infinitamente, pero NO lo marcamos como vendido.
    item.checkedAt = new Date();
    await item.save();
    continue; // Saltamos al siguiente item
}

    if (status === 'sold') {
      const ms = Date.now() - item.scannedAt.getTime();
      const hours = ms / 3600000;
      item.isSold = true;
      item.soldAt = new Date();
      item.hoursToSell = parseFloat(hours.toFixed(2));
      item.score = calcScore(item.favs, hours, item.price);
      await item.save();
      vendidos++;

      // Actualizar stats
      await DailyStats.findOneAndUpdate(
        { date: todayKey },
        {
          $inc: {
            totalSold: 1,
            ...(hours < 24 ? { fastSellers: 1 } : {})
          }
        },
        { upsert: true }
      );

      // Solo notificar si se vendió en < 24h (ganador)
      if (hours < 24 && !item.notified) {
        await notifyWinner(item);
        item.notified = true;
        await item.save();
      }
    } else if (status === 'active') {
      await item.save(); // Actualiza checkedAt
    }
    // 'error' → ignorar, reintentar la próxima vez
  }

  await log(`🏁 Revisión completa. Vendidos esta ronda: <b>${vendidos}</b>`);
}


// ─── DETECTOR DE PRODUCTOS CALIENTES (LIKES RÁPIDOS) ─────────────────────────

const HOT_LIKES_THRESHOLD = parseInt(process.env.HOT_LIKES_MIN || '8');
const HOT_LIKES_HOURS     = parseInt(process.env.HOT_LIKES_HOURS || '3');

async function runHotCheck() {
  const activeCountries = Object.keys(COUNTRIES).filter(c => COUNTRIES[c].active);
  let hotFound = 0;

  for (const country of activeCountries) {
    const countryConfig = COUNTRIES[country];
    const activeBrands  = getActiveBrands();

    for (const brandKey of activeBrands) {
      try {
        await randomDelay(600, 1500);
        const brand  = BRANDS[brandKey];
        const params = new URLSearchParams({
          per_page: '96',
          catalog_ids: brand.catalogIds[0],
          order: 'newest_first',
          search_text: brand.searchTerms[0],
        });

        const res   = await axios.get(`https://www.${countryConfig.domain}/api/v2/catalog/items?${params}`, {
          headers: buildHeaders(country),
          timeout: 10000
        });
        const items = res.data?.items || [];

        for (const apiItem of items) {
          const stored = await Item.findOne({ vintedId: String(apiItem.id) });
          if (!stored || stored.isSold) continue;

          const newFavs  = apiItem.favourite_count || 0;
          const oldFavs  = stored.favs || 0;
          const gained   = newFavs - oldFavs;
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
        console.error(`Error hotCheck [${country}/${brandKey}]:`, e.message);
      }
    }
  }

  if (hotFound > 0) {
    await log(`🔥 Productos calientes detectados esta ronda: <b>${hotFound}</b>`);
  }
}

async function notifyHot(item, gained, ageHours) {
  const countryConfig = COUNTRIES[item.country] || {};
  const brand         = BRANDS[item.brand] || {};

  const msg = [
    '🔥 <b>PRODUCTO CALIENTE — LIKES DISPARADOS</b>',
    '',
    `🏷️ <b>${item.title}</b>`,
    `👟 Marca: <b>${brand.displayName || item.brand}</b>`,
    `🌍 País: <b>${countryConfig.flag || ''} ${item.country}</b>`,
    `💰 Precio: <b>${item.price}€</b>`,
    `📏 Talla: <b>${item.size}</b>`,
    `❤️ Likes totales: <b>${item.favs}</b>`,
    `📈 Ganados en ${ageHours.toFixed(1)}h: <b>+${gained} likes</b>`,
    `🔗 <a href="${item.url}">Ver en Vinted</a>`,
    '',
    '💡 <i>Alta demanda — busca este modelo en tu proveedor</i>'
  ].join('\n');

  try {
    if (item.imageUrl) {
      await bot.sendPhoto(CHAT_ID, item.imageUrl, { caption: msg, parse_mode: 'HTML' });
    } else {
      await bot.sendMessage(CHAT_ID, msg, { parse_mode: 'HTML' });
    }
  } catch (e) {
    await bot.sendMessage(CHAT_ID, msg, { parse_mode: 'HTML' }).catch(console.error);
  }
}

// ─── NOTIFICACIONES ───────────────────────────────────────────────────────────

/** Emoji de urgencia según velocidad de venta */
function urgencyLabel(hours) {
  if (hours < 2)  return '⚡ ULTRA RÁPIDO';
  if (hours < 6)  return '🔥 MUY RÁPIDO';
  if (hours < 12) return '🚀 RÁPIDO';
  return '✅ MENOS DE 24H';
}

/** Manda notificación de ganador a Telegram */
async function notifyWinner(item) {
  const countryConfig = COUNTRIES[item.country] || {};
  const brand = BRANDS[item.brand] || {};
  const urgency = urgencyLabel(item.hoursToSell);

  const msg = `
${urgency} <b>PRODUCTO GANADOR</b>

🏷️ <b>${item.title}</b>
👟 Marca: <b>${brand.displayName || item.brand}</b>
🌍 País: <b>${countryConfig.flag || ''} ${item.country}</b>
💰 Precio: <b>${item.price}€</b>
📏 Talla: <b>${item.size}</b>
❤️ Favoritos: <b>${item.favs}</b>
⏱️ Vendido en: <b>${item.hoursToSell.toFixed(1)}h</b>
⭐ Score rentabilidad: <b>${item.score}/100</b>
🔗 <a href="${item.url}">Ver en Vinted</a>

💡 <i>Busca este modelo en tu proveedor</i>
`.trim();

  try {
    if (item.imageUrl) {
      await bot.sendPhoto(CHAT_ID, item.imageUrl, { caption: msg, parse_mode: 'HTML' });
    } else {
      await bot.sendMessage(CHAT_ID, msg, { parse_mode: 'HTML' });
    }
  } catch (e) {
    // Fallback sin imagen
    await bot.sendMessage(CHAT_ID, msg, { parse_mode: 'HTML' }).catch(console.error);
  }
}

// ─── COMANDOS DE TELEGRAM ─────────────────────────────────────────────────────

bot.onText(/\/hot/, async (msg) => {
  const recent = await Item.find({ hotNotified: true, isSold: false })
    .sort({ favs: -1 })
    .limit(10);
  if (!recent.length) {
    await bot.sendMessage(msg.chat.id, '🔥 Sin productos calientes detectados aún.');
    return;
  }
  let text = '🔥 <b>Productos calientes activos</b>\n\n';
  recent.forEach((item, i) => {
    text += `${i + 1}. <b>${item.title}</b>\n`;
    text += `   ❤️ ${item.favs} likes | 💰 ${item.price}€ | 🌍 ${item.country}\n`;
    text += `   <a href="${item.url}">Ver</a>\n\n`;
  });
  await bot.sendMessage(msg.chat.id, text, { parse_mode: 'HTML' });
});

bot.onText(/\/start/, async (msg) => {
  await bot.sendMessage(msg.chat.id, `
👟 <b>Vinted Sneaker Spy</b> — Online

Comandos disponibles:
/stats — Estadísticas del día
/top — Top 10 productos ganadores
/marca [nombre] — Stats por marca (ej: /marca nike)
/pais [código] — Stats por país (ej: /pais FR)
/scan — Forzar escaneo ahora
/check — Forzar revisión de vendidos
/temporada — Ver marcas activas esta temporada\n/hot — Ver productos calientes por likes
  `.trim(), { parse_mode: 'HTML' });
});

bot.onText(/\/stats/, async (msg) => {
  const todayKey = new Date().toISOString().slice(0, 10);
  const stats = await DailyStats.findOne({ date: todayKey });
  if (!stats) {
    await bot.sendMessage(msg.chat.id, '📊 Sin datos por hoy todavía. Espera al primer escaneo.');
    return;
  }
  const text = `
📊 <b>Stats del ${todayKey}</b>

🔍 Productos escaneados: <b>${stats.totalScanned}</b>
💸 Vendidos detectados: <b>${stats.totalSold}</b>
⚡ Vendidos en &lt;24h: <b>${stats.fastSellers}</b>

🏷️ <b>Por marca:</b>
${[...stats.byBrand.entries()].map(([k, v]) => `  • ${k}: ${v}`).join('\n') || '  Sin datos'}

🌍 <b>Por país:</b>
${[...stats.byCountry.entries()].map(([k, v]) => `  • ${k}: ${v}`).join('\n') || '  Sin datos'}
  `.trim();
  await bot.sendMessage(msg.chat.id, text, { parse_mode: 'HTML' });
});

bot.onText(/\/top/, async (msg) => {
  const winners = await Item.find({ isSold: true, hoursToSell: { $lt: 24 } })
    .sort({ score: -1 })
    .limit(10);

  if (!winners.length) {
    await bot.sendMessage(msg.chat.id, '🏆 Sin ganadores detectados aún.');
    return;
  }

  let text = '🏆 <b>Top 10 Productos Ganadores</b>\n\n';
  winners.forEach((item, i) => {
    text += `${i + 1}. <b>${item.title}</b>\n`;
    text += `   💰 ${item.price}€ | ⏱ ${item.hoursToSell}h | ⭐ Score: ${item.score}\n`;
    text += `   🌍 ${item.country} | 👟 ${item.brand}\n\n`;
  });

  await bot.sendMessage(msg.chat.id, text, { parse_mode: 'HTML' });
});

bot.onText(/\/marca (.+)/, async (msg, match) => {
  const brandKey = match[1].toUpperCase();
  const count = await Item.countDocuments({ brand: brandKey, isSold: true });
  const avg = await Item.aggregate([
    { $match: { brand: brandKey, isSold: true, hoursToSell: { $exists: true } } },
    { $group: { _id: null, avgHours: { $avg: '$hoursToSell' }, avgPrice: { $avg: '$price' } } }
  ]);

  const a = avg[0] || {};
  await bot.sendMessage(msg.chat.id, `
👟 <b>Stats de ${brandKey}</b>

💸 Total vendidos: <b>${count}</b>
⏱ Tiempo medio venta: <b>${a.avgHours?.toFixed(1) || 'N/A'}h</b>
💰 Precio medio: <b>${a.avgPrice?.toFixed(2) || 'N/A'}€</b>
  `.trim(), { parse_mode: 'HTML' });
});

bot.onText(/\/pais (.+)/, async (msg, match) => {
  const country = match[1].toUpperCase();
  const count = await Item.countDocuments({ country, isSold: true });
  const topBrand = await Item.aggregate([
    { $match: { country, isSold: true } },
    { $group: { _id: '$brand', total: { $sum: 1 } } },
    { $sort: { total: -1 } },
    { $limit: 3 }
  ]);

  await bot.sendMessage(msg.chat.id, `
🌍 <b>Stats de ${country}</b>

💸 Total vendidos: <b>${count}</b>
🏆 Marcas más vendidas:
${topBrand.map((b, i) => `  ${i + 1}. ${b._id}: ${b.total}`).join('\n') || '  Sin datos'}
  `.trim(), { parse_mode: 'HTML' });
});

bot.onText(/\/scan/, async (msg) => {
  await bot.sendMessage(msg.chat.id, '🔎 Iniciando escaneo manual...');
  await runFullScan();
});

bot.onText(/\/check/, async (msg) => {
  await bot.sendMessage(msg.chat.id, '🕵️ Iniciando revisión manual de ventas...');
  await runWinnerCheck();
});

bot.onText(/\/temporada/, async (msg) => {
  const active = getActiveBrands();
  const month = new Date().getMonth() + 1;
  const season = month >= 6 && month <= 8 ? '☀️ Verano' :
                 month >= 12 || month <= 2 ? '❄️ Invierno' :
                 month >= 3 && month <= 5  ? '🌸 Primavera' : '🍂 Otoño';

  await bot.sendMessage(msg.chat.id, `
🗓️ <b>Temporada activa: ${season}</b>

Marcas monitorizadas ahora mismo:
${active.map(b => `  ✅ ${BRANDS[b]?.displayName || b}`).join('\n')}
  `.trim(), { parse_mode: 'HTML' });
});

// ─── ARRANQUE ─────────────────────────────────────────────────────────────────

(async () => {
  await log("🚀 <b>Vinted Sneaker Spy Online</b>\nMulti-país · Multi-marca · Modo Profesional");
  await sleep(3000); // Espera a que MongoDB conecte

  await runFullScan();
  await runWinnerCheck();
})();

// Escaneo cada 8 minutos (balanceando velocidad vs detección de bot)
setInterval(runFullScan, 8 * 60 * 1000);

// Check de productos calientes cada 20 minutos
setInterval(runHotCheck, 20 * 60 * 1000);

// Revisión de vendidos cada 45 minutos
setInterval(runWinnerCheck, 45 * 60 * 1000);

// Resumen diario a las 9:00 AM
setInterval(async () => {
  const now = new Date();
  if (now.getHours() === 9 && now.getMinutes() < 8) {
    const ayer = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
    const stats = await DailyStats.findOne({ date: ayer });
    if (stats) {
      await log(`
📅 <b>Resumen de ayer (${ayer})</b>
🔍 Escaneados: ${stats.totalScanned}
💸 Vendidos: ${stats.totalSold}
⚡ Ganadores (&lt;24h): ${stats.fastSellers}
      `.trim(), true);
    }
  }
}, 8 * 60 * 1000);

// Auto-ping cada 5 minutos para evitar que Render se duerma
const RENDER_EXTERNAL_URL = `https://vinted-bot-l3da.onrender.com`; // Cambia esto por tu URL real

setInterval(() => {
  http.get(RENDER_EXTERNAL_URL, (res) => {
    console.log(`[Self-Ping] Status: ${res.statusCode}`);
  }).on('error', (err) => {
    console.error(`[Self-Ping] Error: ${err.message}`);
  });
}, 5 * 60 * 1000); // Cada 5 minutos
