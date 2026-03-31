'use strict';
require('dotenv').config();
const axios = require('axios'), mongoose = require('mongoose'), TelegramBot = require('node-telegram-bot-api');
const http = require('http'), fs = require('fs'), path = require('path');
let { BRANDS, CATALOG_IDS, NOT_SHOES_KEYWORDS, PRICE_FILTERS } = require('./config');

// ── CONSTANTES Y ESTADO ──────────────────────────────────────────────────
const AGENTS = ['Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36','Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36','Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/123.0.0.0 Safari/537.36'];
const randomAgent = () => AGENTS[Math.floor(Math.random() * AGENTS.length)], sleep = ms => new Promise(r => setTimeout(r, ms));
const MIN_FAVOURITES = 3, CLEANUP_INTERVAL = 60*60*1000, SCAN_INTERVAL = 12*60*1000, TEST_DIR = path.join(__dirname, 'test');
const state = { alertsEnabled: false, scanRunning: false, sessionAlerted: false };
const session = { cookie: process.env.COOKIE_ES||'', csrf: process.env.CSRF_TOKEN||'', rt: process.env.REFRESH_TOKEN||'', at: '', expiry: 0, isRenewing: false };

// ── UTILIDADES DE SESIÓN Y ARCHIVOS ──────────────────────────────────────
const getCookieVal = n => { const m = session.cookie.match(new RegExp(`(?:^|;\\s*)${n}=([^;]+)`)); return m?m[1]:null; };
const setCookieVal = (n,v) => { const re = new RegExp(`${n}=[^;]+`); session.cookie = re.test(session.cookie) ? session.cookie.replace(re,`${n}=${v}`) : `${session.cookie}; ${n}=${v}`; };
const getTodayDir = () => { const now = new Date(), d = String(now.getDate()).padStart(2,'0'), m = String(now.getMonth()+1).padStart(2,'0'), label = `${d}-${m}`, dir = path.join(TEST_DIR, label); if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true }); return dir; };
const logItemToFile = (it, b) => { try { const dir = getTodayDir(), file = path.join(dir, 'items.json'), logs = fs.existsSync(file)?JSON.parse(fs.readFileSync(file,'utf8')):[]; logs.push({ id: String(it.id), brand: b, title: it.title, price: it.price?.amount, favs: it.favourite_count||0, time: new Date().toISOString() }); fs.writeFileSync(file, JSON.stringify(logs)); } catch(e){ console.error(e.message); } };

// ── MONGODB ──────────────────────────────────────────────────────────────
const itemSchema = new mongoose.Schema({ vintedId: {type:String, unique:true}, country: {type:String, default:"ES"}, brand: String, title: String, price: Number, size: String, favs: {type:Number, default:0}, url: String, condition: {type:String, default:"Usado"}, imageUrl: String, isSold: {type:Boolean, default:false}, notified: {type:Boolean, default:false}, hotNotified: {type:Boolean, default:false}, scannedAt: {type:Date, default:Date.now} });
const Item = mongoose.models.Item || mongoose.model('Item', itemSchema);
async function connectDB() { try { await mongoose.connect(process.env.MONGO_URI); console.log('✅ DB OK'); } catch(e){ setTimeout(connectDB, 15000); } }

// ── LÓGICA VINTED ────────────────────────────────────────────────────────
async function renewAccessToken() {
    if (session.isRenewing) return false; session.isRenewing = true;
    const rt = session.rt || getCookieVal('refresh_token_web'); if (!rt) return handleSessionExpired();
    try {
        const res = await axios.post('https://www.vinted.es/api/v2/tokens', { refresh_token: rt, grant_type: 'refresh_token' }, { headers: { 'User-Agent': randomAgent(), 'Cookie': session.cookie, 'X-Csrf-Token': session.csrf, 'Referer': 'https://www.vinted.es/' }, timeout: 15000 });
        if (res.data?.access_token) { session.at = res.data.access_token; session.expiry = Date.now() + (res.data.expires_in*1000); setCookieVal('access_token_web', session.at); if(res.data.refresh_token) { session.rt = res.data.refresh_token; setCookieVal('refresh_token_web', session.rt); } console.log('✅ Token OK'); return true; }
    } catch(e) { if(e.response?.status===401||e.response?.status===403) handleSessionExpired(); } finally { session.isRenewing = false; } return false;
}
const handleSessionExpired = () => { if (state.sessionAlerted) return; state.sessionAlerted = true; notify("🔴 <b>Sesión Expirada</b>\nActualiza COOKIE_ES en Render."); };
const buildHeaders = () => ({ 'User-Agent': randomAgent(), 'Accept': 'application/json, text/plain, */*', 'Cookie': session.cookie, 'X-Csrf-Token': session.csrf, 'X-Anon-Id': getCookieVal('anon_id')||'', 'X-Requested-With': 'XMLHttpRequest' });

