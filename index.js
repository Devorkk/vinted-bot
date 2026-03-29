'use strict';

require('dotenv').config();
const axios = require('axios');
const mongoose = require('mongoose');
const TelegramBot = require('node-telegram-bot-api');
const http = require('http');
let { BRANDS, COUNTRIES, CATALOG_IDS, NOT_SHOES_KEYWORDS, PRICE_FILTERS } = require('./config');

// ─── CONFIGURACIÓN DE IDENTIDAD (ANTI-403) ────────────────────────────────────
const AGENTS = [
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:123.0) Gecko/20100101 Firefox/123.0'
];

// Servidor para Render
http.createServer((req, res) => { res.end('Bot Running'); }).listen(process.env.PORT || 3000);

// Limpieza de Token para evitar error 401
const TOKEN = (process.env.TELEGRAM_TOKEN || '').trim();
const CHAT_ID = process.env.TELEGRAM_CHAT_ID;
const bot = new TelegramBot(TOKEN, { polling: true });

mongoose.connect(process.env.MONGO_URI)
  .then(() => console.log('✅ MongoDB Conectado'))
  .catch(err => console.error('❌ Error MongoDB:', err.message));

const Item = mongoose.model('Item', new mongoose.Schema({
  vintedId: { type: String, unique: true },
  title: String,
  price: Number,
  url: String,
  brand: String,
  imageUrl: String,
  createdAt: { type: Date, default: Date.now }
}));

// ─── UTILIDADES ───────────────────────────────────────────────────────────────

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function getFreshCookie(domain) {
  try {
    const res = await axios.get(`https://www.${domain}`, { 
      headers: { 'User-Agent': AGENTS[0] },
      timeout: 10000 
    });
    const cookies = res.headers['set-cookie'];
    return cookies ? cookies.map(c => c.split(';')[0]).join('; ') : null;
  } catch (e) {
    console.log(`⚠️ Error obteniendo cookie: ${e.message}`);
    return null;
  }
}

// ─── COMANDOS ─────────────────────────────────────────────────────────────────

bot.onText(/\/start/, (msg) => {
  bot.sendMessage(msg.chat.id, "👟 <b>Bot de Zapatos Activo</b>\nUsa /status para ver filtros.", { parse_mode: 'HTML' });
});

bot.onText(/\/status/, (msg) => {
  bot.sendMessage(msg.chat.id, `⚙️ <b>Estado:</b>\n💰 Rango: ${PRICE_FILTERS.min}€ - ${PRICE_FILTERS.max}€\n👟 Solo calzado: Activado\n🚫 Filtro ropa: Activado`, { parse_mode: 'HTML' });
});

bot.onText(/\/setmin (\d+)/, (msg, match) => {
  PRICE_FILTERS.min = parseInt(match[1]);
  bot.sendMessage(msg.chat.id, `✅ Precio mínimo: ${match[1]}€`);
});

bot.onText(/\/setmax (\d+)/, (msg, match) => {
  PRICE_FILTERS.max = parseInt(match[1]);
  bot.sendMessage(msg.chat.id, `✅ Precio máximo: ${match[1]}€`);
});

bot.onText(/\/scan/, async (msg) => {
  bot.sendMessage(msg.chat.id, "🔎 Escaneando ahora mismo...");
  runFullScan();
});

// ─── LÓGICA DE ESCANEO MEJORADA ───────────────────────────────────────────────

async function scanBrand(brandKey) {
  const brand = BRANDS[brandKey];
  const country = COUNTRIES.ES;
  
  // 1. Obtener sesión fresca para evitar el 403
  const cookie = await getFreshCookie(country.domain);
  if (!cookie) return;

  for (const term of brand.searchTerms) {
    try {
      const url = `https://www.${country.domain}/api/v2/catalog/items`;
      const params = {
        per_page: 30,
        catalog_ids: CATALOG_IDS.shoes.join(','),
        search_text: term,
        order: 'newest_first',
        price_from: PRICE_FILTERS.min,
        price_to: PRICE_FILTERS.max
      };

      const res = await axios.get(url, { 
        params, 
        headers: { 
          'User-Agent': AGENTS[Math.floor(Math.random() * AGENTS.length)],
          'Cookie': cookie,
          'Accept': 'application/json, text/plain, */*',
          'Referer': `https://www.${country.domain}/catalog`
        },
        timeout: 15000
      });

      const items = res.data.items || [];

      for (const apiItem of items) {
        const title = apiItem.title.toLowerCase();
        
        // FILTRO DE SEGURIDAD: Solo zapatos (ignorar si es ropa)
        const isClothing = NOT_SHOES_KEYWORDS.some(kw => title.includes(kw));
        if (isClothing) continue;

        const exists = await Item.findOne({ vintedId: String(apiItem.id) });
        if (!exists) {
          await Item.create({
            vintedId: String(apiItem.id),
            title: apiItem.title,
            price: parseFloat(apiItem.price.amount),
            url: `https://www.vinted.es${apiItem.path}`,
            brand: brandKey,
            imageUrl: apiItem.photo?.url
          });

          const alert = `👟 <b>${brandKey}</b>\n📌 ${apiItem.title}\n💰 <b>${apiItem.price.amount}€</b>\n📏 Talla: ${apiItem.size_title}\n🔗 <a href="https://www.vinted.es${apiItem.path}">COMPRAR</a>`;
          
          if (apiItem.photo?.url) {
            await bot.sendPhoto(CHAT_ID, apiItem.photo.url, { caption: alert, parse_mode: 'HTML' });
          } else {
            await bot.sendMessage(CHAT_ID, alert, { parse_mode: 'HTML', disable_web_page_preview: false });
          }
        }
      }
      await sleep(4000); // Espera entre términos de búsqueda
    } catch (e) {
      if (e.response?.status === 403) console.log(`🚫 403 en ${brandKey} (IP bloqueada temporalmente)`);
      else console.log(`❌ Error en ${brandKey}: ${e.message}`);
    }
  }
}

async function runFullScan() {
  console.log('🚀 Iniciando escaneo completo...');
  for (const b of Object.keys(BRANDS)) {
    await scanBrand(b);
    await sleep(6000); // Espera generosa entre marcas para evitar baneos
  }
}

// Escaneo automático cada 12 minutos (más seguro para evitar 403)
setInterval(runFullScan, 12 * 60 * 1000);

// Ejecución inicial al arrancar
runFullScan();
