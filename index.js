'use strict';

require('dotenv').config();
const axios = require('axios');
const mongoose = require('mongoose');
const TelegramBot = require('node-telegram-bot-api');
const http = require('http');
let { BRANDS, COUNTRIES, CATALOG_IDS, NOT_SHOES_KEYWORDS, PRICE_FILTERS } = require('./config');

// --- CONFIGURACIÓN DE IDENTIDAD ---
const AGENTS = [
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36'
];

// Servidor para Render (evita que el servicio se duerma)
http.createServer((req, res) => { res.end('Vinted Bot Online'); }).listen(process.env.PORT || 3000);

// Inicializar Telegram
const TOKEN = (process.env.TELEGRAM_TOKEN || '').trim();
const CHAT_ID = process.env.TELEGRAM_CHAT_ID;
const bot = new TelegramBot(TOKEN, { polling: true });

// Conexión a Base de Datos
mongoose.connect(process.env.MONGO_URI)
  .then(() => console.log('✅ MongoDB Conectado'))
  .catch(err => console.error('❌ Error MongoDB:', err.message));

const Item = mongoose.model('Item', new mongoose.Schema({
  vintedId: { type: String, unique: true },
  title: String,
  price: Number,
  url: String,
  brand: String,
  createdAt: { type: Date, default: Date.now, expires: 604800 } // Auto-borrar tras 7 días
}));

// --- COMANDOS DE TELEGRAM ---

bot.onText(/\/start/, (msg) => {
  const welcome = `👟 <b>Vinted Shoe Spy v4.5</b>\n\nUsa /status para ver filtros o /scan para forzar búsqueda.`;
  bot.sendMessage(msg.chat.id, welcome, { parse_mode: 'HTML' });
});

bot.onText(/\/status/, (msg) => {
  const status = `⚙️ <b>Configuración:</b>\n💰 Rango: ${PRICE_FILTERS.min}€ - ${PRICE_FILTERS.max}€\n👟 Modo: Solo Calzado\n🚫 Filtro ropa: Activo`;
  bot.sendMessage(msg.chat.id, status, { parse_mode: 'HTML' });
});

bot.onText(/\/setmin (\d+)/, (msg, match) => {
  PRICE_FILTERS.min = parseInt(match[1]);
  bot.sendMessage(msg.chat.id, `✅ Mínimo actualizado a ${match[1]}€`);
});

bot.onText(/\/setmax (\d+)/, (msg, match) => {
  PRICE_FILTERS.max = parseInt(match[1]);
  bot.sendMessage(msg.chat.id, `✅ Máximo actualizado a ${match[1]}€`);
});

bot.onText(/\/scan/, (msg) => {
  bot.sendMessage(msg.chat.id, "🔎 Escaneando marcas ahora...");
  runFullScan();
});

// --- LÓGICA DE ESCANEO ---

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function scanBrand(brandKey) {
  const brand = BRANDS[brandKey];
  const country = COUNTRIES.ES;
  
  // Usar cookie manual de Render si existe, si no intentar obtener una
  const cookie = process.env.COOKIE_ES; 
  
  if (!cookie) {
    console.log(`⚠️ Advertencia: No hay COOKIE_ES configurada en Render.`);
  }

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
          'Cookie': cookie || '',
          'Accept': 'application/json, text/plain, */*',
          'Referer': `https://www.${country.domain}/catalog`
        },
        timeout: 10000
      });

      const items = res.data.items || [];

      for (const apiItem of items) {
        const title = apiItem.title.toLowerCase();
        
        // FILTRO: Ignorar si contiene palabras de ropa
        if (NOT_SHOES_KEYWORDS.some(kw => title.includes(kw))) continue;

        const exists = await Item.findOne({ vintedId: String(apiItem.id) });
        if (!exists) {
          await Item.create({
            vintedId: String(apiItem.id),
            title: apiItem.title,
            price: apiItem.price.amount,
            url: `https://www.vinted.es${apiItem.path}`,
            brand: brandKey
          });

          const alert = `👟 <b>${brandKey}</b>\n📌 ${apiItem.title}\n💰 <b>${apiItem.price.amount}€</b>\n📏 Talla: ${apiItem.size_title}\n🔗 <a href="https://www.vinted.es${apiItem.path}">VER ZAPATO</a>`;
          
          if (apiItem.photo?.url) {
            await bot.sendPhoto(CHAT_ID, apiItem.photo.url, { caption: alert, parse_mode: 'HTML' });
          } else {
            await bot.sendMessage(CHAT_ID, alert, { parse_mode: 'HTML' });
          }
        }
      }
      await sleep(3000); // Espera entre términos
    } catch (e) {
      console.log(`❌ Error ${brandKey}: ${e.response?.status || e.message}`);
    }
  }
}

async function runFullScan() {
  for (const b of Object.keys(BRANDS)) {
    await scanBrand(b);
    await sleep(5000); // Espera entre marcas para evitar bloqueos
  }
}

// Escaneo cada 12 minutos
setInterval(runFullScan, 12 * 60 * 1000);
runFullScan();
