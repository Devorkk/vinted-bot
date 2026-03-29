'use strict';

require('dotenv').config();
const axios = require('axios');
const mongoose = require('mongoose');
const TelegramBot = require('node-telegram-bot-api');
const http = require('http');
const { BRANDS, COUNTRIES, CATALOG_IDS, getActiveBrands } = require('./config');

// --- SERVIDOR PARA RENDER ---
const PORT = process.env.PORT || 3000;
http.createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ status: 'running' }));
}).listen(PORT, '0.0.0.0', () => console.log(`[RENDER] Port ${PORT} active`));

// --- TELEGRAM ---
const bot = new TelegramBot(process.env.TELEGRAM_TOKEN, { polling: true });
const CHAT_ID = process.env.TELEGRAM_CHAT_ID;

// --- DB ---
const Item = mongoose.model('Item', new mongoose.Schema({
  vintedId: { type: String, unique: true },
  title: String,
  price: Number,
  url: String,
  country: String,
  scannedAt: { type: Date, default: Date.now },
  isSold: { type: Boolean, default: false }
}));

const cookieCache = {};

// --- SISTEMA DE COOKIES (Tu lógica v4) ---
async function fetchFreshCookie(countryCode) {
  const { domain } = COUNTRIES[countryCode];
  try {
    const res = await axios.get(`https://www.${domain}`, {
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36' }
    });
    const cookie = res.headers['set-cookie']?.map(c => c.split(';')[0]).join('; ');
    if (cookie) cookieCache[countryCode] = cookie;
  } catch (e) { console.log(`[!] Error Cookie ${countryCode}`); }
}

// --- COMANDO /list ---
bot.onText(/\/list/, async (msg) => {
  if (String(msg.chat.id) !== String(CHAT_ID)) return;
  const last24h = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const items = await Item.find({ isSold: true, scannedAt: { $gt: last24h } }).sort({ scannedAt: -1 }).limit(15);
  
  if (!items.length) return bot.sendMessage(CHAT_ID, "No hay ventas en las últimas 24h.");
  
  let text = "✅ <b>VENDIDOS &lt; 24H:</b>\n\n";
  items.forEach(i => {
    const h = (Math.abs(new Date() - i.scannedAt) / 36e5).toFixed(1);
    text += `• ${i.price}€ | ${h}h | <a href="${i.url}">${i.title.substring(0,20)}</a>\n`;
  });
  bot.sendMessage(CHAT_ID, text, { parse_mode: 'HTML', disable_web_page_preview: true });
});

// --- ESCANEO ---
async function runScan() {
  for (const code of Object.keys(COUNTRIES).filter(c => COUNTRIES[c].active)) {
    if (!cookieCache[code]) await fetchFreshCookie(code);
    const { domain, lang } = COUNTRIES[code];

    for (const brandKey of getActiveBrands()) {
      for (const term of BRANDS[brandKey].searchTerms) {
        try {
          const url = `https://www.${domain}/api/v2/catalog/items?search_text=${encodeURIComponent(term)}&catalog_ids=${CATALOG_IDS.shoes.join(',')}&order=newest_first`;
          const res = await axios.get(url, {
            headers: { 
              'User-Agent': 'Mozilla/5.0', 
              'Cookie': cookieCache[code],
              'Accept-Language': lang 
            }
          });

          if (res.data.items) {
            for (const item of res.data.items) {
              await Item.findOneAndUpdate(
                { vintedId: String(item.id) },
                { $setOnInsert: { title: item.title, price: item.price.amount, url: `https://www.${domain}${item.path}`, country: code, scannedAt: new Date() }},
                { upsert: true }
              );
            }
          }
        } catch (e) { console.log(`[!] Error Scan ${term} en ${code}`); }
        await new Promise(r => setTimeout(r, 4000));
      }
    }
  }
}

// --- COMPROBACIÓN ESTRICTA (Caso UGG / 404) ---
async function runCheck() {
  const last24h = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const pending = await Item.find({ isSold: false, scannedAt: { $gt: last24h } }).limit(40);

  for (const item of pending) {
    try {
      const { domain } = COUNTRIES[item.country];
      const res = await axios.get(`https://www.${domain}/api/v2/items/${item.vintedId}`, {
        headers: { 'User-Agent': 'Mozilla/5.0', 'Cookie': cookieCache[item.country] }
      });
      
      const info = res.data?.item;
      // Detección estricta: si is_sold es true o status_id >= 2 (reservado/vendido)
      if (info && (info.is_sold || info.status_id >= 2 || !info.is_visible)) {
        item.isSold = true;
        await item.save();
      }
    } catch (e) {
      if (e.response?.status === 404) {
        item.isSold = true;
        await item.save();
      }
    }
    await new Promise(r => setTimeout(r, 2000));
  }
}

// --- ARRANQUE ---
mongoose.connect(process.env.MONGO_URI).then(() => {
  console.log("DB OK. Bot Iniciado.");
  setInterval(runScan, 20 * 60 * 1000);
  setInterval(runCheck, 10 * 60 * 1000);
  runScan();
  runCheck();
});
