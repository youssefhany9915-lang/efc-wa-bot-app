// Small WhatsApp helpers: message unwrapping, text extraction, JID -> phone.
export function unwrap(message) {
  let m = message;
  for (let i = 0; i < 4 && m; i++) {
    const next = m.ephemeralMessage?.message
      || m.viewOnceMessage?.message
      || m.viewOnceMessageV2?.message
      || m.viewOnceMessageV2Extension?.message
      || m.documentWithCaptionMessage?.message;
    if (!next) break;
    m = next;
  }
  return m || {};
}

export function extractText(message) {
  const m = unwrap(message);
  return (
    m.conversation
    || m.extendedTextMessage?.text
    || m.imageMessage?.caption
    || m.videoMessage?.caption
    || m.documentMessage?.caption
    || m.buttonsResponseMessage?.selectedDisplayText
    || m.listResponseMessage?.title
    || ''
  ).trim();
}

export function contextInfo(message) {
  const m = unwrap(message);
  return m.extendedTextMessage?.contextInfo
    || m.imageMessage?.contextInfo
    || m.videoMessage?.contextInfo
    || m.documentMessage?.contextInfo
    || null;
}

export function jidToPhone(jid) {
  if (!jid) return '';
  const user = String(jid).split('@')[0].split(':')[0];
  return user.replace(/\D/g, '');
}

export function isGroup(jid) {
  return typeof jid === 'string' && jid.endsWith('@g.us');
}

export function sameUser(a, b) {
  const x = jidToPhone(a);
  const y = jidToPhone(b);
  return Boolean(x && y && x === y);
}

export function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}
