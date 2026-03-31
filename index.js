'use strict';
require('dotenv').config();
const axios = require('axios');
const mongoose = require('mongoose');
const TelegramBot = require('node-telegram-bot-api');
const http = require('http');
const fs = require('fs');
const path = require('path');

// Carga de configuración externa
let { BRANDS, CATALOG_IDS, NOT_SHOES_KEYWORDS, PRICE_FILTERS } = require('./config');

// ── CONFIGURACIÓN DE CABECERAS (EL "DISFRAZ") ──────────────────────────────
const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/146.0.0.0 Safari/537.36';

const state = { alertsEnabled: true, scanRunning: false };
const session = { 
    cookie: process.env.COOKIE_ES || '', 
    csrf: process.env.CSRF_TOKEN || '', 
    rt: process.env.REFRESH_TOKEN || '', 
    at: '', 
    expiry: 0 
};

// Cliente Axios configurado para evitar bloqueos
const vinted = axios.create({
    baseURL: 'https://www.vinted.es/api/v2',
    headers: {
        'User-Agent': USER_AGENT,
        'Accept': 'application/json, text/plain, */*',
        'Accept-Language': 'es-ES,es;q=0.9',
    },
    timeout: 10000
});

// ── SISTEMA DE ARCHIVOS ──────────────────────────────────────────────────
const TEST_DIR = path.resolve(__dirname, 'test');
const getTodayDir = () => {
    const n = new Date(), d = String(n.getDate()).padStart(2,'0'), m = String(n.getMonth()+1).padStart(2,'0');
    const folderName = `${d}-${m}`;
    const fullPath = path.join(TEST_DIR, folderName);
    if (!fs.existsSync(TEST_DIR)) fs.mkdirSync(TEST_DIR, { recursive: true });
    if (!fs.existsSync(fullPath)) fs.mkdirSync(fullPath, { recursive: true });
    return fullPath;
};

const logItemToFile = (it, b) => {
    try {
        const file = path.join(getTodayDir(), 'items.json');
        const logs = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file,'utf8')) : [];
        logs.push({ id: String(it.id), brand: b, price: it.price?.amount, favs: it.favourite_count||0, time: new Date().toISOString() });
        fs.writeFileSync(file, JSON.stringify(logs));
    } catch(e){ console.error("Error archivos:", e.message); }
};

// ── MONGODB ──────────────────────────────────────────────────────────────
const itemSchema = new mongoose.Schema({ 
    vintedId: {type:String, unique:true}, 
    brand: String, 
    title: String, 
    price: Number, 
    size: String, 
    favs: {type:Number, default:0}, 
    url: String, 
    imageUrl: String, 
    scannedAt: {type:Date, default:Date.now} 
});
const Item = mongoose.models.Item || mongoose.model('Item', itemSchema);

async function connectDB() { 
    try { 
        await mongoose.connect(process.env.MONGO_URI); 
        console.log('✅ DB Conectada'); 
    } catch(e){ 
        console.log('❌ Error DB, reintentando...');
        setTimeout(connectDB, 10000); 
    } 
}

// ── LÓGICA DE TOKENS (RENOVACIÓN) ─────────────────────────────────────────
async function renewToken() {
    // Intentamos sacar el RT de la cookie si no está en el .env
    const rt = session.rt || session.cookie.match(/refresh_token_web=([^;]+)/)?.[1];
    if (!rt) {
        console.log("⚠️ No hay Refresh Token disponible.");
        return;
    }

    try {
        const res = await vinted.post('/tokens', 
            { refresh_token: rt, grant_type: 'refresh_token' }, 
            { headers: { 'Cookie': session.cookie, 'X-Csrf-Token': session.csrf } }
        );

        if (res.data?.access_token) {
            session.at = res.data.access_token;
            session.expiry = Date.now() + (res.data.expires_in * 1000);
            console.log("🔄 Token de acceso renovado correctamente.");
        }
    } catch(e) {
        console.log("❌ Fallo al renovar token. Posible cookie caducada.");
        if (e.response?.status === 401) notify("🛑 <b>Error Crítico:</b> La sesión ha expirado por completo. Actualiza la COOKIE en Render.");
    }
}

