/**
 * ╔══════════════════════════════════════════════════════════════════╗
 * ║          VINTED SNEAKER SPY — ENTERPRISE EDITION v4             ║
 * ║  Multi-país · Anti-falsificaciones · Auto-cookie · Sin spam     ║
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
const cookieCache = {}; // { [country]: { value, updatedAt } }

// ─── SCHEMAS MONGODB ──────────────────────────────────────────────────────────
const ItemSchema = new mongoose.Schema({
  vintedId:    { type: String, required: true, unique: true },
  country:     { type: String, index: true },
  brand:       { type: String, index: true },
  brandRaw:    String,   // Marca tal como la pone el vendedor en Vinted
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
  isFake:      { type: Boolean, default: false }, // marcado como posible falso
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
    await bot.sendMessage(CHAT_ID,
      `<code>[${t}]</code> ${important ? '🔔 ' : ''}${msg}`,
      { parse_mode: 'HTML' }
    );
  } catch (e) { console.error('[log] Telegram error:', e.message); }
}

function calcScore(favs, hoursToSell, price) {
  let s = (favs || 0) * 10;
  if (hoursToSell) s += Math.max(0, (24 - hoursToSell)) * 5;
  if (price >= 20 && price <= 120) s += 30;
  if (price >= 30 && price <=  80) s += 20;
  return Math.round(s);
}

function todayKey() {
  return new Date().toISOString().slice(0, 10);
}

// ─── DETECCIÓN DE FALSOS / MARCAS CAMUFLADAS ──────────────────────────────────
/**
 * Vinted permite poner marca = "Sin marca" o "Otras marcas" y luego
 * escribir la marca real en el título. Detectamos esto para no perdernos
 * productos y para filtrar artículos que no son zapatillas.
 */
const BRAND_KEYWORDS = {
  ADIDAS:        ['adidas', 'samba', 'gazelle', 'campus', 'forum', 'spezial', 'stan smith', 'superstar', 'yeezy', 'sl72', 'handball spezial'],
  NIKE:          ['nike', 'dunk', 'air force', 'air max', 'jordan', 'aj1', 'cortez', 'blazer', 'air jordan', 'sb dunk', 'huarache'],
  ASICS:         ['asics', 'gel lyte', 'gel kayano', 'gel nimbus', 'novablast', 'gt-2000', 'gel-1130', 'gel-1090'],
  NEW_BALANCE:   ['new balance', 'nb 550', 'nb 990', 'nb 574', 'nb 530', 'nb 2002', 'nb 9060', '550 nb', '990 nb'],
  PUMA:          ['puma', 'suede', 'palermo', 'speedcat', 'clyde'],
  VANS:          ['vans', 'old skool', 'sk8-hi', 'sk8 hi', 'authentic vans', 'era vans', 'slip-on vans'],
  CONVERSE:      ['converse', 'chuck taylor', 'all star', 'chuck 70', 'run star'],
  SALOMON:       ['salomon', 'xt-6', 'xt-4', 'speedcross', 'xa pro', 'pulsar trail'],
  UGG:           ['ugg', 'ultra mini', 'tazz', 'tasman', 'neumel', 'fluff yeah', 'classic ugg'],
  THE_NORTH_FACE:['north face', 'nuptse', 'vectiv', 'back-to-berkeley', 'tnf'],
  REEBOK:        ['reebok', 'club c', 'workout', 'instapump', 'classic leather reebok'],
  BIRKENSTOCK:   ['birkenstock', 'arizona birk', 'boston birk', 'mayari', 'gizeh'],
  ON_RUNNING:    ['on running', 'on cloud', 'cloudmonster', 'cloudnova', 'cloud 5', 'cloudstratus'],
};

// Palabras que indican que NO es calzado aunque esté en la categoría de calzado
const NOT_SHOES_KEYWORDS = [
  'camiseta', 'camisetas', 'sudadera', 'sudaderas', 'pantalón', 'pantalones',
  'chaqueta', 'chaquetas', 'vestido', 'vestidos', 'falda', 'faldas',
  'calcetines', 'calcetín', 'cordones', 'plantilla', 'plantillas',
  't-shirt', 'hoodie', 'sweatshirt', 'jersey', 'shorts', 'leggings',
  'bolso', 'bolsos', 'mochila', 'mochilas', 'gorra', 'gorras', 'gafas',
  'perfume', 'crema', 'reloj', 'relojes', 'cinturón',
];

