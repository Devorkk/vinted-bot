const axios = require('axios');
const mongoose = require('mongoose');
const TelegramBot = require('node-telegram-bot-api');
require('dotenv').config();
const http = require('http');
const port = process.env.PORT || 3000;

const server = http.createServer((req, res) => {
  res.statusCode = 200;
  res.setHeader('Content-Type', 'text/plain');
  res.end('Bot de Adidas funcionando');
});

server.listen(port, () => {
  console.log(`Render: Puerto ${port} abierto`);
});
// Configuración
const bot = new TelegramBot(process.env.TELEGRAM_TOKEN);
const CHAT_ID = process.env.TELEGRAM_CHAT_ID;

// Conexión a DB
mongoose.connect(process.env.MONGO_URI);

const ItemSchema = new mongoose.Schema({
    vintedId: String,
    title: String,
    price: String,
    favs: Number,
    url: String,
    createdAt: { type: Date, default: Date.now },
    isSold: { type: Boolean, default: false }
});
const Item = mongoose.model('Item', ItemSchema);

async function scanAdidas() {
    try {
        const url = "https://www.vinted.es/api/v2/catalog/items?per_page=96&catalog_ids=5&order=newest_first&search_text=adidas";
        
        const res = await axios.get(url, {
            headers: {
                'Cookie': process.env.VINTED_COOKIE,
                'x-csrf-token': process.env.VINTED_CSRF,
                'User-Agent': 'Mozilla/5.0...' // El de tu HAR
            }
        });

        for (let item of res.data.items) {
            const exists = await Item.findOne({ vintedId: item.id });
            if (!exists) {
                // Nuevo producto detectado
                await Item.create({
                    vintedId: item.id,
                    title: item.title,
                    price: item.price.amount,
                    favs: item.favourite_count,
                    url: `https://www.vinted.es${item.path}`
                });
            }
        }
    } catch (e) { console.log("Error en scan", e.message); }
}

async function checkWinners() {
    const items = await Item.find({ isSold: false });
    for (let item of items) {
        try {
            // Intentamos ver si el producto sigue vivo
            await axios.get(`https://www.vinted.es/api/v2/items/${item.vintedId}`);
        } catch (e) {
            if (e.response && e.response.status === 404) {
                // ¡VENDIDO!
                const hours = (Date.now() - item.createdAt) / 3600000;
                if (hours < 24) {
                    bot.sendMessage(CHAT_ID, `🔥 GANADOR: ${item.title}\n💰 Precio: ${item.price}€\n❤️ Favs: ${item.favs}\n⏱️ Vendido en: ${hours.toFixed(1)}h\n🔗 ${item.url}`);
                }
                item.isSold = true;
                await item.save();
            }
        }
    }
}

// Ejecutar cada 10 min
setInterval(scanAdidas, 600000);
// Ejecutar revisión cada 1 hora
setInterval(checkWinners, 3600000);
