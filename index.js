'use strict';

require('dotenv').config();
const axios       = require('axios');
const mongoose    = require('mongoose');
const TelegramBot = require('node-telegram-bot-api');
const http        = require('http');
const fs          = require('fs');
const path        = require('path');
let { BRANDS, CATALOG_IDS, NOT_SHOES_KEYWORDS, PRICE_FILTERS } = require('./config');

// ─────────────────────────────────────────────
//  CONSTANTES
// ─────────────────────────────────────────────
const AGENTS = [
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/123.0.0.0 Safari/537.36',
];
const randomAgent = () => AGENTS[Math.floor(Math.random() * AGENTS.length)];
const sleep       = ms => new Promise(r => setTimeout(r, ms));

const MIN_FAVOURITES   = 3;
const CLEANUP_INTERVAL = 60 * 60 * 1000;    // cada hora
const SCAN_INTERVAL    = 12 * 60 * 1000;    // cada 12 min
const TEST_DIR         = path.join(__dirname, 'test');

// ─────────────────────────────────────────────
//  ESTADO GLOBAL
// ─────────────────────────────────────────────
const state = {
  alertsEnabled:    false,   // /activar | /pausar
  scanRunning:      false,
  sessionAlerted:   false,   // para no spamear aviso de sesión expirada
};

// ─────────────────────────────────────────────
//  HTTP KEEP-ALIVE (Render anti-sleep)
// ─────────────────────────────────────────────
http.createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/plain' });
  res.end(`Vinted Bot Online | alerts:${state.alertsEnabled} | ${new Date().toISOString()}`);
}).listen(process.env.PORT || 3000, () => {
  console.log(`🌐 Health server :${process.env.PORT || 3000}`);
});

// ─────────────────────────────────────────────
//  TELEGRAM
// ─────────────────────────────────────────────
const TOKEN   = (process.env.TELEGRAM_TOKEN || '').trim();
const CHAT_ID = process.env.TELEGRAM_CHAT_ID;

let bot;
let botReady = false;

function initBot() {
  if (botReady) return;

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
      // Deploy solapado en Render — se resuelve solo en segundos, NO reiniciar
      console.warn('⚠️ Telegram 409: deploy solapado, ignorando...');
      return;
    }
    console.warn(`⚠️ Polling error: ${msg.slice(0, 120)}`);
  });

  registerCommands();
  botReady = true;
  console.log('🤖 Telegram bot listo');
}

/** Envía un mensaje al chat principal sin crashear si falla */
async function notify(text, opts = {}) {
  try {
    await bot.sendMessage(CHAT_ID, text, { parse_mode: 'HTML', ...opts });
  } catch (e) {
    console.error(`❌ notify error: ${e.message}`);
  }
}

async function notifyPhoto(url, caption) {
  try {
    await bot.sendPhoto(CHAT_ID, url, { caption, parse_mode: 'HTML' });
  } catch {
    await notify(caption);
  }
}

// ─────────────────────────────────────────────
//  MONGODB (NUEVA ESTRUCTURA)
// ─────────────────────────────────────────────
const itemSchema = new mongoose.Schema({
  vintedId:    { type: String, unique: true },
  country:     { type: String, default: "ES" },
  brand:       String,
  title:       String,
  price:       Number,
  size:        String,
  favs:        { type: Number, default: 0 }, // Antes favourites
  url:         String,
  condition:   { type: String, default: "No especificado" },
  imageUrl:    String,
  isSold:      { type: Boolean, default: false },
  notified:    { type: Boolean, default: false },
  hotNotified: { type: Boolean, default: false },
  scannedAt:   { type: Date, default: Date.now }, // Antes createdAt
});

// Comentado para que no se borren a los 7 días automáticamente y puedas ver todo en Charts
// itemSchema.index({ scannedAt: 1 }, { expireAfterSeconds: 604800 }); 

const Item = mongoose.models.Item || mongoose.model('Item', itemSchema);

async function connectDB() {
  try {
    await mongoose.connect(process.env.MONGO_URI, { serverSelectionTimeoutMS: 8000 });
    console.log('✅ MongoDB conectado');
  } catch (err) {
    console.error('❌ MongoDB:', err.message);
    setTimeout(connectDB, 15000);
  }
}
mongoose.connection.on('disconnected', () => {
  console.warn('⚠️ MongoDB desconectado, reconectando...');
  setTimeout(connectDB, 5000);
});

