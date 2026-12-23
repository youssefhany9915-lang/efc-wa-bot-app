// eFootball Champions — WhatsApp group bot (unofficial, Baileys).
// Reads tournament group messages, answers game/tactics questions from the knowledge base,
// and runs organizer moderation commands. Runs as a long-lived worker on Railway.
import http from 'node:http';
import fs from 'node:fs';
import pino from 'pino';
import qrcode from 'qrcode-terminal';
import QRCode from 'qrcode';
import makeWASocket, {
  useMultiFileAuthState,
  fetchLatestBaileysVersion,
  DisconnectReason,
  Browsers,
} from 'baileys';

import { getPrompt, getContext, isTournamentFacts, fixedLine } from './kb.js';
import { answer, providerStatus, AI_FALLBACK_TEXT } from './ai.js';
import { parseCommand, runCommand, isAdmin } from './moderation.js';
import { hasSupabase, canModerate } from './supabase.js';
import { extractText, contextInfo, jidToPhone, isGroup, sameUser, sleep } from './wa.js';

const CFG = {
  authDir: process.env.AUTH_DIR || '/data/auth',
  botPhone: (process.env.BOT_PHONE || '').replace(/\D/g, ''),
  groups: (process.env.GROUPS || '').split(',').map((s) => s.trim()).filter(Boolean),
  port: Number(process.env.PORT || process.env.SERVER_PORT || 8080),
  logLevel: process.env.LOG_LEVEL || 'silent',
  dryRun: process.env.DRY_RUN === '1',
};