/**
 * Detecta la marca real de un item aunque el vendedor haya puesto "Sin marca".
 * Devuelve la clave de marca (ej: 'NIKE') o null si no se detecta ninguna.
 */
function detectBrandFromTitle(title) {
  if (!title) return null;
  const lower = title.toLowerCase();
  for (const [brandKey, keywords] of Object.entries(BRAND_KEYWORDS)) {
    if (keywords.some(kw => lower.includes(kw))) return brandKey;
  }
  return null;
}

/**
 * Verifica si el título parece ser calzado real y no ropa u otro artículo.
 */
function looksLikeShoes(title, brandRaw) {
  if (!title) return false;
  const lower = title.toLowerCase();
  // Si contiene palabras claramente de ropa, rechazar
  if (NOT_SHOES_KEYWORDS.some(kw => lower.includes(kw))) return false;
  return true;
}

// ─── GESTIÓN DE COOKIES (AUTO-RENOVACIÓN) ────────────────────────────────────

async function fetchFreshCookie(country) {
  const { domain, lang } = COUNTRIES[country];
  try {
    console.log(`[Cookie] Renovando ${country}...`);
    const res = await axios.get(`https://www.${domain}`, {
      headers: {
        'User-Agent':      getAgent(),
        'Accept':          'text/html,application/xhtml+xml,*/*;q=0.9',
        'Accept-Language': lang,
        'Accept-Encoding': 'gzip, deflate, br',
      },
      maxRedirects: 5,
      timeout: 15000,
      validateStatus: () => true,
    });

    const setCookies = res.headers['set-cookie'] || [];
    if (!setCookies.length) return null;

    const cookieStr = setCookies.map(c => c.split(';')[0]).join('; ');
    cookieCache[country] = { value: cookieStr, updatedAt: Date.now() };
    console.log(`[Cookie] ${country} renovada ✓`);
    return cookieStr;
  } catch (e) {
    console.error(`[Cookie] Error ${country}:`, e.message);
    return null;
  }
}

async function getCookie(country) {
  // 1. Cookie manual (env var) — tiene prioridad siempre
  const manual = (COUNTRIES[country].cookie || '').replace(/[\r\n\t]/g, '').trim();
  if (manual.length > 30) return manual;

  // 2. Cache reciente (< 90 min)
  const cached = cookieCache[country];
  if (cached && Date.now() - cached.updatedAt < 90 * 60 * 1000) return cached.value;

  // 3. Fetch automático
  return await fetchFreshCookie(country);
}

function extractCsrf(cookieStr) {
  const m = cookieStr?.match(/_vinted_fr_session=([^;]{8,64})/);
  if (m) return m[1];
  const u = cookieStr?.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
  return u ? u[0] : '';
}

const AGENTS = [
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/123.0.0.0 Safari/537.36',
];
const getAgent = () => AGENTS[Math.floor(Math.random() * AGENTS.length)];

async function buildHeaders(country) {
  const { domain, lang, csrf } = COUNTRIES[country];
  const cookie = await getCookie(country);
  const csrfTok = ((csrf || process.env.VINTED_CSRF || extractCsrf(cookie) || ''))
    .replace(/[\r\n\t]/g, '').trim();

  return {
    'Cookie':          cookie || '',
    'x-csrf-token':    csrfTok,
    'User-Agent':      getAgent(),
    'Accept':          'application/json, text/plain, */*',
    'Accept-Language': lang,
    'Referer':         `https://www.${domain}/`,
    'x-anon-id':       process.env.ANON_ID || '5aee4f70-ffda-4996-bb41-bd665b623dc3',
  };
}

// ─── ESCANEO ──────────────────────────────────────────────────────────────────

/**
 * Escanea una marca en un país usando los catalog IDs correctos de calzado.
 * También escanea items sin marca pero con keywords de marca en el título.
 */
