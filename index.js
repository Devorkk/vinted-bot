'use strict';

require('dotenv').config();
const axios       = require('axios');
const mongoose    = require('mongoose');
const TelegramBot = require('node-telegram-bot-api');
const http        = require('http');
let { BRANDS, CATALOG_IDS, NOT_SHOES_KEYWORDS, PRICE_FILTERS } = require('./config');

// ─────────────────────────────────────────────
//  USER AGENTS
// ─────────────────────────────────────────────
const AGENTS = [
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
];
const randomAgent = () => AGENTS[Math.floor(Math.random() * AGENTS.length)];
const sleep = ms => new Promise(r => setTimeout(r, ms));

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
//  TELEGRAM  —  una sola instancia, sin bucle en 409
// ─────────────────────────────────────────────
const TOKEN   = (process.env.TELEGRAM_TOKEN || '').trim();
const CHAT_ID = process.env.TELEGRAM_CHAT_ID;

let bot;
let botReady = false;

function initBot() {
  if (botReady) return; // ← jamás crear una segunda instancia

  bot = new TelegramBot(TOKEN, {
    polling: {
      interval:  3000,
      autoStart: true,
      params:    { timeout: 10, allowed_updates: ['message'] },
    },
  });

  bot.on('polling_error', (err) => {
    const msg = err.message || '';
    if (msg.includes('409')) {
      // Deploy solapado en Render: la instancia vieja muere sola en ~10s
      // NO reiniciar: eso es exactamente lo que causa el bucle
      console.warn('⚠️ Telegram 409: deploy solapado, esperando resolución automática...');
      return;
    }
    console.warn(`⚠️ Polling error: ${msg.slice(0, 120)}`);
  });

  registerCommands();
  botReady = true;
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
itemSchema.index({ createdAt: 1 }, { expireAfterSeconds: 604800 }); // TTL 7 días fallback

const Item = mongoose.models.Item || mongoose.model('Item', itemSchema);

async function connectDB() {
  try {
    await mongoose.connect(process.env.MONGO_URI, { serverSelectionTimeoutMS: 8000 });
    console.log('✅ MongoDB conectado');
  } catch (err) {
    console.error('❌ MongoDB error:', err.message);
    setTimeout(connectDB, 15000);
  }
}
mongoose.connection.on('disconnected', () => {
  console.warn('⚠️ MongoDB desconectado, reconectando...');
  setTimeout(connectDB, 5000);
});

// ─────────────────────────────────────────────
//  SESIÓN VINTED
//
//  Arquitectura:
//  - COOKIE_ES: cookie completa copiada del navegador (env var en Render)
//    Incluye cf_clearance, datadome, access_token_web, etc.
//    Vinted no puede generarse desde un servidor sin Cloudflare challenge.
//  - REFRESH_TOKEN: el JWT refresh_token_web de la cookie (dura ~7 días)
//    Con él podemos obtener un nuevo access_token sin abrir el navegador.
//  - Cuando access_token expira (2h), usamos REFRESH_TOKEN para renovarlo
//    y actualizamos solo esas dos cookies en COOKIE_ES.
// ─────────────────────────────────────────────
const session = {
  cookie:       process.env.COOKIE_ES      || '',
  csrfToken:    process.env.CSRF_TOKEN     || '',
  refreshToken: process.env.REFRESH_TOKEN  || '',
  accessToken:  '',
  tokenExpiry:  0,   // timestamp ms
  isRenewing:   false,
};

/**
 * Extrae el valor de una cookie por nombre desde el string COOKIE_ES
 */
function getCookieValue(name) {
  const match = session.cookie.match(new RegExp(`(?:^|;\\s*)${name}=([^;]+)`));
  return match ? match[1] : null;
}

/**
 * Reemplaza o añade una cookie en session.cookie
 */
function updateCookieValue(name, value) {
  const re = new RegExp(`(?:^|;\\s*)${name}=[^;]+`);
  if (re.test(session.cookie)) {
    session.cookie = session.cookie.replace(new RegExp(`${name}=[^;]+`), `${name}=${value}`);
  } else {
    session.cookie += `; ${name}=${value}`;
  }
}

/**
 * Renueva access_token usando refresh_token (no necesita navegador).
 * El refresh_token dura ~7 días — cuando expire habrá que pegar cookie nueva.
 */
async function renewAccessToken() {
  if (session.isRenewing) return false;
  if (!session.refreshToken) {
    console.warn('⚠️ No hay REFRESH_TOKEN configurado. Añádelo en Render.');
    return false;
  }

  session.isRenewing = true;
  console.log('🔄 Renovando access_token via refresh_token...');

  try {
    const res = await axios.post(
      'https://www.vinted.es/api/v2/tokens',
      { refresh_token: session.refreshToken, grant_type: 'refresh_token' },
      {
        headers: {
          'User-Agent':       randomAgent(),
          'Accept':           'application/json, text/plain, */*',
          'Accept-Language':  'es-ES,es;q=0.9',
          'Content-Type':     'application/json',
          'Referer':          'https://www.vinted.es/',
          'Cookie':           session.cookie,
          'X-Csrf-Token':     session.csrfToken,
          'X-Requested-With': 'XMLHttpRequest',
        },
        timeout: 15000,
      }
    );

    const data = res.data;
    if (data.access_token) {
      session.accessToken = data.access_token;
      session.tokenExpiry = Date.now() + (data.expires_in ? data.expires_in * 1000 : 90 * 60 * 1000);
      updateCookieValue('access_token_web', data.access_token);
      if (data.refresh_token) {
        session.refreshToken = data.refresh_token;
        updateCookieValue('refresh_token_web', data.refresh_token);
      }
      console.log('✅ access_token renovado correctamente');
      return true;
    }
  } catch (err) {
    const status = err.response?.status;
    console.error(`❌ Error renovando token (${status || err.message})`);
    if (status === 401 || status === 403) {
      // refresh_token expirado → avisar por Telegram
      notifyTokenExpired();
    }
  } finally {
    session.isRenewing = false;
  }
  return false;
}

function tokenExpired() {
  return !session.tokenExpiry || Date.now() > session.tokenExpiry - 5 * 60 * 1000; // 5min margen
}

async function ensureToken() {
  if (tokenExpired()) {
    await renewAccessToken();
  }
}

// Avisa una sola vez cuando el refresh_token expira
let _notifiedExpiry = false;
function notifyTokenExpired() {
  if (_notifiedExpiry) return;
  _notifiedExpiry = true;
  const msg =
    `⚠️ <b>Acción requerida</b>\n` +
    `El refresh_token de Vinted ha expirado.\n\n` +
    `Pasos para renovar:\n` +
    `1. Abre vinted.es en tu navegador\n` +
    `2. Abre DevTools → Network → cualquier request\n` +
    `3. Copia el header <code>cookie</code> completo\n` +
    `4. Ve a Render → Environment → actualiza <code>COOKIE_ES</code>\n` +
    `5. También actualiza <code>REFRESH_TOKEN</code> con el nuevo <code>refresh_token_web</code>\n` +
    `6. Redeploy`;
  bot.sendMessage(CHAT_ID, msg, { parse_mode: 'HTML' }).catch(() => {});
  console.error('🔴 refresh_token expirado — requiere acción manual');
}

function buildHeaders() {
  return {
    'User-Agent':       randomAgent(),
    'Accept':           'application/json, text/plain, */*',
    'Accept-Language':  'es-ES,es;q=0.9',
    'Referer':          'https://www.vinted.es/catalog',
    'Cookie':           session.cookie,
    'X-Csrf-Token':     session.csrfToken,
    'X-Anon-Id':        getCookieValue('anon_id') || '',
    'X-Requested-With': 'XMLHttpRequest',
  };
}

// ─────────────────────────────────────────────
//  LIMPIEZA INTELIGENTE DE MONGODB
// ─────────────────────────────────────────────
const MIN_FAVOURITES   = 3;
const CLEANUP_INTERVAL = 60 * 60 * 1000; // cada hora

async function smartCleanup() {
  try {
    const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const result = await Item.deleteMany({
      createdAt:  { $lt: cutoff },
      favourites: { $lt: MIN_FAVOURITES },
    });
    if (result.deletedCount > 0) {
      console.log(`🧹 Limpieza: ${result.deletedCount} items sin demanda eliminados`);
    }
  } catch (err) {
    console.error('❌ Error en limpieza:', err.message);
  }
}

async function refreshFavourites() {
  try {
    await ensureToken();
    const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const items  = await Item.find({ createdAt: { $gt: cutoff } }).select('vintedId').lean();

    for (const item of items) {
      try {
        const res  = await axios.get(`https://www.vinted.es/api/v2/items/${item.vintedId}`, {
          headers: buildHeaders(),
          timeout: 8000,
        });
        const favs = res.data?.item?.favourite_count ?? 0;
        await Item.updateOne({ vintedId: item.vintedId }, { favourites: favs });
        await sleep(400);
      } catch (_) {}
    }
    console.log(`🔁 Favoritos actualizados: ${items.length} items`);
  } catch (err) {
    console.error('❌ Error actualizando favoritos:', err.message);
  }
}

// ─────────────────────────────────────────────
//  ESCANEO
// ─────────────────────────────────────────────
async function scanBrand(brandKey) {
  const brand = BRANDS[brandKey];
  await ensureToken();

  for (const term of brand.searchTerms) {
    try {
      const params = {
        per_page:    30,
        catalog_ids: CATALOG_IDS.shoes.join(','),
        search_text: term,
        order:       'newest_first',
        ...(PRICE_FILTERS.min != null && { price_from: PRICE_FILTERS.min }),
        ...(PRICE_FILTERS.max != null && { price_to:   PRICE_FILTERS.max }),
      };

      const res   = await axios.get('https://www.vinted.es/api/v2/catalog/items', {
        params,
        headers: buildHeaders(),
        timeout: 12000,
      });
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

          const size = apiItem.size_title ? `📏 Talla: ${apiItem.size_title}\n` : '';
          const favs = apiItem.favourite_count ? `❤️ ${apiItem.favourite_count} favs\n` : '';
          const text =
            `👟 <b>${brand.displayName}</b>\n` +
            `📌 ${apiItem.title}\n` +
            `💰 <b>${apiItem.price?.amount}€</b>\n` +
            `${size}${favs}` +
            `🔗 <a href="https://www.vinted.es${apiItem.path}">Ver en Vinted</a>`;

          try {
            if (apiItem.photo?.url) {
              await bot.sendPhoto(CHAT_ID, apiItem.photo.url, { caption: text, parse_mode: 'HTML' });
            } else {
              await bot.sendMessage(CHAT_ID, text, { parse_mode: 'HTML' });
            }
          } catch (tgErr) {
            console.error(`❌ Telegram: ${tgErr.message}`);
          }
        }
      }

      await sleep(3000);

    } catch (e) {
      const status = e.response?.status;
      console.log(`❌ ${brandKey} (${term}): ${status || e.message}`);
      if (status === 401) {
        // access_token expirado → renovar y continuar
        const ok = await renewAccessToken();
        if (!ok) return; // refresh_token muerto, parar hasta intervención
        await sleep(3000);
      } else if (status === 429) {
        console.log('⏳ Rate limit, esperando 30s...');
        await sleep(30000);
      } else {
        await sleep(3000);
      }
    }
  }
}