// ── MANTENIMIENTO ────────────────────────────────────────────────────────
async function smartCleanup() { try { const cutoff = new Date(Date.now() - 24*60*60*1000); const res = await Item.deleteMany({ scannedAt: { $lt: cutoff }, favs: { $lt: MIN_FAVOURITES } }); if(res.deletedCount>0) console.log(`🧹 Borrados: ${res.deletedCount}`); } catch(e){} }
async function refreshFavourites() { try { const cutoff = new Date(Date.now() - 24*60*60*1000), items = await Item.find({ scannedAt: { $gt: cutoff } }).select('vintedId').lean(); for (const it of items) { try { const res = await axios.get(`https://www.vinted.es/api/v2/items/${it.vintedId}`, { headers: buildHeaders(), timeout: 8000 }); await Item.updateOne({ vintedId: it.vintedId }, { favs: res.data?.item?.favourite_count||0 }); await sleep(400); } catch(e){} } } catch(e){} }
function cleanOldTestDirs() { try { const cutoff = Date.now() - 30*24*60*60*1000; fs.readdirSync(TEST_DIR).forEach(d => { const p = path.join(TEST_DIR, d); if(fs.statSync(p).isDirectory() && fs.statSync(p).mtimeMs < cutoff) fs.rmSync(p, {recursive:true}); }); } catch(e){} }

// ── TELEGRAM ─────────────────────────────────────────────────────────────
const bot = new TelegramBot(process.env.TELEGRAM_TOKEN, { polling: true });
async function notify(t, o={}) { try { await bot.sendMessage(process.env.TELEGRAM_CHAT_ID, t, { parse_mode: 'HTML', ...o }); } catch(e){} }
async function notifyPhoto(u, c) { try { await bot.sendPhoto(process.env.TELEGRAM_CHAT_ID, u, { caption: c, parse_mode: 'HTML' }); } catch(e){ await notify(c); } }

function registerCommands() {
    bot.onText(/\/start|\/ayuda/, (msg) => notify(`👟 <b>Vinted Shoe Spy</b>\n▶️ /activar | ⏸️ /pausar\n🔎 /scan | ⏹️ /detener | ▶️ /reanudar\n💰 /setmin | /setmax | /sinlimite\n⚙️ /status | 🔐 /session | 🔄 /renew\n🧹 /cleanup | 📁 /hoy | 📅 /dias`));
    bot.onText(/\/activar/, () => { state.alertsEnabled = true; notify("▶️ Alertas ON"); });
    bot.onText(/\/pausar/, () => { state.alertsEnabled = false; notify("⏸️ Alertas OFF"); });
    bot.onText(/\/scan/, () => { notify("🔎 Escaneo manual..."); runFullScan(); });
    bot.onText(/\/setmin (\d+)/, (m,k) => { PRICE_FILTERS.min = parseFloat(k[1]); notify(`✅ Min: ${k[1]}€`); });
    bot.onText(/\/setmax (\d+)/, (m,k) => { PRICE_FILTERS.max = parseFloat(k[1]); notify(`✅ Max: ${k[1]}€`); });
    bot.onText(/\/sinlimite/, () => { PRICE_FILTERS.min = null; PRICE_FILTERS.max = null; notify("✅ Filtros OFF"); });
    bot.onText(/\/status/, async () => { const total = await Item.countDocuments(), hoy = await Item.countDocuments({ scannedAt: {$gt: new Date(Date.now()-86400000)} }); notify(`⚙️ <b>Estado</b>\n🔔 Alertas: ${state.alertsEnabled?'ON':'OFF'}\n🔍 Escaneando: ${state.scanRunning?'SI':'NO'}\n💰 ${PRICE_FILTERS.min||0}-${PRICE_FILTERS.max||'∞'}€\n🗄️ Total: ${total} (${hoy} hoy)`); });
    bot.onText(/\/session/, () => { const ttl = session.expiry ? Math.round((session.expiry-Date.now())/60000) : 0; notify(`🔐 <b>Sesión</b>\nToken: ${session.at?'✅':'❌'}\nExpira: ${ttl} min\nCookie: ${session.cookie?'✅':'❌'}`); });
    bot.onText(/\/renew/, async () => { session.expiry=0; const ok = await renewAccessToken(); notify(ok?"✅ Renovado":"❌ Error"); });
    bot.onText(/\/cleanup/, async () => { notify("🧹 Limpiando..."); await refreshFavourites(); await smartCleanup(); notify("✅ Limpieza OK"); });
    bot.onText(/\/hoy/, () => { try { const dir = getTodayDir(), f = path.join(dir, 'items.json'); if(!fs.existsSync(f)) return notify("📁 Vacío"); const items = JSON.parse(fs.readFileSync(f,'utf8')), b={}; items.forEach(i=>b[i.brand]=(b[i.brand]||0)+1); notify(`📁 <b>Hoy: ${items.length}</b>\n${Object.entries(b).map(([k,v])=>`• ${k}: ${v}`).join('\n')}`); } catch(e){} });
    bot.onText(/\/dias/, () => { try { const dirs = fs.readdirSync(TEST_DIR).filter(d=>/^\d{2}-\d{2}$/.test(d)).sort().reverse().slice(0,10); notify(`📅 <b>Días:</b>\n${dirs.map(d=>{const f=path.join(TEST_DIR,d,'items.json'); const n=fs.existsSync(f)?JSON.parse(fs.readFileSync(f,'utf8')).length:0; return `• ${d}: ${n} items`;}).join('\n')}`); } catch(e){} });
}

