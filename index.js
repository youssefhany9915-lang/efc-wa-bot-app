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
        const meta = {
          object: 'whatsapp_business_account',
          entry: [{ id: 'web', changes: [{ field: 'messages', value: { messaging_product: 'whatsapp', messages: [{ from: '201000000000', id: `web-${Date.now()}`, timestamp: String(Math.floor(Date.now() / 1000)), type: 'text', text: { body: q } }] } }] }],
        };
        const r = await fetch('https://vivlrocmcjbjakbdoubs.supabase.co/functions/v1/wa-bot?dry=1', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(meta), signal: AbortSignal.timeout(60000),
        });
        const data = await r.json().catch(() => null);
        if (!r.ok || !data) { res.writeHead(502, cors); res.end(JSON.stringify({ error: 'مش قادر أوصل للمحرك دلوقتي' })); return; }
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