const CHAT_HTML = String.raw`<!doctype html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>مساعد أبطال إيفوتبول</title>
<meta name="theme-color" content="#0b1020">
<style>
  :root{--bg:#0b1020;--card:#151c33;--line:#25304d;--gold:#f5c451;--txt:#eef2ff;--muted:#93a0c0}
  *{box-sizing:border-box}
  html,body{margin:0;height:100%}
  body{background:radial-gradient(120% 80% at 50% 0%,#17223f 0%,var(--bg) 55%);color:var(--txt);
       font-family:system-ui,-apple-system,"Segoe UI",Tahoma,Arial,sans-serif;display:flex;flex-direction:column;min-height:100dvh}
  header{padding:14px 16px;display:flex;align-items:center;gap:10px;border-bottom:1px solid var(--line);background:rgba(11,16,32,.85);backdrop-filter:blur(8px);position:sticky;top:0;z-index:5}
  .logo{width:38px;height:38px;border-radius:12px;background:linear-gradient(145deg,#f5c451,#c9971f);display:grid;place-items:center;font-weight:800;color:#1a1200;font-size:15px}
  header h1{font-size:16px;margin:0;font-weight:700}
  header p{margin:2px 0 0;font-size:12px;color:var(--muted)}
  main{flex:1;padding:16px 14px 8px;overflow-y:auto;display:flex;flex-direction:column;gap:12px;max-width:760px;width:100%;margin:0 auto}
  .msg{max-width:88%;padding:11px 14px;border-radius:16px;line-height:1.75;font-size:15px;white-space:pre-wrap;word-wrap:break-word}
  .bot{background:var(--card);border:1px solid var(--line);border-bottom-right-radius:6px;align-self:flex-start}
  .user{background:linear-gradient(145deg,#2a63ff,#1a3fb8);border-bottom-left-radius:6px;align-self:flex-end}
  .bot a{color:var(--gold)}
  .src{display:block;margin-top:8px;font-size:12px;color:var(--muted);border-top:1px dashed var(--line);padding-top:6px;word-break:break-all}
  .chips{display:flex;gap:8px;flex-wrap:wrap;padding:0 14px 10px;max-width:760px;margin:0 auto;width:100%}
  .chip{background:#182142;border:1px solid var(--line);color:var(--txt);font-size:13px;padding:8px 12px;border-radius:999px}
  form{display:flex;gap:8px;padding:10px 14px calc(14px + env(safe-area-inset-bottom));border-top:1px solid var(--line);background:rgba(11,16,32,.92);position:sticky;bottom:0;max-width:760px;margin:0 auto;width:100%}
  input{flex:1;background:var(--card);border:1px solid var(--line);color:var(--txt);border-radius:14px;padding:13px 14px;font-size:15px;font-family:inherit}
  input:focus{outline:2px solid #2a63ff55;border-color:#2a63ff}
  button{background:linear-gradient(145deg,#f5c451,#d9a52c);color:#1a1200;border:0;border-radius:14px;padding:0 18px;font-weight:800;font-size:15px;font-family:inherit}
  button:disabled{opacity:.55}
  .dots span{animation:b 1.2s infinite;display:inline-block}
  .dots span:nth-child(2){animation-delay:.2s}.dots span:nth-child(3){animation-delay:.4s}
  @keyframes b{0%,60%,100%{opacity:.25}30%{opacity:1}}
  footer{text-align:center;font-size:11px;color:var(--muted);padding:0 0 6px}
</style>
</head>
<body>
<header>
  <div class="logo">EFC</div>
  <div>
    <h1>مساعد أبطال إيفوتبول</h1>
    <p>اسأل في التكتيك والتشكيل والكروت — الرد من مكتبة اللعبة</p>
  </div>
</header>

<main id="log">
  <div class="msg bot">أهلاً 👋 اسألني أي حاجة عن اللعبة: تكتيك، تشكيل، مدرب، كروت، أو إزاي تلعب ضد خصم معين.
النتايج والترتيب والمواعيد مش هنا — دي على موقع البطولة.</div>
</main>

<div class="chips">
  <button class="chip" type="button">ازاي أدافع ضد 4-3-3؟</button>
  <button class="chip" type="button">أحسن مدرب للاستحواذ؟</button>
  <button class="chip" type="button">إيه الفرق بين 4-2-3-1 و4-3-3؟</button>
</div>

<form id="f">
  <input id="q" placeholder="اكتب سؤالك…" autocomplete="off" enterkeyhint="send">
  <button id="b" type="submit">إرسال</button>
</form>
<footer>الردود من مكتبة موثقة، ولو المعلومة مش موجودة بيقولك إنها من معرفة عامة</footer>

<script>
const API = 'https://95bexk97z8.apps.bot-hosting.cloud/ask';
const log = document.getElementById('log');
const form = document.getElementById('f');
const input = document.getElementById('q');
const btn = document.getElementById('b');

function bubble(text, cls){
  const d = document.createElement('div');
  d.className = 'msg ' + cls;
  d.textContent = text;
  log.appendChild(d);
  log.scrollTop = log.scrollHeight;
  return d;
}

function renderAnswer(el, text){
  el.textContent = '';
  const m = text.match(/([\s\S]*?)(المصدر:\s*(\S+))\s*$/);
  if (m) {
    const body = document.createElement('span');
    body.textContent = m[1].trim();
    const src = document.createElement('span');
    src.className = 'src';
    const a = document.createElement('a');
    a.href = m[3]; a.target = '_blank'; a.rel = 'noopener';
    a.textContent = m[3];
    src.append('المصدر: ', a);
    el.append(body, src);
  } else {
    el.textContent = text;
  }
  log.scrollTop = log.scrollHeight;
}

async function ask(q){
  bubble(q, 'user');
  const out = bubble('', 'bot');
  out.innerHTML = '<span class="dots"><span>•</span><span>•</span><span>•</span></span>';
  btn.disabled = true;
  try {
    const r = await fetch(API, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ q }),
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok || !data.reply) throw new Error(data.error || 'failed');
    renderAnswer(out, data.reply);
  } catch (e) {
    out.textContent = 'مش قادر أرد دلوقتي، جرّب تاني بعد شوية.';
  } finally {
    btn.disabled = false;
    input.focus();
  }
}

form.addEventListener('submit', (ev) => {
  ev.preventDefault();
  const q = input.value.trim();
  if (!q) return;
  input.value = '';
  ask(q);
});

document.querySelectorAll('.chip').forEach((c) => {
  c.addEventListener('click', () => ask(c.textContent));
});
</script>
</body>
</html>
`;