// ── MOTOR DE ESCANEO ─────────────────────────────────────────────────────
async function scanBrand(bKey) {
    const b = BRANDS[bKey]; if (Date.now() > session.expiry - 300000) await renewAccessToken();
    for (const term of b.searchTerms) {
        try {
            const res = await axios.get('https://www.vinted.es/api/v2/catalog/items', { params: { per_page: 30, catalog_ids: CATALOG_IDS.shoes.join(','), search_text: term, order: 'newest_first', price_from: PRICE_FILTERS.min, price_to: PRICE_FILTERS.max }, headers: buildHeaders(), timeout: 12000 });
            for (const it of (res.data?.items || [])) {
                if (NOT_SHOES_KEYWORDS.some(kw => it.title.toLowerCase().includes(kw))) continue; logItemToFile(it, bKey);
                if (!(await Item.findOne({ vintedId: String(it.id) }))) {
                    const url = `https://www.vinted.es${it.path}`; await Item.create({ vintedId: String(it.id), brand: bKey, title: it.title, price: parseFloat(it.price?.amount||0), size: it.size_title, favs: it.favourite_count||0, url, condition: it.status||"Usado", imageUrl: it.photo?.url });
                    if (state.alertsEnabled) { const msg = `👟 <b>${b.displayName}</b>\n📌 ${it.title}\n💰 <b>${it.price?.amount}€</b>\n📏 ${it.size_title||''}\n❤️ ${it.favourite_count||0} favs\n🔗 <a href="${url}">Ver</a>`; it.photo?.url ? await notifyPhoto(it.photo.url, msg) : await notify(msg); }
                }
            } await sleep(3000);
        } catch(e) { if(e.response?.status===429) await sleep(30000); }
    }
}

async function runFullScan() { if(state.scanRunning) return; state.scanRunning=true; try { for(const b of Object.keys(BRANDS)){ await scanBrand(b); await sleep(5000); } } finally { state.scanRunning=false; } }

// ── INICIO ───────────────────────────────────────────────────────────────
async function main() {
    if (!fs.existsSync(TEST_DIR)) fs.mkdirSync(TEST_DIR, { recursive: true });
    await connectDB(); registerCommands(); await renewAccessToken();
    setInterval(runFullScan, SCAN_INTERVAL);
    setInterval(async () => { await refreshFavourites(); await smartCleanup(); }, CLEANUP_INTERVAL);
    setInterval(cleanOldTestDirs, 24*60*60*1000);
    notify("🚀 Bot Online"); runFullScan();
}
main().catch(e => console.error(e.message));
http.createServer((q,s) => s.end("Bot Online")).listen(process.env.PORT||3000);
