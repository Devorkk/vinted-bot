'use strict';

require('dotenv').config();
const axios = require('axios');
const mongoose = require('mongoose');
const TelegramBot = require('node-telegram-bot-api');
const http = require('http'); 
const { BRANDS, COUNTRIES, CATALOG_IDS, getActiveBrands } = require('./config');

// ─── SERVIDOR PARA RENDER (SOLUCIONA EL ERROR DE PORT) ───
const PORT = process.env.PORT || 3000;
http.createServer((req, res) => {
  res.writeHead(200);
  res.end('Vinted Spy Running');
}).listen(PORT, () => console.log(`Servidor en puerto ${PORT}`));

// ─── CONFIGURACIÓN BOT ───
const bot = new TelegramBot(process.env.TELEGRAM_TOKEN, { polling: true });
const CHAT_ID = process.env.TELEGRAM_CHAT_ID;

// Filtros para asegurar que no entre ropa o accesorios
const BANNED = ['camiseta', 'sudadera', 'bolso', 't-shirt', 'maillot', 'pull', 'sweat', 'sac', 'maglia', 'shirt', 'hoodie', 'jacket', 'pants', 'hose', 'guantes', 'gloves', 'gants', 'gorra', 'cap'];
const YES = ['sneakers', 'shoes', 'chaussures', 'scarpe', 'zapatillas', 'zapatos', 'baskets', 'schuhe', 'boots', 'botas', 'tenis', 'ugg', 'clogs', 'sabots'];

function isShoe(title) {
  if (!title) return false;
  const lower = title.toLowerCase();
  if (BANNED.some(word => lower.includes(word))) return false;
  return YES.some(word => lower.includes(word)) || title.length > 25;
}

// ─── MODELO DE DATOS ───
const Item = mongoose.model('Item', new mongoose.Schema({
  vintedId: { type: String, unique: true },
  title: String,
  price: Number,
  url: String,
  country: String,
  scannedAt: { type: Date, default: Date.now },
  isSold: { type: Boolean, default: false }
}));

// ─── COMANDO /list ───
bot.onText(/\/list/, async (msg) => {
  if (String(msg.chat.id) !== String(CHAT_ID)) return;
  const last24h = new Date(Date.now() - 24 * 60 * 60 * 1000);
  
  const items = await Item.find({ 
    isSold: true, 
    scannedAt: { $gt: last24h } 
  }).sort({ scannedAt: -1 }).limit(20);

  if (items.length === 0) return bot.sendMessage(CHAT_ID, "No hay ventas rápidas registradas hoy.");

  let text = "✅ <b>VENTAS DETECTADAS (Últimas 24h):</b>\n\n";
  items.forEach(i => {
    const h = (Math.abs(new Date() - i.scannedAt) / 36e5).toFixed(1);
    text += `• ${i.price}€ | ${h}h | <a href="${i.url}">${i.title.substring(0,25)}...</a>\n`;
  });
  bot.sendMessage(CHAT_ID, text, { parse_mode: "HTML", disable_web_page_preview: true });
});

// ─── ESCANEO (CON HEADERS REALISTAS) ───
async function scan() {
  const activeCountries = Object.keys(COUNTRIES).filter(c => COUNTRIES[c].active);
  for (const code of activeCountries) {
    const { domain, lang } = COUNTRIES[code];
    const brands = getActiveBrands();

    for (const brand of brands) {
      for (const term of BRANDS[brand].searchTerms) {
        try {
          const url = `https://www.${domain}/api/v2/catalog/items?search_text=${encodeURIComponent(term)}&catalog_ids=${CATALOG_IDS.shoes.join(',')}&order=newest_first`;
          
          const res = await axios.get(url, { 
            headers: { 
              'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
              'Accept-Language': lang,
              'Accept': 'application/json, text/plain, */*'
            } 
          });

          if (res.data.items) {
            for (const item of res.data.items) {
              if (isShoe(item.title)) {
                await Item.findOneAndUpdate(
                  { vintedId: String(item.id) },
                  { $setOnInsert: { 
                      title: item.title, 
                      price: item.price.amount, 
                      url: `https://www.${domain}${item.path}`, 
                      country: code, 
                      scannedAt: new Date() 
                  }},
                  { upsert: true }
                );
              }
            }
          }
        } catch (e) {
          console.log(`[!] Error en ${code} (${term}): ${e.message}`);
        }
        // Delay para evitar bloqueos
        await new Promise(r => setTimeout(r, 5000));
      }
    }
  }
}

// ─── COMPROBACIÓN DE VENTA REAL (is_sold / status_id) ───
async function check() {
  const last24h = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const items = await Item.find({ isSold: false, scannedAt: { $gt: last24h } }).limit(40);

  for (const item of items) {
    try {
      const res = await axios.get(`https://www.${COUNTRIES[item.country].domain}/api/v2/items/${item.vintedId}`, { 
        headers: { 'User-Agent': 'Mozilla/5.0' } 
      });
      const a = res.data?.item;
      // Detección basada en tu HAR (UGG vendidas)
      if (a && (a.is_sold || a.status_id >= 2 || !a.is_visible)) {
        item.isSold = true;
        await item.save();
      }
    } catch (e) {
      if (e.response && e.response.status === 404) {
        item.isSold = true;
        await item.save();
      }
    }
    await new Promise(r => setTimeout(r, 3000));
  }
}

// ─── INICIO ───
mongoose.connect(process.env.MONGO_URI).then(() => {
  console.log("Conectado a DB. Bot en marcha.");
  setInterval(scan, 25 * 60 * 1000); // Escaneo cada 25 min (más marcas = más tiempo necesario)
  setInterval(check, 15 * 60 * 1000); // Comprobación cada 15 min
  scan();
  check();
});
