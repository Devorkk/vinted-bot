const axios = require('axios');
const mongoose = require('mongoose');
const TelegramBot = require('node-telegram-bot-api');
const http = require('http');

// --- PARCHE PARA RENDER ---
const port = process.env.PORT || 3000;
http.createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/plain' });
  res.end('Bot Adidas Espía Online\n');
}).listen(port);

// --- CONFIGURACIÓN ---
const bot = new TelegramBot(process.env.TELEGRAM_TOKEN);
const CHAT_ID = process.env.TELEGRAM_CHAT_ID;

// Conexión a MongoDB
mongoose.connect(process.env.MONGO_URI)
  .then(() => sendLog("✅ Conexión establecida con MongoDB Atlas."))
  .catch(err => sendLog("❌ Error de conexión DB: " + err.message));

// Esquema de Datos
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

// Función para enviar mensajes tipo "Log" a Telegram
async function sendLog(msg) {
    const time = new Date().toLocaleTimeString('es-ES');
    console.log(`[${time}] ${msg}`);
    try {
        await bot.sendMessage(CHAT_ID, `<code>[${time}]</code> ${msg}`, { parse_mode: 'HTML' });
    } catch (e) {
        console.error("Error enviando log a Telegram", e.message);
    }
}

// --- LÓGICA PRINCIPAL ---

async function scanAdidas() {
    await sendLog("🔎 Iniciando escaneo de Adidas...");
    try {
        const url = "https://www.vinted.es/api/v2/catalog/items?per_page=96&catalog_ids=5&order=newest_first&search_text=adidas";
        
        const res = await axios.get(url, {
            headers: {
                'Cookie': process.env.VINTED_COOKIE,
                'x-csrf-token': process.env.VINTED_CSRF,
                'User-Agent': process.env.USER_AGENT,
                'x-anon-id': '5aee4f70-ffda-4996-bb41-bd665b623dc3'
            }
        });

        const items = res.data.items;
        let nuevos = 0;

        for (let item of items) {
            const exists = await Item.findOne({ vintedId: item.id });
            if (!exists) {
                await Item.create({
                    vintedId: item.id,
                    title: item.title,
                    price: item.price.amount,
                    favs: item.favourite_count,
                    url: `https://www.vinted.es${item.path}`
                });
                nuevos++;
            }
        }
        await sendLog(`📊 Escaneo finalizado. Encontrados: ${items.length} | Nuevos guardados: ${nuevos}`);
    } catch (e) {
        await sendLog(`⚠️ Error en escaneo: ${e.response?.status || e.message}`);
        if (e.response?.status === 401) await sendLog("🚨 ¡LA COOKIE HA CADUCADO! Renuévala en Render.");
    }
}

async function checkWinners() {
    await sendLog("🕵️ Revisando si hay productos vendidos...");
    const items = await Item.find({ isSold: false });
    let vendidos = 0;

    for (let item of items) {
        try {
            // Esperamos un poco entre cada chequeo para no saturar
            await new Promise(r => setTimeout(r, 1000)); 
            await axios.get(`https://www.vinted.es/api/v2/items/${item.vintedId}`, {
                headers: { 'User-Agent': process.env.USER_AGENT }
            });
        } catch (e) {
            if (e.response && e.response.status === 404) {
                const hours = (Date.now() - item.createdAt) / 3600000;
                
                // NOTIFICACIÓN DE GANADOR (Mensaje especial)
                const alertMsg = `🔥 <b>¡PRODUCTO GANADOR DETECTADO!</b>\n\n` +
                                 `📦 <b>Articulo:</b> ${item.title}\n` +
                                 `💰 <b>Precio:</b> ${item.price}€\n` +
                                 `❤️ <b>Favoritos:</b> ${item.favs}\n` +
                                 `⏱️ <b>Vendido en:</b> ${hours.toFixed(1)} horas\n` +
                                 `🔗 <a href="${item.url}">Ver en Vinted</a>`;
                
                await bot.sendMessage(CHAT_ID, alertMsg, { parse_mode: 'HTML' });
                
                item.isSold = true;
                await item.save();
                vendidos++;
            }
        }
    }
    await sendLog(`🏁 Fin de revisión. Ganadores encontrados esta vez: ${vendidos}`);
}

// Mensaje de inicio
sendLog("🚀 <b>Bot Online</b>. Monitorizando Adidas 24/7.");

// Intervalos
setInterval(scanAdidas, 15 * 60 * 1000); // Escaneo cada 15 min
setInterval(checkWinners, 60 * 60 * 1000); // Revisión cada 1 hora