// ─────────────────────────────────────────────
//  SESIÓN VINTED
// ─────────────────────────────────────────────
const session = {
  cookie:       process.env.COOKIE_ES   || '',
  csrfToken:    process.env.CSRF_TOKEN  || '',
  refreshToken: process.env.REFRESH_TOKEN || '',
  accessToken:  '',
  tokenExpiry:  0,
  isRenewing:   false,
};

function getCookieVal(name) {
  const m = session.cookie.match(new RegExp(`(?:^|;\\s*)${name}=([^;]+)`));
  return m ? m[1] : null;
}

function setCookieVal(name, value) {
  const re = new RegExp(`${name}=[^;]+`);
  if (re.test(session.cookie)) {
    session.cookie = session.cookie.replace(re, `${name}=${value}`);
  } else {
    session.cookie += `; ${name}=${value}`;
  }
}

async function renewAccessToken() {
  if (session.isRenewing) return false;

  const rt = session.refreshToken || getCookieVal('refresh_token_web');
  if (!rt) {
    handleSessionExpired();
    return false;
  }

  session.isRenewing = true;
  console.log('🔄 Renovando access_token...');

  try {
    const res = await axios.post(
      'https://www.vinted.es/api/v2/tokens',
      { refresh_token: rt, grant_type: 'refresh_token' },
      {
        headers: {
          'User-Agent':       randomAgent(),
          'Accept':           'application/json, text/plain, */*',
          'Content-Type':     'application/json',
          'Referer':          'https://www.vinted.es/',
          'Cookie':           session.cookie,
          'X-Csrf-Token':     session.csrfToken,
          'X-Requested-With': 'XMLHttpRequest',
        },
        timeout: 15000,
      }
    );

    if (res.data?.access_token) {
      session.accessToken  = res.data.access_token;
      session.tokenExpiry  = Date.now() + ((res.data.expires_in || 7200) * 1000);
      session.sessionAlerted = false; // resetear alerta si se recupera
      state.sessionAlerted   = false;
      setCookieVal('access_token_web', session.accessToken);
      if (res.data.refresh_token) {
        session.refreshToken = res.data.refresh_token;
        setCookieVal('refresh_token_web', session.refreshToken);
      }
      console.log('✅ access_token renovado');
      session.isRenewing = false;
      return true;
    }
  } catch (err) {
    const status = err.response?.status;
    console.error(`❌ Error renovando token: ${status || err.message}`);
    if (status === 401 || status === 403) {
      handleSessionExpired();
    }
  }

  session.isRenewing = false;
  return false;
}

function handleSessionExpired() {
  if (state.sessionAlerted) return;
  state.sessionAlerted = true;
  console.error('🔴 Sesión expirada — requiere acción manual');
  notify(
    `🔴 <b>Sesión Vinted expirada</b>\n\n` +
    `El refresh_token ha caducado (~7 días de vida).\n\n` +
    `<b>Pasos para renovar:</b>\n` +
    `1. Abre vinted.es en Chrome\n` +
    `2. F12 → Network → cualquier request → header <code>cookie</code>\n` +
    `3. Copia todo el valor\n` +
    `4. Render → Environment → actualiza <code>COOKIE_ES</code>\n` +
    `5. Haz redeploy\n\n` +
    `El bot seguirá escaneando pero sin poder acceder a la API.`
  );
}

function tokenExpired() {
  return Date.now() > session.tokenExpiry - 5 * 60 * 1000;
}

async function ensureToken() {
  if (tokenExpired()) {
    await renewAccessToken();
  }
}

function buildHeaders() {
  return {
    'User-Agent':       randomAgent(),
    'Accept':           'application/json, text/plain, */*',
    'Accept-Language':  'es-ES,es;q=0.9',
    'Referer':          'https://www.vinted.es/catalog',
    'Cookie':           session.cookie,
    'X-Csrf-Token':     session.csrfToken,
    'X-Anon-Id':        getCookieVal('anon_id') || '',
    'X-Requested-With': 'XMLHttpRequest',
  };
}