const startedAt = Date.now();
const seen = new Set();
const lastByChat = new Map();
const lastByUser = new Map();

function log(...args) {
  console.log(new Date().toISOString(), ...args);
}

function remember(id) {
  if (seen.has(id)) return false;
  seen.add(id);
  if (seen.size > 2000) seen.clear();
  return true;
}

// ---------- health server (Railway healthcheck + uptime probe) ----------
let latestQr = null;

function startHealthServer() {
  const server = http.createServer(async (req, res) => {
    if (req.url === '/chat' || req.url === '/chat/' || req.url === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(CHAT_HTML);
      return;
    }
    if (req.method === 'OPTIONS') {
      res.writeHead(204, { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'POST, GET, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type' });
      res.end();
      return;
    }
    if (req.url && req.url.startsWith('/ask')) {
      const cors = { 'Access-Control-Allow-Origin': '*', 'Content-Type': 'application/json; charset=utf-8' };
      try {
        const chunks = [];
        for await (const c of req) chunks.push(c);
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
        const q = String(body.q || '').slice(0, 500).trim();
        if (!q) { res.writeHead(400, cors); res.end(JSON.stringify({ error: 'اكتب سؤالك' })); return; }
        const STRICT = [
          'قواعد إضافية صارمة للأرقام (الأولوية على أي تعليمات تانية):',
          '١. أي رقم — تقييم لاعب، رقم كفاءة مدرب، نسبة، سعر — لازم يكون مكتوب حرفيًا في نتيجة المكتبة المرفقة، وبنفس النسخة/التاريخ.',
          '٢. لو الرقم مش موجود حرفيًا في النتيجة، أو مصدره مش واضح أو ممكن يكون قديم: متذكرش أي رقم خالص. قول «الرقم ده مش متأكد عندي من مصدر موثق» وكمّل بالمعلومة الوصفية بس.',
          '٣. متقولش «الأفضل/الأعلى كفاءة» وتذكر رقم وراه إلا لو الرقم في النتيجة لنفس العنصر.',
          '٤. لو مفيش نتيجة مناسبة، ابدأ الرد بـ«ده من معرفتي العامة مش من المكتبة الموثقة» ومتذكرش أرقام.',
        ].join('\n');
        const context = await getContext(q, 6);
        const prompt = await getPrompt();
        const { text } = await answer({ prompt: prompt + '\n\n' + STRICT, context, question: q });
        if (!text) { res.writeHead(502, cors); res.end(JSON.stringify({ error: 'مش قادر أرد دلوقتي' })); return; }
        const data = { reply: text };
        res.writeHead(200, cors);
        res.end(JSON.stringify({ reply: data.reply || '', filtered: Boolean(data.filtered) }));
      } catch (e) {
        res.writeHead(500, cors);
        res.end(JSON.stringify({ error: 'حصل خطأ مؤقت' }));
      }
      return;
    }
    if (req.url === '/qr' || req.url === '/qr/') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(`<!doctype html><html lang="ar" dir="rtl"><meta charset="utf-8">
<title>QR واتساب</title>
<style>body{font-family:system-ui,sans-serif;text-align:center;background:#111;color:#eee;margin:0;padding:16px}
img{width:min(88vw,420px);height:auto;background:#fff;padding:8px;border-radius:12px}
p{font-size:15px;line-height:1.6}</style>
<p>واتساب → الإعدادات → الأجهزة المرتبطة → ربط جهاز → ربط برمز QR</p>
<img id="q" src="/qr.png?t=${Date.now()}" alt="QR">
<p id="s">بيتحدّث لوحده كل ٥ ثواني</p>
<script>setInterval(()=>{document.getElementById('q').src='/qr.png?t='+Date.now();},5000);</script>
</html>`);
      return;
    }
    if (req.url && req.url.startsWith('/qr.png')) {
      if (!latestQr) { res.writeHead(404); res.end('no qr yet'); return; }
      try {
        const buf = await QRCode.toBuffer(latestQr, { type: 'png', width: 640, margin: 2 });
        res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'no-store' });
        res.end(buf);
      } catch (e) { res.writeHead(500); res.end('qr error'); }
      return;
    }
    const body = JSON.stringify({
      ok: true,
      uptime_s: Math.round((Date.now() - startedAt) / 1000),
      supabase: hasSupabase,
      moderation: canModerate,
      providers: providerStatus(),
    });
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(req.url === '/health' || req.url === '/' ? body : body);
  });
  server.listen(CFG.port, () => log(`[health] listening on :${CFG.port}`));
  return server;
}

