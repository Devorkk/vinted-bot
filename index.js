'use strict';

require('dotenv').config();
const axios = require('axios');
const mongoose = require('mongoose');
const TelegramBot = require('node-telegram-bot-api');
const { BRANDS, COUNTRIES, CATALOG_IDS, getActiveBrands } = require('./config');

const bot = new TelegramBot(process.env.TELEGRAM_TOKEN, { polling: true });
const CHAT_ID = process.env.TELEGRAM_CHAT_ID;

// --- FILTROS DE CATEGORÍA ---
const BANNED = ['camiseta', 'sudadera', 'bolso', 't-shirt', 'maillot', 'pull', 'sweat', 'sac', 'maglia', 'shirt', 'hoodie', 'jacket', 'pants', 'hose', 'guantes', 'gloves', 'gants'];
const YES = ['sneakers', 'shoes', 'chaussures', 'scarpe', 'zapatillas', 'zapatos', 'baskets', 'schuhe', 'boots', 'botas', 'tenis', 'ugg'];

function isShoe(title) {
  if (!title) return false;
  const lower = title.toLowerCase();
  if (BANNED.some(word => lower.includes(word))) return false;
  return YES.some(word => lower.includes(word)) || title.length > 25;
}

// --- MODELO DE DATOS ---
const ItemSchema = new mongoose.Schema({
  vintedId: { type: String, unique: true },
  title: String,
  price: Number,
  url: String,
  country: String,
  scannedAt: { type: Date, default: Date.now },
  isSold: { type: Boolean, default: false }
});
const Item = mongoose.model('Item', ItemSchema);

// --- COMANDO /list ---
bot.onText(/\/list/, async (msg) => {
  if (String(msg.chat.id) !== String(CHAT_ID)) return;

  const last24h = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const soldItems = await Item.find({ 
    isSold: true, 
    scannedAt: { $gt: last24h } 
  }).sort({ scannedAt: -1 }).limit(20);

  if (soldItems.length === 0) {
    return bot.sendMessage(CHAT_ID, "No hay ventas detectadas en las últimas 24h.");
  }

  let response = "✅ <b>VENDIDOS EN LAS ÚLTIMAS 24H:</b>\n\n";
  soldItems.forEach(item => {
    const hours = (Math.abs(new Date() - item.scannedAt) / 36e5).toFixed(1);
    response += `• ${item.price}€ | Hace ${hours}h | <a href="${item.url}">${item.title.substring(0, 20)}...</a>\n`;
  });

  bot.sendMessage(CHAT_ID, response, { parse_mode: "HTML", disable_web_page_preview: true });
});

// --- ESCANEO DE PRODUCTOS ---
async function scan() {
  const brands = getActiveBrands();
  const activeCountries = Object.keys(COUNTRIES).filter(c => COUNTRIES[c].active);

  for (const code of activeCountries) {
    const { domain } = COUNTRIES[code];
    for (const brand of brands) {
      for (const term of BRANDS[brand].searchTerms) {
        try {
          const url = `https://www.${domain}/api/v2/catalog/items?search_text=${encodeURIComponent(term)}&catalog_ids=${CATALOG_IDS.shoes.join(',')}&order=newest_first`;
          const res = await axios.get(url, { headers: { 'User-Agent': 'Mozilla/5.0' } });

          if (res.data.items) {
            for (const apiItem of res.data.items) {
              if (isShoe(apiItem.title)) {
                await Item.findOneAndUpdate(
                  { vintedId: String(apiItem.id) },
                  { 
                    $setOnInsert: { 
                      title: apiItem.title, 
                      price: apiItem.price.amount, 
                      url: `https://www.${domain}${apiItem.path}`,
                      country: code,
                      scannedAt: new Date() 
                    } 
                  },
                  { upsert: true }
                );
              }
            }
          }
        } catch (e) { console.log(`Error escaneando ${term} en ${code}`); }
        await new Promise(r => setTimeout(r, 4000));
      }
    }
  }
}

// --- COMPROBACIÓN ESTRICTA DE VENTAS ---
async function check() {
  const last24h = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const pendingItems = await Item.find({ 
    isSold: false, 
    scannedAt: { $gt: last24h } 
  }).limit(40);

  for (const item of pendingItems) {
    try {
      const { domain } = COUNTRIES[item.country];
      const res = await axios.get(`https://www.${domain}/api/v2/items/${item.vintedId}`, { 
        headers: { 'User-Agent': 'Mozilla/5.0' },
        timeout: 5000 
      });

      const data = res.data?.item;
      // Lógica basada en tu HAR: si is_sold es true o no es visible, está vendido
      if (data && (data.is_sold || data.status_id >= 2 || !data.is_visible)) {
        item.isSold = true;
        await item.save();
        console.log(`Vendido detectado: ${item.title}`);
      }
    } catch (e) {
      if (e.response && e.response.status === 404) {
        item.isSold = true;
        await item.save();
      }
    }
    await new Promise(r => setTimeout(r, 2500));
  }
}

// --- ARRANQUE ---
mongoose.connect(process.env.MONGO_URI).then(() => {
  console.log("Bot conectado y listo.");
  setInterval(scan, 15 * 60 * 1000); // Escaneo cada 15 min
  setInterval(check, 10 * 60 * 1000); // Comprobación cada 10 min
  scan();
  check();
});