// ── TELEGRAM ─────────────────────────────────────────────────────────────
const bot = new TelegramBot(process.env.TELEGRAM_TOKEN, { polling: true });
const notify = (t) => bot.sendMessage(process.env.TELEGRAM_CHAT_ID, t, { parse_mode: 'HTML', disable_web_page_preview: false });

bot.onText(/\/status/, async () => {
    const hoy = await Item.countDocuments({ scannedAt: {$gt: new Date(Date.now()-86400000)} });
    notify(`📊 <b>Status Actual</b>\nCarpeta: <code>${new Date().getDate()}-${new Date().getMonth()+1}</code>\nItems hoy: ${hoy}\nAlertas: ${state.alertsEnabled ? '✅' : '⏸️'}`);
});

bot.onText(/\/activar/, () => { state.alertsEnabled = true; notify("▶️ Alertas activadas"); });
bot.onText(/\/pausar/, () => { state.alertsEnabled = false; notify("⏸️ Alertas pausadas"); });

// ── MOTOR DE BÚSQUEDA ────────────────────────────────────────────────────
async function scanBrand(bKey) {
    const b = BRANDS[bKey];
    
    // Si el token va a expirar en menos de 5 min, renovamos
    if (!session.at || Date.now() > (session.expiry - 300000)) {
        await renewToken();
    }

    for (const term of b.searchTerms) {
        try {
            const res = await vinted.get('/catalog/items', { 
                params: { 
                    per_page: 20, 
                    search_text: term, 
                    order: 'newest_first', 
                    price_from: PRICE_FILTERS.min, 
                    price_to: PRICE_FILTERS.max 
                },
                headers: { 
                    'Cookie': session.cookie, 
                    'Authorization': `Bearer ${session.at}` 
                }
            });

            const items = res.data?.items || [];
            for (const it of items) {
                logItemToFile(it, bKey);
                
                const exists = await Item.findOne({ vintedId: String(it.id) });
                if (!exists) {
                    await Item.create({ 
                        vintedId: String(it.id), 
                        brand: bKey, 
                        title: it.title, 
                        price: it.price?.amount, 
                        size: it.size_title, 
                        url: `https://vinted.es${it.path}`, 
                        imageUrl: it.photo?.url 
                    });

                    if (state.alertsEnabled) {
                        notify(`👟 <b>${b.displayName}</b>\n💰 ${it.price?.amount}€ - Talla ${it.size_title}\n🔗 <a href="https://vinted.es${it.path}">Ver en Vinted</a>`);
                    }
                }
            }
            await new Promise(r => setTimeout(r, 4000)); // Delay para evitar 429
        } catch(e) {
            if (e.response?.status === 429) console.log("⏳ Rate limit detectado. Bajando ritmo...");
            if (e.response?.status === 401 || e.response?.status === 403) {
                console.log("🚫 Acceso denegado. Revisa las cookies.");
            }
        }
    }
}

async function runScan() {
    if(state.scanRunning) return;
    state.scanRunning = true;
    console.log("🕵️ Iniciando escaneo de marcas...");
    for(const k of Object.keys(BRANDS)) {
        await scanBrand(k);
    }
    state.scanRunning = false;
}

// ── ARRANQUE ─────────────────────────────────────────────────────────────
async function main() {
    await connectDB();
    await renewToken();
    
    // Escaneo cada 12 minutos
    setInterval(runScan, 12 * 60 * 1000);
    
    console.log("🚀 Bot iniciado correctamente.");
    runScan();
}

main();

// Servidor básico para que Render no mate el proceso
http.createServer((req, res) => {
    res.writeHead(200);
    res.end("Bot is running");
}).listen(process.env.PORT || 3000);