// ---------- message handling ----------
async function handleMessage(sock, m, botIds) {
  const jid = m.key.remoteJid;
  if (!jid || m.key.fromMe) return;
  if (jid === 'status@broadcast' || jid.endsWith('@newsletter') || jid.endsWith('@broadcast')) return;
  if (!remember(m.key.id)) return;

  const age = Math.floor(Date.now() / 1000) - Number(m.messageTimestamp || 0);
  if (age > 180) return; // ignore the backlog delivered on reconnect

  const group = isGroup(jid);
  const senderJid = m.key.participantPn || m.key.senderPn || m.key.participant || m.key.remoteJid;
  const senderPhone = jidToPhone(senderJid);
  const raw = extractText(m.message);
  if (!raw) return;
  const text = raw.replace(/@\d{6,}/g, ' ').replace(/\s+/g, ' ').trim();
  if (!text) return;

  // --- moderation commands (admins only; any chat) ---
  const cmd = parseCommand(text);
  if (cmd) {
    if (!isAdmin(senderPhone)) {
      log(`[mod] non-admin command attempt from ${senderPhone} in ${jid}`);
    }
    const reply = await runCommand({ command: cmd, adminPhone: senderPhone });
    await sock.sendMessage(jid, { text: reply }, { quoted: m });
    log(`[mod] ${cmd.action} by ${senderPhone} -> ${cmd.phone || '-'}`);
    return;
  }

  // --- groups: answer only when the bot is addressed ---
  if (group) {
    if (CFG.groups.length && !CFG.groups.includes(jid)) return;
    const ci = contextInfo(m.message);
    const mentioned = (ci?.mentionedJid || []).some((j) => botIds.some((b) => sameUser(j, b)));
    const quotedBot = Boolean(ci?.participant) && botIds.some((b) => sameUser(ci.participant, b));
    const calledByName = /^(يا\s*)?(بوت|بوتا)(?=[\s:\-،,?.]|$)/u.test(text) || /(^|\s)بوت\s*\?/u.test(text);
    if (!mentioned && !quotedBot && !calledByName) return;
  }

  // --- rate limits: keep it human and stop spam ---
  const now = Date.now();
  if (now - (lastByChat.get(jid) || 0) < 3000) return;
  const userKey = `${jid}:${senderPhone}`;
  if (now - (lastByUser.get(userKey) || 0) < 20000) return;
  lastByChat.set(jid, now);
  lastByUser.set(userKey, now);

  // --- results / standings / fixtures: one fixed line, never AI ---
  if (isTournamentFacts(text)) {
    await sock.sendMessage(jid, { text: fixedLine() }, { quoted: m });
    log(`[answer] fixed line -> ${jid} (${senderPhone})`);
    return;
  }

  await sock.sendPresenceUpdate('composing', jid).catch(() => {});
  const prompt = await getPrompt();
  const context = await getContext(text);
  const { text: replyText, provider } = await answer({ prompt, context, question: text });
  await sock.sendPresenceUpdate('paused', jid).catch(() => {});
  await sock.sendMessage(jid, { text: replyText || AI_FALLBACK_TEXT }, { quoted: m });
  log(`[answer] ${provider || 'fallback'} -> ${jid} (${senderPhone}) ${text.slice(0, 60)}`);
}

