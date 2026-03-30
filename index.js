'use strict';

require('dotenv').config();
const axios = require('axios');
const mongoose = require('mongoose');
const TelegramBot = require('node-telegram-bot-api');
const http = require('http');
let { BRANDS, COUNTRIES, CATALOG_IDS, NOT_SHOES_KEYWORDS, PRICE_FILTERS } = require('./config');

// ─────────────────────────────────────────────
//  USER AGENTS
// ─────────────────────────────────────────────
const AGENTS = [
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/123.0.0.0 Safari/537.36',
];
const randomAgent = () => AGENTS[Math.floor(Math.random() * AGENTS.length)];

// ─────────────────────────────────────────────
//  HTTP KEEP-ALIVE SERVER (Render anti-sleep)
// ─────────────────────────────────────────────
http.createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/plain' });
  res.end(`Vinted Bot Online | ${new Date().toISOString()}`);
}).listen(process.env.PORT || 3000, () => {
  console.log(`🌐 Health server on :${process.env.PORT || 3000}`);
});

// ─────────────────────────────────────────────
//  TELEGRAM
// ─────────────────────────────────────────────
const TOKEN   = (process.env.TELEGRAM_TOKEN || '').trim();
const CHAT_ID = process.env.TELEGRAM_CHAT_ID;

let bot;
function initBot() {
  if (bot) {
    try { bot.stopPolling(); } catch (_) {}
  }
  bot = new TelegramBot(TOKEN, { polling: { interval: 2000, autoStart: true, params: { timeout: 10 } } });
  registerCommands();
  console.log('🤖 Telegram bot inicializado');
}

// ─────────────────────────────────────────────
//  MONGODB
// ─────────────────────────────────────────────
const itemSchema = new mongoose.Schema({
  vintedId:   { type: String, unique: true },
  title:      String,
  price:      Number,
  url:        String,
  brand:      String,
  favourites: { type: Number, default: 0 },
  createdAt:  { type: Date, default: Date.now },
});
// TTL máximo de seguridad: 7 días (limpieza inteligente se hace antes)
itemSchema.index({ createdAt: 1 }, { expireAfterSeconds: 604800 });

const Item = mongoose.models.Item || mongoose.model('Item', itemSchema);

async function connectDB() {
  try {
    await mongoose.connect(process.env.MONGO_URI, { serverSelectionTimeoutMS: 8000 });
    console.log('✅ MongoDB conectado');
  } catch (err) {
    console.error('❌ MongoDB error:', err.message);
    setTimeout(connectDB, 15000); // reintento en 15s
  }
}
mongoose.connection.on('disconnected', () => {
  console.warn('⚠️ MongoDB desconectado, reconectando...');
  setTimeout(connectDB, 5000);
});

// ─────────────────────────────────────────────
//  COOKIE AUTO-RENOVABLE
// ─────────────────────────────────────────────
/**
 * Estado de sesión en memoria.
 * anonId  : x-anon-id obtenido de Vinted (cambia al renovar)
 * csrfToken: x-csrf-token (relativamente estable, env como fallback)
 * cookie  : string completo para cabecera Cookie
 * lastRenewed: timestamp de la última renovación
 */
const session = {
  anonId:      null,
  csrfToken:   process.env.CSRF_TOKEN || '75f6c9fa-dc8e-4e52-a000-e09dd4084b3e',
  cookie:      process.env.COOKIE_ES  || '',
  lastRenewed: 0,
  isRenewing:  false,
};

/**
 * Obtiene una nueva sesión anónima de Vinted visitando la home
 * y extrayendo anon_id de las cookies de respuesta.
 */
