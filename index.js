'use strict';
require('dotenv').config();
const axios = require('axios'), mongoose = require('mongoose'), TelegramBot = require('node-telegram-bot-api');
const http = require('http'), fs = require('fs'), path = require('path');
let { BRANDS, CATALOG_IDS, NOT_SHOES_KEYWORDS, PRICE_FILTERS } = require('./config');

// ── CONFIGURACIÓN ──────────────────────────────────────────────────────────
const TEST_DIR = path.resolve(__dirname, 'test');
const state = { alertsEnabled: false, scanRunning: false };
const session = { cookie: process.env.COOKIE_ES||'', csrf: process.env.CSRF_TOKEN||'', rt: process.env.REFRESH_TOKEN||'', at: '', expiry: 0 };

// ── SISTEMA DE CARPETAS DIARIAS (EL CORAZÓN DE TU PETICIÓN) ────────────────
const getTodayDir = () => {
    // Genera el formato DD-MM dinámicamente según el momento de la llamada
    const n = new Date(), d = String(n.getDate()).padStart(2,'0'), m = String(n.getMonth()+1).padStart(2,'0');
    const folderName = `${d}-${m}`; 
    const fullPath = path.join(TEST_DIR, folderName);

    if (!fs.existsSync(TEST_DIR)) fs.mkdirSync(TEST_DIR, { recursive: true });
    if (!fs.existsSync(fullPath)) { 
        fs.mkdirSync(fullPath, { recursive: true }); 
        console.log(`📅 Nueva carpeta diaria creada: ${folderName}`); 
    }
    return fullPath;
};

// Función para guardar el JSON minificado en la carpeta del día
const logItemToFile = (it, b) => { 
    try { 
        const file = path.join(getTodayDir(), 'items.json'); // Siempre apunta a la carpeta de "hoy"
        const logs = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file,'utf8')) : [];
        logs.push({ id: String(it.id), brand: b, price: it.price?.amount, favs: it.favourite_count||0, time: new Date().toISOString() }); 
        fs.writeFileSync(file, JSON.stringify(logs)); // Minificado
    } catch(e){ console.error("Error archivos:", e.message); } 
};

// ── MONGODB ──────────────────────────────────────────────────────────────
const itemSchema = new mongoose.Schema({ vintedId: {type:String, unique:true}, brand: String, title: String, price: Number, size: String, favs: {type:Number, default:0}, url: String, imageUrl: String, scannedAt: {type:Date, default:Date.now} });
const Item = mongoose.models.Item || mongoose.model('Item', itemSchema);
async function connectDB() { try { await mongoose.connect(process.env.MONGO_URI); console.log('✅ DB Conectada'); } catch(e){ setTimeout(connectDB, 10000); } }

// ── LÓGICA VINTED (RESUMIDA) ─────────────────────────────────────────────
async function renewToken() {
    const rt = session.rt || session.cookie.match(/refresh_token_web=([^;]+)/)?.[1];
    if (!rt) return;
    try {
        const res = await axios.post('https://www.vinted.es/api/v2/tokens', { refresh_token: rt, grant_type: 'refresh_token' }, { headers: { 'User-Agent': 'Mozilla/5.0', 'Cookie': session.cookie, 'X-Csrf-Token': session.csrf } });
        if (res.data?.access_token) { session.at = res.data.access_token; session.expiry = Date.now() + (res.data.expires_in*1000); }
    } catch(e) { console.log("Error Token"); }
}

// ── TELEGRAM ─────────────────────────────────────────────────────────────
const bot = new TelegramBot(process.env.TELEGRAM_TOKEN, { polling: true });
const notify = (t) => bot.sendMessage(process.env.TELEGRAM_CHAT_ID, t, { parse_mode: 'HTML' });

bot.onText(/\/status/, async () => {
    const hoy = await Item.countDocuments({ scannedAt: {$gt: new Date(Date.now()-86400000)} });
    notify(`📊 <b>Status</b>\nCarpeta hoy: <code>${new Date().getDate()}-${new Date().getMonth()+1}</code>\nItems DB hoy: ${hoy}`);
});

bot.onText(/\/activar/, () => { state.alertsEnabled = true; notify("▶️ Alertas activadas"); });
bot.onText(/\/pausar/, () => { state.alertsEnabled = false; notify("⏸️ Alertas pausadas"); });

// ── MOTOR DE BÚSQUEDA ────────────────────────────────────────────────────
async function scanBrand(bKey) {
    const b = BRANDS[bKey]; if (Date.now() > session.expiry - 300000) await renewToken();
    for (const term of b.searchTerms) {
        try {
            const res = await axios.get('https://www.vinted.es/api/v2/catalog/items', { 
                params: { per_page: 20, search_text: term, order: 'newest_first', price_from: PRICE_FILTERS.min, price_to: PRICE_FILTERS.max },
                headers: { 'Cookie': session.cookie, 'Authorization': `Bearer ${session.at}` }
            });
            for (const it of (res.data?.items || [])) {
                logItemToFile(it, bKey); // <--- Aquí se decide la carpeta según la fecha
                if (!(await Item.findOne({ vintedId: String(it.id) }))) {
                    await Item.create({ vintedId: String(it.id), brand: bKey, title: it.title, price: it.price?.amount, size: it.size_title, url: `https://vinted.es${it.path}`, imageUrl: it.photo?.url });
                    if (state.alertsEnabled) notify(`👟 <b>${b.displayName}</b>\n💰 ${it.price?.amount}€\n🔗 <a href="https://vinted.es${it.path}">Ver</a>`);
                }
            }
            await sleep(3000);
        } catch(e) {}
    }
}

async function runScan() { if(state.scanRunning) return; state.scanRunning=true; for(const k of Object.keys(BRANDS)) await scanBrand(k); state.scanRunning=false; }
const sleep = ms => new Promise(r => setTimeout(r, ms));

// ── ARRANQUE ─────────────────────────────────────────────────────────────
async function main() {
    await connectDB(); await renewToken();
    setInterval(runScan, 12*60*1000);
    console.log("🚀 Bot iniciado con separación de carpetas diaria.");
    runScan();
}
main();
http.createServer((q,s) => s.end("OK")).listen(process.env.PORT||3000);