// ─────────────────────────────────────────────
//  CARPETA TEST — logs diarios por fecha DD-MM
// ─────────────────────────────────────────────
function getTodayDir() {
  const now = new Date();
  const day = String(now.getDate()).padStart(2, '0');
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const label = `${day}-${month}`; // "31-03"
  
  const dir = path.join(TEST_DIR, label);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function logItemToFile(apiItem, brandKey) {
  try {
    const dir      = getTodayDir();
    const file     = path.join(dir, 'items.json');
    const existing = fs.existsSync(file)
      ? JSON.parse(fs.readFileSync(file, 'utf8'))
      : [];
      
    existing.push({
      vintedId:    String(apiItem.id),
      country:     "ES",
      brand:       brandKey,
      title:       apiItem.title,
      price:       apiItem.price?.amount,
      size:        apiItem.size_title,
      favs:        apiItem.favourite_count ?? 0,
      url:         `https://www.vinted.es${apiItem.path}`,
      condition:   apiItem.status || "Usado",
      imageUrl:    apiItem.photo?.url || null,
      isSold:      false,
      notified:    false,
      hotNotified: false,
      scannedAt:   new Date().toISOString()
    });
    
    fs.writeFileSync(file, JSON.stringify(existing, null, 2));
  } catch (e) {
    console.error('❌ logItemToFile:', e.message);
  }
}

/** Limpia carpetas de test con más de 30 días */
function cleanOldTestDirs() {
  try {
    if (!fs.existsSync(TEST_DIR)) return;
    const cutoff = Date.now() - 30 * 24 * 60 * 60 * 1000;
    for (const entry of fs.readdirSync(TEST_DIR)) {
      const full = path.join(TEST_DIR, entry);
      if (fs.statSync(full).isDirectory()) {
        const stats = fs.statSync(full);
        if (stats.mtimeMs < cutoff) { // Ahora evalúa por fecha de modificación
          fs.rmSync(full, { recursive: true });
          console.log(`🗑️ Carpeta test antigua eliminada: ${entry}`);
        }
      }
    }
  } catch (e) {
    console.error('❌ cleanOldTestDirs:', e.message);
  }
}

// ─────────────────────────────────────────────
//  LIMPIEZA INTELIGENTE MONGODB (Actualizado a favs y scannedAt)
// ─────────────────────────────────────────────
async function smartCleanup() {
  try {
    const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const result = await Item.deleteMany({
      scannedAt: { $lt: cutoff },
      favs:      { $lt: MIN_FAVOURITES },
    });
    if (result.deletedCount > 0) {
      console.log(`🧹 Limpieza: ${result.deletedCount} items sin demanda eliminados`);
    }
  } catch (err) {
    console.error('❌ smartCleanup:', err.message);
  }
}

async function refreshFavourites() {
  try {
    await ensureToken();
    const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const items  = await Item.find({ scannedAt: { $gt: cutoff } }).select('vintedId').lean();
    for (const item of items) {
      try {
        const res  = await axios.get(`https://www.vinted.es/api/v2/items/${item.vintedId}`, {
          headers: buildHeaders(), timeout: 8000,
        });
        const favsCount = res.data?.item?.favourite_count ?? 0;
        await Item.updateOne({ vintedId: item.vintedId }, { favs: favsCount });
        await sleep(400);
      } catch (_) {}
    }
    console.log(`🔁 Favoritos: ${items.length} items actualizados`);
  } catch (err) {
    console.error('❌ refreshFavourites:', err.message);
  }
}

// ─────────────────────────────────────────────
//  ESCANEO (Actualizado para la nueva BD)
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
        params, headers: buildHeaders(), timeout: 12000,
      });
      const items = res.data?.items || [];

      for (const apiItem of items) {
        const title = (apiItem.title || '').toLowerCase();
        if (NOT_SHOES_KEYWORDS.some(kw => title.includes(kw))) continue;

        // Guardar en fichero de test diario DD-MM
        logItemToFile(apiItem, brandKey);

        // Guardar en MongoDB si es nuevo
        const exists = await Item.findOne({ vintedId: String(apiItem.id) });
        if (!exists) {
          await Item.create({
            vintedId:    String(apiItem.id),
            country:     "ES",
            brand:       brandKey,
            title:       apiItem.title,
            price:       parseFloat(apiItem.price?.amount ?? 0),
            size:        apiItem.size_title,
            favs:        apiItem.favourite_count ?? 0,
            url:         `https://www.vinted.es${apiItem.path}`,
            condition:   apiItem.status || "No especificado",
            imageUrl:    apiItem.photo?.url || null,
            scannedAt:   new Date()
          });

          // Enviar a Telegram SOLO si las alertas están activadas
          if (state.alertsEnabled) {
            const size = apiItem.size_title ? `📏 ${apiItem.size_title}\n` : '';
            const favs = apiItem.favourite_count ? `❤️ ${apiItem.favourite_count} favs\n` : '';
            const text =
              `👟 <b>${brand.displayName}</b>\n` +
              `📌 ${apiItem.title}\n` +
              `💰 <b>${apiItem.price?.amount}€</b>\n` +
              `${size}${favs}` +
              `🔗 <a href="https://www.vinted.es${apiItem.path}">Ver en Vinted</a>`;

            if (apiItem.photo?.url) {
              await notifyPhoto(apiItem.photo.url, text);
            } else {
              await notify(text);
            }
          }
        }
      }

      await sleep(3000);

    } catch (e) {
      const status = e.response?.status;
      console.log(`❌ ${brandKey} (${term}): ${status || e.message}`);
      if (status === 401) {
        const ok = await renewAccessToken();
        if (!ok) return;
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
  if (state.scanRunning) {
    console.log('⏭️ Escaneo anterior aún en curso, saltando...');
    return;
  }
  state.scanRunning = true;
  console.log(`🔍 Escaneo [${new Date().toLocaleTimeString('es-ES')}] | alertas: ${state.alertsEnabled}`);
  try {
    for (const b of Object.keys(BRANDS)) {
      await scanBrand(b);
      await sleep(5000);
    }
  } finally {
    state.scanRunning = false;
  }
  console.log('✅ Escaneo finalizado');
}

// ─────────────────────────────────────────────
//  COMANDOS TELEGRAM (Todos restaurados)
// ─────────────────────────────────────────────
function registerCommands() {

  // ── AYUDA ─────────────────────────────────
  bot.onText(/\/start|\/ayuda|\/help/, (msg) => {
    bot.sendMessage(msg.chat.id,
      `👟 <b>Vinted Shoe Spy v5.3</b>\n\n` +
      `<b>Control de alertas:</b>\n` +
      `▶️ /activar — Empezar a recibir zapatos\n` +
      `⏸️ /pausar — Dejar de recibir zapatos\n\n` +
      `<b>Control de escaneo:</b>\n` +
      `🔎 /scan — Forzar escaneo ahora\n` +
      `⏹️ /detener — Pausar escaneos automáticos\n` +
      `▶️ /reanudar — Reanudar escaneos automáticos\n\n` +
      `<b>Filtros de precio:</b>\n` +
      `💰 /setmin &lt;€&gt; — Precio mínimo\n` +
      `💰 /setmax &lt;€&gt; — Precio máximo\n\n` +
      `<b>Info y mantenimiento:</b>\n` +
      `⚙️ /status — Estado general\n` +
      `🔐 /session — Estado de sesión Vinted\n` +
      `🔄 /renew — Renovar access_token\n` +
      `🧹 /cleanup — Limpiar DB ahora\n` +
      `📁 /hoy — Items encontrados hoy\n` +
      `📅 /dias — Días con datos guardados`,
      { parse_mode: 'HTML' }
    );
  });

  // ── CONTROL ALERTAS ───────────────────────
  bot.onText(/\/activar/, (msg) => {
    state.alertsEnabled = true;
    bot.sendMessage(msg.chat.id, `▶️ <b>Alertas activadas</b>\nRecibirás notificaciones de nuevos zapatos.`, { parse_mode: 'HTML' });
  });

  bot.onText(/\/pausar/, (msg) => {
    state.alertsEnabled = false;
    bot.sendMessage(msg.chat.id, `⏸️ <b>Alertas pausadas</b>\nEl bot sigue escaneando pero no te enviará zapatos.\nUsa /activar para reanudar.`, { parse_mode: 'HTML' });
  });

  // ── CONTROL ESCANEO ───────────────────────
  let scanInterval = null;

  bot.onText(/\/detener/, (msg) => {
    if (scanInterval) { clearInterval(scanInterval); scanInterval = null; }
    bot.sendMessage(msg.chat.id, `⏹️ <b>Escaneos automáticos detenidos</b>\nUsa /reanudar para volver a activarlos.\n/scan sigue funcionando manualmente.`, { parse_mode: 'HTML' });
  });

  bot.onText(/\/reanudar/, (msg) => {
    if (!scanInterval) { scanInterval = setInterval(runFullScan, SCAN_INTERVAL); }
    bot.sendMessage(msg.chat.id, `▶️ <b>Escaneos automáticos reanudados</b>\nCada 12 minutos.`, { parse_mode: 'HTML' });
  });

  bot.onText(/\/scan/, (msg) => {
    bot.sendMessage(msg.chat.id, '🔎 Iniciando escaneo manual...');
    runFullScan();
  });

  // ── FILTROS PRECIO ────────────────────────
  bot.onText(/\/setmin (\d+(?:\.\d+)?)/, (msg, match) => {
    PRICE_FILTERS.min = parseFloat(match[1]);
    bot.sendMessage(msg.chat.id, `✅ Precio mínimo: <b>${match[1]}€</b>`, { parse_mode: 'HTML' });
  });

  bot.onText(/\/setmax (\d+(?:\.\d+)?)/, (msg, match) => {
    PRICE_FILTERS.max = parseFloat(match[1]);
    bot.sendMessage(msg.chat.id, `✅ Precio máximo: <b>${match[1]}€</b>`, { parse_mode: 'HTML' });
  });

  bot.onText(/\/sinlimite/, (msg) => {
    PRICE_FILTERS.min = null;
    PRICE_FILTERS.max = null;
    bot.sendMessage(msg.chat.id, `✅ Filtros de precio eliminados`, { parse_mode: 'HTML' });
  });

  // ── STATUS ────────────────────────────────
  bot.onText(/\/status/, async (msg) => {
    const total  = await Item.countDocuments();
    const hoy    = await Item.countDocuments({ scannedAt: { $gt: new Date(Date.now() - 86400000) } });
    const min    = PRICE_FILTERS.min ?? 'sin límite';
    const max    = PRICE_FILTERS.max ?? 'sin límite';
    bot.sendMessage(msg.chat.id,
      `⚙️ <b>Estado del bot:</b>\n` +
      `🔔 Alertas: ${state.alertsEnabled ? '▶️ activas' : '⏸️ pausadas'}\n` +
      `🔍 Escaneando: ${state.scanRunning ? '✅ sí' : '⏹️ no'}\n` +
      `💰 Precio: ${min}€ – ${max}€\n` +
      `🗄️ Items en DB: ${total} (${hoy} hoy)\n` +
      `🧹 Limpieza: &lt;${MIN_FAVOURITES} favs tras 24h`,
      { parse_mode: 'HTML' }
    );
  });

  // ── SESIÓN ────────────────────────────────
  bot.onText(/\/session/, (msg) => {
    const anonId = getCookieVal('anon_id');
    const ttl    = session.tokenExpiry
      ? Math.max(0, Math.round((session.tokenExpiry - Date.now()) / 60000))
      : null;
    bot.sendMessage(msg.chat.id,
      `🔐 <b>Sesión Vinted:</b>\n` +
      `anon_id: <code>${anonId ? anonId.slice(0, 12) + '...' : 'no encontrado'}</code>\n` +
      `access_token: ${session.accessToken ? '✅' : '❌'}\n` +
      `Expira en: ${ttl !== null ? ttl + ' min' : '?'}\n` +
      `Cookie base: ${session.cookie ? '✅' : '❌ vacía'}`,
      { parse_mode: 'HTML' }
    );
  });

  bot.onText(/\/renew/, async (msg) => {
    bot.sendMessage(msg.chat.id, '🔄 Renovando access_token...');
    session.tokenExpiry  = 0;
    state.sessionAlerted = false; // permitir nuevo intento
    const ok = await renewAccessToken();
    bot.sendMessage(msg.chat.id,
      ok ? `✅ Token renovado correctamente` : `❌ No se pudo renovar. ¿Expiró el refresh_token?`,
      { parse_mode: 'HTML' }
    );
  });

  // ── LIMPIEZA DB ───────────────────────────
  bot.onText(/\/cleanup/, async (msg) => {
    bot.sendMessage(msg.chat.id, '🧹 Limpiando...');
    await refreshFavourites();
    await smartCleanup();
    const total = await Item.countDocuments();
    bot.sendMessage(msg.chat.id, `✅ Limpieza completada\nItems en DB: <b>${total}</b>`, { parse_mode: 'HTML' });
  });

  // ── DATOS HOY ─────────────────────────────
  bot.onText(/\/hoy/, (msg) => {
    try {
      const dir  = getTodayDir();
      const file = path.join(dir, 'items.json');
      if (!fs.existsSync(file)) {
        bot.sendMessage(msg.chat.id, '📁 Aún no hay items guardados hoy.');
        return;
      }
      const items = JSON.parse(fs.readFileSync(file, 'utf8'));
      const byBrand = {};
      for (const it of items) {
        byBrand[it.brand] = (byBrand[it.brand] || 0) + 1;
      }
      const lines = Object.entries(byBrand)
        .sort((a, b) => b[1] - a[1])
        .map(([b, n]) => `  • ${b}: ${n}`)
        .join('\n');
      bot.sendMessage(msg.chat.id,
        `📁 <b>Items encontrados hoy (${new Date().toISOString().slice(0, 10)}):</b>\n` +
        `Total: <b>${items.length}</b>\n\n${lines}`,
        { parse_mode: 'HTML' }
      );
    } catch (e) {
      bot.sendMessage(msg.chat.id, `❌ Error leyendo datos: ${e.message}`);
    }
  });

  // ── DÍAS DISPONIBLES (Actualizado para carpetas DD-MM) ──
  bot.onText(/\/dias/, (msg) => {
    try {
      if (!fs.existsSync(TEST_DIR)) {
        bot.sendMessage(msg.chat.id, '📅 No hay datos guardados aún.');
        return;
      }
      const dirs = fs.readdirSync(TEST_DIR)
        .filter(d => /^\d{2}-\d{2}$/.test(d)) // Ahora busca formato DD-MM
        .sort()
        .reverse()
        .slice(0, 14);

      if (!dirs.length) {
        bot.sendMessage(msg.chat.id, '📅 No hay carpetas de datos.');
        return;
      }

      const lines = dirs.map(d => {
        const f = path.join(TEST_DIR, d, 'items.json');
        const n = fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')).length : 0;
        return `  📅 ${d}: ${n} items`;
      }).join('\n');

      bot.sendMessage(msg.chat.id, `📅 <b>Datos por día (últimos 14):</b>\n${lines}`, { parse_mode: 'HTML' });
    } catch (e) {
      bot.sendMessage(msg.chat.id, `❌ Error: ${e.message}`);
    }
  });
}

// ─────────────────────────────────────────────
//  ARRANQUE
// ─────────────────────────────────────────────
async function main() {
  if (!fs.existsSync(TEST_DIR)) fs.mkdirSync(TEST_DIR, { recursive: true });

  await connectDB();
  initBot();

  if (!session.refreshToken) {
    session.refreshToken = getCookieVal('refresh_token_web') || '';
  }
  const initAccess = getCookieVal('access_token_web');
  if (initAccess) {
    session.accessToken = initAccess;
    session.tokenExpiry = Date.now() + 90 * 60 * 1000;
  }

  await renewAccessToken();

  setInterval(runFullScan, SCAN_INTERVAL);
  setInterval(() => { session.tokenExpiry = 0; }, 90 * 60 * 1000);
  
  setInterval(async () => {
    await refreshFavourites();
    await smartCleanup();
  }, CLEANUP_INTERVAL);

  setInterval(cleanOldTestDirs, 24 * 60 * 60 * 1000);

  await notify(
    `🚀 <b>Bot arrancado</b>\n` +
    `Alertas: ⏸️ pausadas (usa /activar para recibir zapatos)\n` +
    `Escaneo: cada 12 min\n` +
    `Usa /ayuda para ver todos los comandos`
  );

  await runFullScan();
}

main().catch(err => {
  console.error('💥 Error fatal:', err.message);
  process.exit(1);
});