async function renewSession() {
  if (session.isRenewing) return; // evita llamadas concurrentes
  session.isRenewing = true;
  console.log('🔄 Renovando sesión Vinted...');

  try {
    const res = await axios.get('https://www.vinted.es', {
      headers: {
        'User-Agent': randomAgent(),
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'es-ES,es;q=0.9',
        'Accept-Encoding': 'gzip, deflate, br',
        'Connection': 'keep-alive',
        'Upgrade-Insecure-Requests': '1',
      },
      timeout: 15000,
      maxRedirects: 5,
    });

    // Extraer cookies de la respuesta
    const rawCookies = res.headers['set-cookie'] || [];
    let anonId = null;
    const cookieParts = [];

    for (const raw of rawCookies) {
      const pair = raw.split(';')[0]; // "name=value"
      cookieParts.push(pair);
      if (pair.startsWith('anon_id=')) {
        anonId = pair.split('=')[1];
      }
    }

    if (anonId) {
      session.anonId      = anonId;
      session.cookie      = cookieParts.join('; ');
      session.lastRenewed = Date.now();
      console.log(`✅ Sesión renovada. anon_id: ${anonId.slice(0, 8)}...`);
    } else {
      // Vinted no devolvió anon_id — mantener cookie manual si existe
      console.warn('⚠️ No se encontró anon_id en la respuesta. Usando cookie anterior.');
    }
  } catch (err) {
    console.error('❌ Error renovando sesión:', err.message);
  } finally {
    session.isRenewing = false;
  }
}

/** Devuelve true si la sesión tiene más de 50 minutos */
function sessionExpired() {
  return Date.now() - session.lastRenewed > 50 * 60 * 1000;
}

/** Asegura que hay una sesión válida antes de hacer requests */
async function ensureSession() {
  if (!session.anonId || sessionExpired()) {
    await renewSession();
  }
}

// ─────────────────────────────────────────────
//  LIMPIEZA INTELIGENTE DE MONGODB
// ─────────────────────────────────────────────
/**
 * Reglas:
 *  - Si el item tiene < MIN_FAVOURITES y lleva > 24h → borrar
 *  - Si tiene ≥ MIN_FAVOURITES → conservar hasta el TTL de 7 días
 */
const MIN_FAVOURITES    = 3;  // umbral de "demanda"
const CLEANUP_INTERVAL  = 60 * 60 * 1000; // cada hora

async function smartCleanup() {
  try {
    const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const result = await Item.deleteMany({
      createdAt:   { $lt: cutoff },
      favourites:  { $lt: MIN_FAVOURITES },
    });
    if (result.deletedCount > 0) {
      console.log(`🧹 Limpieza: ${result.deletedCount} items sin demanda eliminados`);
    }
  } catch (err) {
    console.error('❌ Error en limpieza:', err.message);
  }
}

/**
 * Actualiza el campo `favourites` de los items de las últimas 24h
 * consultando la API de Vinted para cada uno.
 */
async function refreshFavourites() {
  try {
    await ensureSession();
    const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const items  = await Item.find({ createdAt: { $gt: cutoff } }).select('vintedId').lean();

    for (const item of items) {
      try {
        const res = await axios.get(`https://www.vinted.es/api/v2/items/${item.vintedId}`, {
          headers: buildHeaders(),
          timeout: 8000,
        });
        const favs = res.data?.item?.favourite_count ?? 0;
        await Item.updateOne({ vintedId: item.vintedId }, { favourites: favs });
        await sleep(500);
      } catch (_) {
        // item ya no existe en Vinted o error puntual → ignorar
      }
    }
    console.log(`🔁 Favoritos actualizados para ${items.length} items`);
  } catch (err) {
    console.error('❌ Error actualizando favoritos:', err.message);
  }
}

// ─────────────────────────────────────────────
//  CABECERAS HTTP
// ─────────────────────────────────────────────
function buildHeaders() {
  return {
    'User-Agent':     randomAgent(),
    'Accept':         'application/json, text/plain, */*',
    'Accept-Language':'es-ES,es;q=0.9',
    'Referer':        'https://www.vinted.es/catalog',
    'Cookie':         session.cookie,
    'X-Csrf-Token':   session.csrfToken,
    'X-Anon-Id':      session.anonId || '',
  };
}