async function scanCountryBrand(country, brandKey) {
  const { domain, currency } = COUNTRIES[country];
  const brand    = BRANDS[brandKey];
  const baseUrl  = `https://www.${domain}/api/v2/catalog/items`;

  // Usamos los catalog IDs reales de calzado extraídos del HAR
  // 1231 = Calzado hombre, 1242 = Calzado mujer (subcategorías de zapatillas dentro)
  const catalogIds = CATALOG_IDS.shoes; // [1231, 1242] — solo calzado, nada de ropa

  let saved = 0, found = 0;

  for (const searchTerm of brand.searchTerms) {
    try {
      await randomDelay(1200, 2800);

      const params = new URLSearchParams({
        per_page:    '96',
        catalog_ids: catalogIds.join(','),
        order:       'newest_first',
        search_text: searchTerm,
        currency,
      });
      if (PRICE_FILTERS.min) params.append('price_from', PRICE_FILTERS.min);
      if (PRICE_FILTERS.max) params.append('price_to',   PRICE_FILTERS.max);

      const headers = await buildHeaders(country);
      const res     = await axios.get(`${baseUrl}?${params}`, { headers, timeout: 12000 });
      const items   = res.data?.items || [];
      found += items.length;

      for (const apiItem of items) {
        const title    = apiItem.title || '';
        const brandRaw = apiItem.brand_title || '';

        // Filtro 1: ¿parece calzado real?
        if (!looksLikeShoes(title, brandRaw)) continue;

        // Filtro 2: detectar marca real aunque el vendedor ponga "Sin marca"
        const detectedBrand = detectBrandFromTitle(title) ||
          (brandRaw.toLowerCase() === brand.displayName.toLowerCase() ? brandKey : null) ||
          brandKey;

        // Solo guardar si la marca detectada coincide con la que estamos escaneando
        // o si es la búsqueda de esa marca (evita guardar Nike cuando buscamos Adidas)
        if (detectedBrand !== brandKey) continue;

        try {
          const exists = await Item.findOne({ vintedId: String(apiItem.id) });
          if (!exists) {
            await Item.create({
              vintedId:  String(apiItem.id),
              country,
              brand:     brandKey,
              brandRaw,
              title,
              price:     parseFloat(apiItem.price?.amount || 0),
              size:      apiItem.size_title || 'N/A',
              favs:      apiItem.favourite_count || 0,
              url:       `https://www.${domain}${apiItem.path}`,
              condition: apiItem.status || 'unknown',
              imageUrl:  apiItem.photo?.url || null,
              scannedAt: new Date(),
              checkedAt: new Date(),
            });
            saved++;
            await sleep(50);
          }
        } catch (e) {
          if (e.code !== 11000) console.error('[DB]', e.message); // Ignora duplicados
        }
      }

    } catch (e) {
      const status = e.response?.status;
      if (status === 401) {
        console.log(`[${country}] 401 → renovando cookie...`);
        delete cookieCache[country];
        await fetchFreshCookie(country);
      } else if (status === 429) {
        console.log(`[${country}] Rate limit → 90s pausa`);
        await sleep(90000);
      } else {
        console.error(`[scan ${country}/${brandKey}]`, e.message);
      }
    }
  }

  return { found, saved };
}

async function runFullScan() {
  if (isScanning) return console.log('[scan] Ya en curso, saltando');
  isScanning = true;

  try {
    const brands    = getActiveBrands();
    const countries = Object.keys(COUNTRIES).filter(c => COUNTRIES[c].active);

    await log(`🔎 Escaneo — ${brands.length} marcas · ${countries.length} países`);

    let totalFound = 0, totalSaved = 0;
    const day = todayKey();

    for (const country of countries) {
      for (const brandKey of brands) {
        const r = await scanCountryBrand(country, brandKey);
        totalFound += r.found;
        totalSaved += r.saved;

        if (r.saved > 0) {
          await DailyStats.findOneAndUpdate({ date: day }, {
            $inc: {
              totalScanned:             r.found,
              [`byBrand.${brandKey}`]:  r.saved,
              [`byCountry.${country}`]: r.saved,
            }
          }, { upsert: true });
        }

        await sleep(6000); // 6s entre marca/país
      }
    }

    await log(`📊 Escaneo OK — Vistos: <b>${totalFound}</b> | Guardados: <b>${totalSaved}</b>`);
  } catch (e) {
    console.error('[runFullScan]', e.message);
  } finally {
    isScanning = false;
  }
}

// ─── DETECCIÓN DE VENTAS (ANTI FALSOS POSITIVOS) ──────────────────────────────

