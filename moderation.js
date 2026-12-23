// Organizer commands: «إنذار رقم سبب» و«حظر رقم سبب».
// Bans go through bot_ban_player on the site; every command is logged in moderation_actions.
import { rpc, rpcService, insertService, canModerate } from './supabase.js';

const ADMIN_ACTIONS = [
  { re: /^(إنذار|انذار|تحذير|اندار)(?=[\s:\-،,.]|$)/u, action: 'warn' },
  { re: /^(حظر|احظر|بان)(?=[\s:\-،,.]|$)/u, action: 'ban' },
];

const AR_DIGITS = { '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4', '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9', '۰': '0', '۱': '1', '۲': '2', '۳': '3', '۴': '4', '۵': '5', '۶': '6', '۷': '7', '۸': '8', '۹': '9' };

export function normalizeDigits(s) {
  return String(s || '').replace(/[٠-٩۰-۹]/g, (d) => AR_DIGITS[d] || d);
}

export function normalizePhone(raw) {
  let d = normalizeDigits(raw).replace(/\D/g, '');
  if (d.startsWith('00')) d = d.slice(2);
  if (d.length === 11 && d.startsWith('0')) d = `20${d.slice(1)}`;
  if (d.length === 10 && d.startsWith('1')) d = `20${d}`;
  return d;
}

export function parseCommand(text) {
  const t = normalizeDigits(text || '').trim();
  for (const { re, action } of ADMIN_ACTIONS) {
    if (!re.test(t)) continue;
    const rest = t.replace(re, '').trim();
    const m = rest.match(/(\+?\d[\d\s\-]{6,})/);
    if (!m) return { action, phone: null, reason: rest };
    const phone = normalizePhone(m[1]);
    const reason = rest.replace(m[1], '').replace(/^[\s:\-،,.]+/, '').trim();
    return { action, phone, reason };
  }
  return null;
}

export function isAdmin(phone) {
  const list = (process.env.BOT_ADMINS || '')
    .split(',')
    .map((s) => normalizePhone(s))
    .filter(Boolean);
  return list.includes(normalizePhone(phone));
}

async function warnCount(phone) {
  try {
    const n = await rpcService('moderation_warn_count', { p_phone: phone });
    return typeof n === 'number' ? n : null;
  } catch {
    return null;
  }
}

async function log(action, { phone, reason, admin }) {
  try {
    await insertService('moderation_actions', {
      player_phone: phone,
      action,
      reason: reason || null,
      admin_phone: admin,
    });
    return true;
  } catch (e) {
    console.error('[moderation] log failed:', e.message);
    return false;
  }
}

export async function runCommand({ command, adminPhone }) {
  const { action, phone, reason } = command;

  if (!canModerate) {
    return 'الإشراف مش متفعّل دلوقتي (مفتاح الخدمة ناقص على السيرفر).';
  }

  if (!phone) {
    return 'اكتب الأمر بالشكل ده: ' + (action === 'ban' ? 'حظر 01xxxxxxxxx السبب' : 'إنذار 01xxxxxxxxx السبب');
  }

  if (!isAdmin(adminPhone)) {
    await log('denied', { phone, reason, admin: adminPhone });
    return 'الأمر ده للمشرفين بس.';
  }

  if (action === 'warn') {
    const logged = await log('warn', { phone, reason, admin: adminPhone });
    const count = await warnCount(phone);
    const head = logged ? '⚠️ تم تسجيل إنذار' : '⚠️ الإنذار متسجلش في السجل';
    const lines = [`${head} للرقم ${phone}`];
    if (reason) lines.push(`السبب: ${reason}`);
    if (count !== null) lines.push(`إجمالي إنذارات الرقم: ${count}`);
    return lines.join('\n');
  }

  if (action === 'ban') {
    let out;
    try {
      out = await rpcService('bot_ban_player', { p_phone: phone, p_reason: reason || null, p_by: adminPhone });
    } catch (e) {
      // fall back to the public key: the older version of the function is callable by anon
      try {
        out = await rpc('bot_ban_player', { p_phone: phone, p_reason: reason || null, p_by: adminPhone });
      } catch (e2) {
        return `🚫 الحظر فشل: ${e2.message}`;
      }
    }
    const ok = out && (out.ok === true || out === true);
    if (!ok) {
      const err = (out && (out.error || out.message)) || 'سبب غير معروف';
      return `🚫 الحظر فشل: ${err}`;
    }
    await log('ban', { phone, reason, admin: adminPhone });
    return `🚫 تم حظر الرقم ${phone} من الموقع${reason ? `\nالسبب: ${reason}` : ''}`;
  }

  return 'أمر غير معروف.';
}