// ─────────────────────────────────────────────
//  ESCANEO
// ─────────────────────────────────────────────
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function scanBrand(brandKey) {
  const brand = BRANDS[brandKey];
  await ensureSession();

  for (const term of brand.searchTerms) {
    try {
      const params = {
        per_page:    30,
        catalog_ids: CATALOG_IDS.shoes.join(','),
        search_text: term,
        order:       'newest_first',
        ...(PRICE_FILTERS.min && { price_from: PRICE_FILTERS.min }),
        ...(PRICE_FILTERS.max && { price_to:   PRICE_FILTERS.max }),
      };

      const res = await axios.get('https://www.vinted.es/api/v2/catalog/items', {
        params,
        headers: buildHeaders(),
        timeout: 10000,
      });

      // Si Vinted devuelve 401/403 → renovar sesión y reintentar una vez
      if (res.status === 401 || res.status === 403) {
        await renewSession();
        return;
      }

      const items = res.data?.items || [];

      for (const apiItem of items) {
        const title = (apiItem.title || '').toLowerCase();
        if (NOT_SHOES_KEYWORDS.some(kw => title.includes(kw))) continue;

        const exists = await Item.findOne({ vintedId: String(apiItem.id) });
        if (!exists) {
          await Item.create({
            vintedId:   String(apiItem.id),
            title:      apiItem.title,
            price:      parseFloat(apiItem.price?.amount ?? 0),
            url:        `https://www.vinted.es${apiItem.path}`,
            brand:      brandKey,
            favourites: apiItem.favourite_count ?? 0,
          });

          const size  = apiItem.size_title ? `📏 Talla: ${apiItem.size_title}\n` : '';
          const favs  = apiItem.favourite_count ? `❤️ ${apiItem.favourite_count} favoritos\n` : '';
          const alert =
            `👟 <b>${BRANDS[brandKey].displayName}</b>\n` +
            `📌 ${apiItem.title}\n` +
            `💰 <b>${apiItem.price?.amount}€</b>\n` +
            `${size}${favs}` +
            `🔗 <a href="https://www.vinted.es${apiItem.path}">Ver en Vinted</a>`;

          try {
            if (apiItem.photo?.url) {
              await bot.sendPhoto(CHAT_ID, apiItem.photo.url, { caption: alert, parse_mode: 'HTML' });
            } else {
              await bot.sendMessage(CHAT_ID, alert, { parse_mode: 'HTML' });
            }
          } catch (tgErr) {
            console.error(`❌ Telegram error: ${tgErr.message}`);
          }
        }
      }

      await sleep(3000);
    } catch (e) {
      const status = e.response?.status;
      console.log(`❌ Error ${brandKey} (${term}): ${status || e.message}`);
      if (status === 401 || status === 403) {
        await renewSession();
      }
      await sleep(5000);
    }
  }
}

async function runFullScan() {
  console.log(`🔍 Iniciando escaneo completo [${new Date().toLocaleTimeString('es-ES')}]`);
  for (const b of Object.keys(BRANDS)) {
    await scanBrand(b);
    await sleep(5000);
  }
  console.log(`✅ Escaneo completo finalizado`);
}