async function runFullScan() {
  console.log(`🔍 Escaneo iniciado [${new Date().toLocaleTimeString('es-ES')}]`);
  for (const b of Object.keys(BRANDS)) {
    await scanBrand(b);
    await sleep(5000);
  }
  console.log(`✅ Escaneo finalizado`);
}

// ─────────────────────────────────────────────
//  COMANDOS TELEGRAM
// ─────────────────────────────────────────────
function registerCommands() {
  bot.onText(/\/start/, (msg) => {
    bot.sendMessage(msg.chat.id,
      `👟 <b>Vinted Shoe Spy v5.2</b>\n\n` +
      `/status — Configuración actual\n` +
      `/scan — Forzar escaneo ahora\n` +
      `/setmin &lt;€&gt; — Precio mínimo\n` +
      `/setmax &lt;€&gt; — Precio máximo\n` +
      `/session — Estado de sesión\n` +
      `/renew — Renovar access_token\n` +
      `/cleanup — Limpiar DB ahora`,
      { parse_mode: 'HTML' }
    );
  });

  bot.onText(/\/status/, (msg) => {
    const min = PRICE_FILTERS.min ?? 'sin límite';
    const max = PRICE_FILTERS.max ?? 'sin límite';
    bot.sendMessage(msg.chat.id,
      `⚙️ <b>Configuración:</b>\n` +
      `💰 Precio: ${min}€ – ${max}€\n` +
      `🧹 Limpieza: &lt;${MIN_FAVOURITES} favs tras 24h\n` +
      `🔄 Escaneo: cada 12 min`,
      { parse_mode: 'HTML' }
    );
  });

  bot.onText(/\/setmin (\d+)/, (msg, match) => {
    PRICE_FILTERS.min = parseFloat(match[1]);
    bot.sendMessage(msg.chat.id, `✅ Mínimo: <b>${match[1]}€</b>`, { parse_mode: 'HTML' });
  });

  bot.onText(/\/setmax (\d+)/, (msg, match) => {
    PRICE_FILTERS.max = parseFloat(match[1]);
    bot.sendMessage(msg.chat.id, `✅ Máximo: <b>${match[1]}€</b>`, { parse_mode: 'HTML' });
  });

  bot.onText(/\/scan/, (msg) => {
    bot.sendMessage(msg.chat.id, '🔎 Escaneando...');
    runFullScan();
  });

  bot.onText(/\/session/, (msg) => {
    const ttl = session.tokenExpiry
      ? Math.round((session.tokenExpiry - Date.now()) / 60000)
      : null;
    const anonId = getCookieValue('anon_id');
    bot.sendMessage(msg.chat.id,
      `🔐 <b>Sesión:</b>\n` +
      `anon_id: <code>${anonId ? anonId.slice(0, 12) + '...' : 'no encontrado'}</code>\n` +
      `access_token: ${session.accessToken ? '✅ activo' : '⚠️ no renovado aún'}\n` +
      `Expira en: ${ttl !== null ? ttl + ' min' : 'desconocido'}\n` +
      `Cookie base: ${session.cookie ? '✅' : '❌ vacía'}`,
      { parse_mode: 'HTML' }
    );
  });

  bot.onText(/\/renew/, async (msg) => {
    bot.sendMessage(msg.chat.id, '🔄 Renovando access_token...');
    session.tokenExpiry = 0;
    const ok = await renewAccessToken();
    bot.sendMessage(msg.chat.id,
      ok ? `✅ Token renovado correctamente` : `❌ Error al renovar. ¿Expiró el refresh_token?`,
      { parse_mode: 'HTML' }
    );
  });

  bot.onText(/\/cleanup/, async (msg) => {
    bot.sendMessage(msg.chat.id, '🧹 Limpiando...');
    await refreshFavourites();
    await smartCleanup();
    const total = await Item.countDocuments();
    bot.sendMessage(msg.chat.id,
      `✅ Limpieza completada\nItems en DB: <b>${total}</b>`,
      { parse_mode: 'HTML' }
    );
  });
}

// ─────────────────────────────────────────────
//  ARRANQUE
// ─────────────────────────────────────────────
async function main() {
  await connectDB();
  initBot();

  // Inicializar session desde env
  session.refreshToken = session.refreshToken || getCookieValue('refresh_token_web') || '';
  const initAccess = getCookieValue('access_token_web');
  if (initAccess) {
    session.accessToken = initAccess;
    // Asumir que dura ~2h desde arranque; renovará automáticamente cuando expire
    session.tokenExpiry = Date.now() + 90 * 60 * 1000;
  }

  // Primera renovación de token
  await renewAccessToken();

  // Escaneo cada 12 minutos
  setInterval(runFullScan, 12 * 60 * 1000);

  // Renovar token cada 90 min (access_token dura ~2h)
  setInterval(() => { session.tokenExpiry = 0; }, 90 * 60 * 1000);

  // Actualizar favoritos + limpiar DB cada hora
  setInterval(async () => {
    await refreshFavourites();
    await smartCleanup();
  }, CLEANUP_INTERVAL);

  await runFullScan();
}

main().catch(err => {
  console.error('💥 Error fatal:', err.message);
  process.exit(1);
});