// ---------- connection ----------
async function start() {
  fs.mkdirSync(CFG.authDir, { recursive: true });
  const { state, saveCreds } = await useMultiFileAuthState(CFG.authDir);
  const DEFAULT_WA_VERSION = [2, 3000, 1060042243];
  const fetched = await fetchLatestBaileysVersion().catch(() => null);
  const version = fetched?.version || DEFAULT_WA_VERSION;
  log('[wa] using version ' + JSON.stringify(version));

  const sock = makeWASocket({
    version,
    auth: state,
    logger: pino({ level: CFG.logLevel }),
    browser: Browsers.ubuntu('Chrome'),
    markOnlineOnConnect: false,
    syncFullHistory: false,
    generateHighQualityLinkPreview: false,
  });

  sock.ev.on('creds.update', saveCreds);

  let pairingRequested = false;
  let pairingTries = 0;
  let lastPairAttempt = 0;

  sock.ev.on('connection.update', async (update) => {
    const { connection, lastDisconnect, qr } = update;
    if (qr) {
      if (!state.creds.registered && CFG.botPhone) {
        const due = Date.now() - lastPairAttempt > 60000;
        if (pairingTries < 25 && due) {
          pairingRequested = true;
          pairingTries += 1;
          lastPairAttempt = Date.now();
          try {
            const code = await sock.requestPairingCode(CFG.botPhone, 'EFCBOT01');
            log(`PAIRING_CODE=${code}`);
          } catch (e) {
            log(`[pair] attempt ${pairingTries} failed: ${e.message}`);
          }
        }
      } else {
        qrcode.generate(qr, { small: true });
      }
      latestQr = qr;
      if (!state.creds.registered) log(`QRSTRING=${qr}`);
    }
    if (connection === 'open') {
      log(`[wa] connected as ${sock.user?.id || 'unknown'}`);
    }
    if (connection === 'close') {
      const code = lastDisconnect?.error?.output?.statusCode;
      const loggedOut = code === DisconnectReason.loggedOut;
      log(`[wa] closed (code ${code}${loggedOut ? ', logged out' : ''})`);
      if (loggedOut) {
        log('[wa] session logged out — delete the volume contents to pair again');
        process.exit(1);
      }
      await sleep(3000);
      start().catch((e) => {
        log('[wa] restart failed:', e.message);
        setTimeout(() => start().catch(() => {}), 10000);
      });
    }
  });

  sock.ev.on('messages.upsert', async ({ messages, type }) => {
    if (type !== 'notify') return;
    const botIds = [sock.user?.id, sock.user?.lid, `${CFG.botPhone}@s.whatsapp.net`].filter(Boolean);
    for (const m of messages) {
      try {
        await handleMessage(sock, m, botIds);
      } catch (e) {
        log('[msg] handler error:', e.message);
      }
    }
  });

  return sock;
}

log('[boot] starting bot', JSON.stringify({
  supabase: hasSupabase,
  moderation: canModerate,
  providers: providerStatus(),
  botPhone: CFG.botPhone ? `***${CFG.botPhone.slice(-4)}` : '(none)',
  groups: CFG.groups.length,
  authDir: CFG.authDir,
}));

startHealthServer();
start().catch((e) => {
  log('[boot] fatal:', e.message);
  setTimeout(() => start().catch(() => {}), 10000);
});

process.on('unhandledRejection', (e) => log('[unhandled]', e?.message || e));
process.on('uncaughtException', (e) => log('[uncaught]', e?.message || e));