async function checkItemStatus(item) {
  const { domain } = COUNTRIES[item.country] || COUNTRIES['ES'];

  const doRequest = async () => {
    const headers = await buildHeaders(item.country);
    const res = await axios.get(
      `https://www.${domain}/api/v2/items/${item.vintedId}`,
      { headers, timeout: 12000 }
    );
    return res.data?.item;
  };

  try {
    const v = await doRequest();
    if (!v) return 'error';

    // Activo y visible → definitivamente activo
    if (v.is_visible === true && !v.is_sold && !v.is_closed) return 'active';

    // Parece vendido → doble confirmación 10s después
    if (v.is_sold || v.is_closed || v.is_visible === false) {
      await sleep(10000);
      try {
        const v2 = await doRequest();
        if (!v2) return 'sold';
        if (v2.is_sold || v2.is_closed || v2.is_visible === false) return 'sold';
        return 'active'; // Falso positivo
      } catch (e2) {
        return e2.response?.status === 404 ? 'sold' : 'error';
      }
    }

    return 'active';
  } catch (e) {
    if (e.response?.status === 404) {
      // 404 → doble confirmación también
      await sleep(8000);
      try {
        await doRequest();
        return 'active'; // Sigue vivo, era error temporal
      } catch (e2) {
        return e2.response?.status === 404 ? 'sold' : 'error';
      }
    }
    return 'error'; // timeout, 403, 429 → no marcar como vendido
  }
}

async function runWinnerCheck() {
  if (isChecking) return console.log('[check] Ya en curso');
  isChecking = true;

  try {
    await log('🕵️ Revisando ventas...');

    const cutoff = new Date(Date.now() - 60 * 60 * 1000); // > 1h de vida
    const items  = await Item.find({ isSold: false, scannedAt: { $lt: cutoff } })
      .sort({ checkedAt: 1 })
      .limit(60);

    let vendidos = 0;
    const day = todayKey();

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

        await DailyStats.findOneAndUpdate({ date: day },
          { $inc: { totalSold: 1, ...(hours < 24 ? { fastSellers: 1 } : {}) } },
          { upsert: true }
        );

        // Solo notificar ganadores (<24h) y sin spam (máx 1 notif por item)
        if (hours < 24 && !item.notified) {
          await notifyWinner(item);
          item.notified = true;
        }
      }

      await item.save();
    }

    await log(`🏁 Revisión OK — Vendidos: <b>${vendidos}</b>`);
  } catch (e) {
    console.error('[runWinnerCheck]', e.message);
  } finally {
    isChecking = false;
  }
}

// ─── DETECTOR DE LIKES RÁPIDOS ────────────────────────────────────────────────

const HOT_THRESHOLD = parseInt(process.env.HOT_LIKES_MIN   || '8');
const HOT_HOURS     = parseInt(process.env.HOT_LIKES_HOURS || '3');

