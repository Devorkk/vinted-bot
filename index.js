/**
 * ╔══════════════════════════════════════════════════════════════════╗
 * ║          VINTED SNEAKER SPY — ENTERPRISE EDITION v4.1           ║
 * ║        Fixed for 2026 Trends & Strict Sold Detection            ║
 * ╚══════════════════════════════════════════════════════════════════╝
 */

'use strict';

require('dotenv').config();
const axios = require('axios');
const mongoose = require('mongoose');
const TelegramBot = require('node-telegram-bot-api');
const http = require('http');
const { BRANDS, COUNTRIES, CATALOG_IDS, getActiveBrands } = require('./config');

// SERVIDOR HTTP PARA RENDER (Evita el error de puerto)
const PORT = process.env.PORT || 3000;
http.createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ status: 'online', uptime: Math.round(process.uptime()) }));
}).listen(PORT, '0.0.0.0', () => console.log(`[HTTP] Puerto ${PORT} activo`));

const bot = new TelegramBot(process.env.TELEGRAM_TOKEN, { polling: true });
const CHAT_ID = process.env.TELEGRAM_CHAT_ID;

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

async function fetchFreshCookie(code) {
  const { domain } = COUNTRIES[code];
  try {
    const res = await axios.get(`https://www.${domain}`, {
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/146.0.0.0 Safari/537.36' }
    });
    const cookie = res.headers['set-cookie']?.map(c => c.split(';')[0]).join('; ');
    if (cookie) {
      cookieCache[code] = cookie;
      console.log(`[COOKIE] Refrescada para ${code}`);
    }
  } catch (e) { 
    console.log(`[!] Error obteniendo cookie para ${code}`); 
  }
}

bot.onText(/\/list/, async (msg) => {
  if (String(msg.chat.id) !== String(CHAT_ID)) return;
  const last24h = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const items = await Item.find({ isSold: true, scannedAt: { $gt: last24h } }).sort({ scannedAt: -1 }).limit(20);
  
  if (!items.length) return bot.sendMessage(CHAT_ID, "No se han detectado ventas rápidas en las últimas 24h.");
  
  let text = "✅ <b>VENDIDOS RECIENTEMENTE (Últimas 24h):</b>\n\n";
  items.forEach(i => {
    const h = (Math.abs(new Date() - i.scannedAt) / 36e5).toFixed(1);
    text += `• ${i.price}€ | Hace ${h}h | <a href="${i.url}">${i.title.substring(0,25)}...</a>\n`;
  });
  bot.sendMessage(CHAT_ID, text, { parse_mode: 'HTML', disable_web_page_preview: true });
});

async function runFullScan() {
  console.log("[SCAN] Iniciando escaneo de todas las marcas...");
  for (const code of Object.keys(COUNTRIES).filter(c => COUNTRIES[c].active)) {
    if (!cookieCache[code]) await fetchFreshCookie(code);
    const { domain, lang } = COUNTRIES[code];

    for (const bKey of getActiveBrands()) {
      for (const term of BRANDS[bKey].searchTerms) {
        try {
          const url = `https://www.${domain}/api/v2/catalog/items?search_text=${encodeURIComponent(term)}&catalog_ids=${CATALOG_IDS.shoes.join(',')}&order=newest_first`;
          const res = await axios.get(url, {
            headers: { 
              'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/146.0.0.0 Safari/537.36',
              'Cookie': cookieCache[code],
              'Accept-Language': lang 
            }
          });

          if (res.data.items) {
            for (const item of res.data.items) {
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
        } catch (e) {
          if (e.response?.status === 401 || e.response?.status === 403) await fetchFreshCookie(code);
        }
        await new Promise(r => setTimeout(r, 4500)); // Delay para evitar bloques
      }
    }
  }
}

async function runWinnerCheck() {
  console.log("[CHECK] Buscando ventas rápidas...");
  const last24h = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const pending = await Item.find({ isSold: false, scannedAt: { $gt: last24h } }).limit(50);

  for (const item of pending) {
    try {
      const { domain } = COUNTRIES[item.country];
      const res = await axios.get(`https://www.${domain}/api/v2/items/${item.vintedId}`, {
        headers: { 
          'User-Agent': 'Mozilla/5.0', 
          'Cookie': cookieCache[item.country] 
        }
      });
      
      const info = res.data?.item;
      // PARCHE UGG: Detección basada en el objeto JSON real
      if (info && (info.is_sold || info.status_id >= 2 || !info.is_visible)) {
        item.isSold = true;
        await item.save();
        console.log(`[VENTA] ${item.title} detectada.`);
      }
    } catch (e) {
      if (e.response?.status === 404) {
        item.isSold = true;
        await item.save();
      }
    }
    await new Promise(r => setTimeout(r, 2500));
  }
}

mongoose.connect(process.env.MONGO_URI).then(() => {
  console.log("[DB] Conexión establecida.");
  setInterval(runFullScan, 20 * 60 * 1000);
  setInterval(runWinnerCheck, 12 * 60 * 1000);
  runFullScan();
  runWinnerCheck();
});