// ─────────────────────────────────────────────
//  COMANDOS TELEGRAM
// ─────────────────────────────────────────────
function registerCommands() {
  bot.onText(/\/start/, (msg) => {
    bot.sendMessage(msg.chat.id,
      `👟 <b>Vinted Shoe Spy v5.0</b>\n\n` +
      `/status — Ver configuración actual\n` +
      `/scan — Forzar escaneo ahora\n` +
      `/setmin &lt;€&gt; — Precio mínimo\n` +
      `/setmax &lt;€&gt; — Precio máximo\n` +
      `/session — Ver estado de sesión\n` +
      `/renew — Renovar sesión Vinted\n` +
      `/cleanup — Limpiar DB manualmente`,
      { parse_mode: 'HTML' }
    );
  });

  bot.onText(/\/status/, (msg) => {
    const min = PRICE_FILTERS.min ?? 'sin límite';
    const max = PRICE_FILTERS.max ?? 'sin límite';
    bot.sendMessage(msg.chat.id,
      `⚙️ <b>Configuración actual:</b>\n` +
      `💰 Precio: ${min}€ – ${max}€\n` +
      `🧹 Limpieza: items con <${MIN_FAVOURITES} favs tras 24h\n` +
      `🔄 Escaneo: cada 12 min`,
      { parse_mode: 'HTML' }
    );
  });

  bot.onText(/\/setmin (\d+)/, (msg, match) => {
    PRICE_FILTERS.min = parseInt(match[1]);
    bot.sendMessage(msg.chat.id, `✅ Mínimo actualizado a <b>${match[1]}€</b>`, { parse_mode: 'HTML' });
  });

  bot.onText(/\/setmax (\d+)/, (msg, match) => {
    PRICE_FILTERS.max = parseInt(match[1]);
    bot.sendMessage(msg.chat.id, `✅ Máximo actualizado a <b>${match[1]}€</b>`, { parse_mode: 'HTML' });
  });

  bot.onText(/\/scan/, (msg) => {
    bot.sendMessage(msg.chat.id, '🔎 Escaneando ahora...');
    runFullScan();
  });

  bot.onText(/\/session/, (msg) => {
    const age   = session.lastRenewed ? Math.round((Date.now() - session.lastRenewed) / 60000) : null;
    const ageStr = age !== null ? `${age} min` : 'nunca';
    bot.sendMessage(msg.chat.id,
      `🔐 <b>Estado de sesión:</b>\n` +
      `anon_id: <code>${session.anonId ? session.anonId.slice(0, 12) + '...' : 'ninguno'}</code>\n` +
      `Última renovación: ${ageStr}\n` +
      `Cookie: ${session.cookie ? '✅ activa' : '❌ vacía'}`,
      { parse_mode: 'HTML' }
    );
  });

  bot.onText(/\/renew/, async (msg) => {
    bot.sendMessage(msg.chat.id, '🔄 Renovando sesión...');
    await renewSession();
    bot.sendMessage(msg.chat.id,
      session.anonId
        ? `✅ Sesión renovada. anon_id: <code>${session.anonId.slice(0, 12)}...</code>`
        : `⚠️ No se pudo obtener anon_id nuevo`,
      { parse_mode: 'HTML' }
    );
  });

  bot.onText(/\/cleanup/, async (msg) => {
    bot.sendMessage(msg.chat.id, '🧹 Ejecutando limpieza manual...');
    await refreshFavourites();
    await smartCleanup();
    const total = await Item.countDocuments();
    bot.sendMessage(msg.chat.id, `✅ Limpieza completada. Items en DB: <b>${total}</b>`, { parse_mode: 'HTML' });
  });

  // Manejar errores de polling sin crashear
  bot.on('polling_error', (err) => {
    console.error('⚠️ Polling error:', err.code || err.message);
    if (err.code === 'ETELEGRAM' || err.code === 'ECONNRESET') {
      setTimeout(initBot, 10000);
    }
  });
}

// ─────────────────────────────────────────────
//  ARRANQUE
// ─────────────────────────────────────────────
async function main() {
  await connectDB();
  initBot();
  await renewSession(); // sesión inicial

  // Escaneo cada 12 minutos
  setInterval(runFullScan, 12 * 60 * 1000);

  // Renovar sesión cada 45 minutos (proactivo, antes de expirar)
  setInterval(renewSession, 45 * 60 * 1000);

  // Refrescar favoritos y limpiar DB cada hora
  setInterval(async () => {
    await refreshFavourites();
    await smartCleanup();
  }, CLEANUP_INTERVAL);

  // Arranque inmediato
  await runFullScan();
}

main().catch(err => {
  console.error('💥 Error fatal:', err.message);
  process.exit(1);
});
