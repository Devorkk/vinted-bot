'use strict';

require('dotenv').config();
const axios = require('axios');
const mongoose = require('mongoose');
const TelegramBot = require('node-telegram-bot-api');
const http = require('http');
let { BRANDS, COUNTRIES, CATALOG_IDS, NOT_SHOES_KEYWORDS, PRICE_FILTERS } = require('./config');

// Servidor básico para Render
http.createServer((req, res) => { res.end('Bot Running'); }).listen(process.env.PORT || 3000);

const bot = new TelegramBot(process.env.TELEGRAM_TOKEN, { polling: true });
const CHAT_ID = process.env.TELEGRAM_CHAT_ID;

mongoose.connect(process.env.MONGO_URI);

const Item = mongoose.model('Item', new mongoose.Schema({
  vintedId: { type: String, unique: true },
  title: String,
  price: Number,
  url: String,
  brand: String,
  imageUrl: String,
  createdAt: { type: Date, default: Date.now }
}));

// ─── COMANDOS DE TELEGRAM ─────────────────────────────────────────────────────

// /start - Bienvenida y Menú
bot.onText(/\/start/, (msg) => {
  const menu = `
👟 <b>Vinted Shoe Bot v4.1</b>
Solo detectando calzado.

<b>Comandos disponibles:</b>
/status - Ver estado del bot y filtros actuales.
/scan - Forzar un escaneo de todas las marcas ahora.
/setmin [valor] - Cambiar precio mínimo (ej: /setmin 20).
/setmax [valor] - Cambiar precio máximo (ej: /setmax 150).
/stats - Ver cuántos zapatos se han detectado hoy.
  `;
  bot.sendMessage(msg.chat.id, menu, { parse_mode: 'HTML' });
});

// /status - Ver configuración actual
bot.onText(/\/status/, (msg) => {
  const status = `
⚙️ <b>Configuración Actual:</b>
💰 Min: ${PRICE_FILTERS.min}€
💰 Max: ${PRICE_FILTERS.max}€
👟 Categorías: Solo Calzado (Hombre/Mujer)
🚫 Filtro de ropa: Activado
  `;
  bot.sendMessage(msg.chat.id, status, { parse_mode: 'HTML' });
});

// /setmin - Cambiar precio mínimo en caliente
bot.onText(/\/setmin (\d+)/, (msg, match) => {
  PRICE_FILTERS.min = parseInt(match[1]);
  bot.sendMessage(msg.chat.id, `✅ Precio mínimo actualizado a <b>${match[1]}€</b>`, { parse_mode: 'HTML' });
});

// /setmax - Cambiar precio máximo en caliente
bot.onText(/\/setmax (\d+)/, (msg, match) => {
  PRICE_FILTERS.max = parseInt(match[1]);
  bot.sendMessage(msg.chat.id, `✅ Precio máximo actualizado a <b>${match[1]}€</b>`, { parse_mode: 'HTML' });
});

// /scan - Forzar escaneo manual
bot.onText(/\/scan/, async (msg) => {
  bot.sendMessage(msg.chat.id, "🔎 Iniciando escaneo forzado de calzado...");
  await runFullScan();
});

// ─── LÓGICA DE ESCANEO (FILTRADO DE ZAPATOS) ──────────────────────────────────

async function scanBrand(brandKey) {
  const brand = BRANDS[brandKey];
  const country = COUNTRIES.ES;
  
  for (const term of brand.searchTerms) {
    try {
      const url = `https://www.${country.domain}/api/v2/catalog/items`;
      const params = {
        per_page: 50,
        catalog_ids: CATALOG_IDS.shoes.join(','),
        color_ids: '',
        brand_ids: '',
        search_text: term,
        order: 'newest_first',
        price_from: PRICE_FILTERS.min,
        price_to: PRICE_FILTERS.max
      };

      const res = await axios.get(url, { params, headers: { 'User-Agent': 'Mozilla/5.0' } });
      const items = res.data.items || [];

      for (const apiItem of items) {
        const title = apiItem.title.toLowerCase();
        
        // FILTRO DE SEGURIDAD: Solo zapatos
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

          // Enviar alerta a Telegram
          const alert = `
👟 <b>${brandKey} - ¡NUEVO CALZADO!</b>
📌 ${apiItem.title}
💰 <b>${apiItem.price.amount}€</b>
📏 Talla: ${apiItem.size_title}
🔗 <a href="https://www.vinted.es${apiItem.path}">VER EN VINTED</a>
          `;
          bot.sendPhoto(CHAT_ID, apiItem.photo?.url, { caption: alert, parse_mode: 'HTML' });
        }
      }
      await new Promise(r => setTimeout(r, 3000)); // Delay anti-ban
    } catch (e) { console.log(`Error escaneando ${brandKey}: ${e.message}`); }
  }
}

async function runFullScan() {
  for (const b of Object.keys(BRANDS)) {
    await scanBrand(b);
  }
}

// Escaneo automático cada 10 minutos
setInterval(runFullScan, 10 * 60 * 1000);