async function runHotCheck() {
  const countries = Object.keys(COUNTRIES).filter(c => COUNTRIES[c].active);
  let hotFound = 0;

  for (const country of countries) {
    const { domain, currency } = COUNTRIES[country];

    for (const brandKey of getActiveBrands()) {
      try {
        await randomDelay(800, 1800);
        const brand  = BRANDS[brandKey];
        const params = new URLSearchParams({
          per_page:    '50',
          catalog_ids: CATALOG_IDS.shoes.join(','),
          order:       'newest_first',
          search_text: brand.searchTerms[0],
          currency,
        });

        const headers = await buildHeaders(country);
        const res     = await axios.get(
          `https://www.${domain}/api/v2/catalog/items?${params}`,
          { headers, timeout: 12000 }
        );
        const items = res.data?.items || [];

        for (const apiItem of items) {
          const stored = await Item.findOne({ vintedId: String(apiItem.id) });
          if (!stored || stored.isSold || stored.hotNotified) continue;

          const newFavs  = apiItem.favourite_count || 0;
          const gained   = newFavs - (stored.favs || 0);
          const ageHours = (Date.now() - stored.scannedAt.getTime()) / 3600000;

          stored.favs = newFavs;

          if (gained >= HOT_THRESHOLD && ageHours <= HOT_HOURS) {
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
      }
    }
  }

  if (hotFound > 0) await log(`🔥 Productos calientes: <b>${hotFound}</b>`);
}

// ─── NOTIFICACIONES (ESTRUCTURADAS, SIN SPAM) ─────────────────────────────────

function urgencyEmoji(hours) {
  if (hours < 2)  return '⚡';
  if (hours < 6)  return '🔥';
  if (hours < 12) return '🚀';
  return '✅';
}

async function sendTelegram(chatId, text, imageUrl = null) {
  try {
    if (imageUrl) {
      await bot.sendPhoto(chatId, imageUrl, { caption: text, parse_mode: 'HTML' });
    } else {
      await bot.sendMessage(chatId, text, { parse_mode: 'HTML', disable_web_page_preview: true });
    }
  } catch (e) {
    // Fallback sin imagen
    try {
      await bot.sendMessage(chatId, text, { parse_mode: 'HTML', disable_web_page_preview: true });
    } catch (e2) {
      console.error('[sendTelegram]', e2.message);
    }
  }
}

async function notifyWinner(item) {
  const cf  = COUNTRIES[item.country] || {};
  const br  = BRANDS[item.brand]      || {};
  const emo = urgencyEmoji(item.hoursToSell);

  const text = [
    `${emo} <b>GANADOR · ${item.hoursToSell.toFixed(1)}h</b>`,
    '',
    `<b>${item.title}</b>`,
    `👟 ${br.displayName || item.brand}  |  ${cf.flag || ''} ${item.country}`,
    `💰 ${item.price}€  ·  📏 ${item.size}  ·  ❤️ ${item.favs} favs`,
    `⭐ Score: ${item.score}`,
    `🔗 <a href="${item.url}">Ver en Vinted</a>`,
  ].join('\n');

  await sendTelegram(CHAT_ID, text, item.imageUrl);
}

async function notifyHot(item, gained, ageHours) {
  const cf  = COUNTRIES[item.country] || {};
  const br  = BRANDS[item.brand]      || {};

  const text = [
    `🔥 <b>HOT · +${gained} likes en ${ageHours.toFixed(1)}h</b>`,
    '',
    `<b>${item.title}</b>`,
    `👟 ${br.displayName || item.brand}  |  ${cf.flag || ''} ${item.country}`,
    `💰 ${item.price}€  ·  📏 ${item.size}  ·  ❤️ ${item.favs} favs`,
    `🔗 <a href="${item.url}">Ver en Vinted</a>`,
  ].join('\n');

  await sendTelegram(CHAT_ID, text, item.imageUrl);
}

// ─── COMANDOS DE TELEGRAM ─────────────────────────────────────────────────────

// Menú principal
bot.onText(/\/start|\/menu/, async (msg) => {
  const text = [
    '👟 <b>Vinted Sneaker Spy</b>',
    '',
    '<b>📊 Estadísticas</b>',
    '/stats — Resumen del día',
    '/semana — Resumen últimos 7 días',
    '/top — Top 10 ganadores',
    '/hot — Productos con likes disparados',
    '',
    '<b>🔍 Búsquedas</b>',
    '/marca NIKE — Stats de una marca',
    '/pais ES — Stats de un país',
    '/precio 30 80 — Items en ese rango',
    '',
    '<b>⚙️ Control</b>',
    '/scan — Forzar escaneo',
    '/check — Forzar revisión de ventas',
    '/temporada — Marcas activas ahora',
    '/cookie — Renovar cookies',
    '/status — Estado del bot',
  ].join('\n');
  await bot.sendMessage(msg.chat.id, text, { parse_mode: 'HTML' });
});

// Stats del día
bot.onText(/\/stats$/, async (msg) => {
  const stats = await DailyStats.findOne({ date: todayKey() });
  if (!stats) return bot.sendMessage(msg.chat.id, '📊 Sin datos hoy todavía. Espera al primer escaneo.');

  const byBrand   = [...(stats.byBrand   || new Map()).entries()].sort((a,b) => b[1]-a[1]);
  const byCountry = [...(stats.byCountry || new Map()).entries()].sort((a,b) => b[1]-a[1]);

  const text = [
    `📊 <b>Hoy ${todayKey()}</b>`,
    '',
    `🔍 Escaneados: <b>${stats.totalScanned}</b>`,
    `💸 Vendidos:   <b>${stats.totalSold}</b>`,
    `⚡ Ganadores:  <b>${stats.fastSellers}</b>`,
    stats.totalSold > 0 ? `📈 Tasa éxito:  <b>${((stats.fastSellers/stats.totalSold)*100).toFixed(0)}%</b>` : '',
    '',
    byBrand.length   ? `🏷 <b>Por marca:</b>\n${byBrand.slice(0,5).map(([k,v])=>`  • ${k}: ${v}`).join('\n')}` : '',
    byCountry.length ? `🌍 <b>Por país:</b>\n${byCountry.map(([k,v])=>`  • ${k}: ${v}`).join('\n')}` : '',
  ].filter(Boolean).join('\n');

  await bot.sendMessage(msg.chat.id, text, { parse_mode: 'HTML' });
});

// Resumen semanal
bot.onText(/\/semana/, async (msg) => {
  const since = new Date(Date.now() - 7 * 24 * 3600000).toISOString().slice(0, 10);
  const stats  = await DailyStats.find({ date: { $gte: since } });

  const totScanned = stats.reduce((s, d) => s + (d.totalScanned || 0), 0);
  const totSold    = stats.reduce((s, d) => s + (d.totalSold    || 0), 0);
  const totFast    = stats.reduce((s, d) => s + (d.fastSellers  || 0), 0);

  // Top marcas de la semana
  const brandMap = {};
  for (const d of stats) {
    for (const [k, v] of (d.byBrand || new Map()).entries()) {
      brandMap[k] = (brandMap[k] || 0) + v;
    }
  }
  const topBrands = Object.entries(brandMap).sort((a,b) => b[1]-a[1]).slice(0, 5);

  const text = [
    '📅 <b>Últimos 7 días</b>',
    '',
    `🔍 Escaneados: <b>${totScanned}</b>`,
    `💸 Vendidos:   <b>${totSold}</b>`,
    `⚡ Ganadores:  <b>${totFast}</b>`,
    totSold > 0 ? `📈 Tasa éxito: <b>${((totFast/totSold)*100).toFixed(0)}%</b>` : '',
    '',
    topBrands.length ? `🏆 <b>Top marcas:</b>\n${topBrands.map(([k,v])=>`  • ${k}: ${v}`).join('\n')}` : '',
  ].filter(Boolean).join('\n');

  await bot.sendMessage(msg.chat.id, text, { parse_mode: 'HTML' });
});

// Top 10 ganadores
bot.onText(/\/top/, async (msg) => {
  const winners = await Item.find({ isSold: true, hoursToSell: { $lt: 24 } })
    .sort({ score: -1 }).limit(10);

  if (!winners.length) return bot.sendMessage(msg.chat.id, '🏆 Sin ganadores aún. Necesitas más tiempo de datos.');

  const lines = ['🏆 <b>Top 10 Ganadores</b>', ''];
  winners.forEach((item, i) => {
    const cf = COUNTRIES[item.country] || {};
    lines.push(`${i + 1}. <a href="${item.url}"><b>${item.title}</b></a>`);
    lines.push(`   ${cf.flag || ''} ${item.country} · 💰 ${item.price}€ · ⏱ ${item.hoursToSell}h · ⭐ ${item.score}`);
    lines.push('');
  });

  await bot.sendMessage(msg.chat.id, lines.join('\n'), { parse_mode: 'HTML', disable_web_page_preview: true });
});

// Productos calientes activos
bot.onText(/\/hot/, async (msg) => {
  const hot = await Item.find({ hotNotified: true, isSold: false })
    .sort({ favs: -1 }).limit(10);

  if (!hot.length) return bot.sendMessage(msg.chat.id, '🔥 Sin productos calientes aún.');

  const lines = ['🔥 <b>Calientes activos</b>', ''];
  hot.forEach((item, i) => {
    const cf = COUNTRIES[item.country] || {};
    lines.push(`${i + 1}. <a href="${item.url}"><b>${item.title}</b></a>`);
    lines.push(`   ${cf.flag || ''} ${item.country} · ❤️ ${item.favs} · 💰 ${item.price}€`);
    lines.push('');
  });

  await bot.sendMessage(msg.chat.id, lines.join('\n'), { parse_mode: 'HTML', disable_web_page_preview: true });
});

// Stats por marca
bot.onText(/\/marca (.+)/, async (msg, match) => {
  const brandKey = match[1].trim().toUpperCase().replace(/ /g, '_');

  const [count, sold, avg] = await Promise.all([
    Item.countDocuments({ brand: brandKey }),
    Item.countDocuments({ brand: brandKey, isSold: true }),
    Item.aggregate([
      { $match: { brand: brandKey, isSold: true, hoursToSell: { $exists: true } } },
      { $group: { _id: null, avgHours: { $avg: '$hoursToSell' }, avgPrice: { $avg: '$price' }, avgFavs: { $avg: '$favs' } } }
    ])
  ]);

  const a = avg[0] || {};
  const text = [
    `👟 <b>${brandKey}</b>`,
    '',
    `📦 En DB:      <b>${count}</b>`,
    `💸 Vendidos:   <b>${sold}</b>`,
    `⏱ Tiempo medio: <b>${a.avgHours?.toFixed(1) || 'N/A'}h</b>`,
    `💰 Precio medio: <b>${a.avgPrice?.toFixed(0) || 'N/A'}€</b>`,
    `❤️ Favs medio:   <b>${a.avgFavs?.toFixed(1) || 'N/A'}</b>`,
  ].join('\n');

  await bot.sendMessage(msg.chat.id, text, { parse_mode: 'HTML' });
});

// Stats por país
bot.onText(/\/pais (.+)/, async (msg, match) => {
  const country = match[1].trim().toUpperCase();
  const cf = COUNTRIES[country];
  if (!cf) return bot.sendMessage(msg.chat.id, `❌ País desconocido: ${country}`);

  const [total, sold, topBrands] = await Promise.all([
    Item.countDocuments({ country }),
    Item.countDocuments({ country, isSold: true }),
    Item.aggregate([
      { $match: { country, isSold: true } },
      { $group: { _id: '$brand', total: { $sum: 1 } } },
      { $sort: { total: -1 } },
      { $limit: 5 }
    ])
  ]);

  const text = [
    `${cf.flag} <b>${country}</b>`,
    '',
    `📦 Total en DB: <b>${total}</b>`,
    `💸 Vendidos:    <b>${sold}</b>`,
    topBrands.length ? `\n🏆 <b>Top marcas vendidas:</b>\n${topBrands.map((b,i)=>`  ${i+1}. ${b._id}: ${b.total}`).join('\n')}` : '',
  ].filter(Boolean).join('\n');

  await bot.sendMessage(msg.chat.id, text, { parse_mode: 'HTML' });
});

// Items en rango de precio
bot.onText(/\/precio (\d+) (\d+)/, async (msg, match) => {
  const min = parseInt(match[1]);
  const max = parseInt(match[2]);

  const items = await Item.find({
    isSold: false,
    price: { $gte: min, $lte: max },
  }).sort({ favs: -1 }).limit(8);

  if (!items.length) return bot.sendMessage(msg.chat.id, `💰 Sin items entre ${min}€ y ${max}€ ahora mismo.`);

  const lines = [`💰 <b>Items entre ${min}€ y ${max}€</b>`, ''];
  items.forEach((item, i) => {
    const cf = COUNTRIES[item.country] || {};
    lines.push(`${i+1}. <a href="${item.url}"><b>${item.title}</b></a>`);
    lines.push(`   ${cf.flag||''} · 💰 ${item.price}€ · ❤️ ${item.favs} · 📏 ${item.size}`);
    lines.push('');
  });

  await bot.sendMessage(msg.chat.id, lines.join('\n'), { parse_mode: 'HTML', disable_web_page_preview: true });
});

// Control
bot.onText(/\/scan/, async (msg) => {
  if (isScanning) return bot.sendMessage(msg.chat.id, '⏳ Escaneo ya en marcha, espera.');
  await bot.sendMessage(msg.chat.id, '🔎 Iniciando escaneo manual...');
  runFullScan();
});

bot.onText(/\/check/, async (msg) => {
  if (isChecking) return bot.sendMessage(msg.chat.id, '⏳ Revisión ya en marcha.');
  await bot.sendMessage(msg.chat.id, '🕵️ Revisando ventas...');
  runWinnerCheck();
});

bot.onText(/\/cookie/, async (msg) => {
  await bot.sendMessage(msg.chat.id, '🔄 Renovando cookies...');
  const countries = Object.keys(COUNTRIES).filter(c => COUNTRIES[c].active);
  for (const country of countries) {
    delete cookieCache[country];
    await fetchFreshCookie(country);
    await sleep(1500);
  }
  await bot.sendMessage(msg.chat.id, '✅ Cookies renovadas.');
});

bot.onText(/\/temporada/, async (msg) => {
  const active = getActiveBrands();
  const month  = new Date().getMonth() + 1;
  const season = month >= 6 && month <= 8 ? '☀️ Verano'
               : month >= 12 || month <= 2 ? '❄️ Invierno'
               : month >= 3  && month <= 5 ? '🌸 Primavera'
               : '🍂 Otoño';

  const text = [
    `🗓 <b>${season}</b>`,
    '',
    ...active.map(b => `✅ ${BRANDS[b]?.displayName || b}`),
  ].join('\n');

  await bot.sendMessage(msg.chat.id, text, { parse_mode: 'HTML' });
});

bot.onText(/\/status/, async (msg) => {
  const totalItems = await Item.countDocuments();
  const soldItems  = await Item.countDocuments({ isSold: true });
  const activeItems = totalItems - soldItems;
  const countries  = Object.keys(COUNTRIES).filter(c => COUNTRIES[c].active);

  const text = [
    '🤖 <b>Estado del bot</b>',
    '',
    `⏱ Uptime: <b>${Math.round(process.uptime() / 60)} min</b>`,
    `📦 Items en DB: <b>${totalItems}</b> (${activeItems} activos)`,
    `💸 Vendidos detectados: <b>${soldItems}</b>`,
    `🌍 Países activos: <b>${countries.join(', ')}</b>`,
    `🔎 Escaneando: <b>${isScanning ? 'SÍ' : 'No'}</b>`,
    `🕵️ Revisando: <b>${isChecking ? 'SÍ' : 'No'}</b>`,
    '',
    '🕐 Intervalos:',
    '  • Escaneo: cada 15 min',
    '  • Ventas: cada 30 min',
    '  • Hot check: cada 20 min',
  ].join('\n');

  await bot.sendMessage(msg.chat.id, text, { parse_mode: 'HTML' });
});

// ─── SELF-PING (usa https, no http) ──────────────────────────────────────────
const RENDER_URL = process.env.RENDER_URL || 'https://vinted-bot-l3da.onrender.com';
setInterval(() => {
  https.get(RENDER_URL, res => console.log(`[ping] ${res.statusCode}`))
       .on('error', e => console.error('[ping]', e.message));
}, 5 * 60 * 1000);

// ─── ARRANQUE ─────────────────────────────────────────────────────────────────
(async () => {
  try {
    await log('🚀 <b>Vinted Sneaker Spy v4</b> — Enterprise Edition');

    // Pre-calentar cookies
    const countries = Object.keys(COUNTRIES).filter(c => COUNTRIES[c].active);
    for (const country of countries) {
      await fetchFreshCookie(country);
      await sleep(1000);
    }

    // Limpiar duplicados en DB al arrancar
    const dupResult = await Item.aggregate([
      { $group: { _id: '$vintedId', count: { $sum: 1 }, ids: { $push: '$_id' } } },
      { $match: { count: { $gt: 1 } } }
    ]);
    if (dupResult.length > 0) {
      for (const dup of dupResult) {
        const [, ...toDelete] = dup.ids;
        await Item.deleteMany({ _id: { $in: toDelete } });
      }
      console.log(`[DB] ${dupResult.length} duplicados eliminados`);
    }

    // Ejecución inicial
    await runFullScan();
    await runWinnerCheck();

    // Intervalos
    setInterval(runFullScan,    15 * 60 * 1000);
    setInterval(runWinnerCheck, 30 * 60 * 1000);
    setInterval(runHotCheck,    20 * 60 * 1000);

    // Resumen diario 9:00 AM
    setInterval(async () => {
      const now = new Date();
      if (now.getHours() === 9 && now.getMinutes() < 15) {
        const ayer  = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
        const stats = await DailyStats.findOne({ date: ayer });
        if (stats) await log([
          `📅 <b>Resumen de ayer (${ayer})</b>`,
          `🔍 Escaneados: ${stats.totalScanned}`,
          `💸 Vendidos: ${stats.totalSold}`,
          `⚡ Ganadores: ${stats.fastSellers}`,
        ].join('\n'), true);
      }
    }, 15 * 60 * 1000);

  } catch (e) {
    console.error('[arranque]', e.message);
  }
})();
