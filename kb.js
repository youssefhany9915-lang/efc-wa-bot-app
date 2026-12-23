// Knowledge base: the player-chat prompt from kb_prompts plus kb_context retrieval.
import { rpc, select, hasSupabase } from './supabase.js';

const PROMPT_SLUG = process.env.PROMPT_SLUG || 'player-chat';
const CACHE_MS = 10 * 60 * 1000;

let prompt = null;
let promptAt = 0;

const FALLBACK_PROMPT = [
  'إنت موظف شات في بطولة أبطال إيفوتبول، بترد على لاعيبة البطولة في أسئلة اللعبة والتكتيكات.',
  'رد بالمصري وبجمل قصيرة، ومتألفش أرقام مش موجودة في المصدر.',
  'ممنوع أي كلام عن نتايج أو ترتيب أو مواعيد البطولة.',
].join('\n');

export async function getPrompt() {
  if (prompt && Date.now() - promptAt < CACHE_MS) return prompt;
  if (!hasSupabase) return FALLBACK_PROMPT;
  try {
    const rows = await select('kb_prompts', `select=prompt&slug=eq.${encodeURIComponent(PROMPT_SLUG)}&limit=1`);
    if (Array.isArray(rows) && rows[0]?.prompt) {
      prompt = rows[0].prompt;
      promptAt = Date.now();
      return prompt;
    }
  } catch (e) {
    console.error('[kb] prompt fetch failed:', e.message);
  }
  return prompt || FALLBACK_PROMPT;
}

export async function getContext(question, lim = 6) {
  if (!hasSupabase) return '';
  try {
    const out = await rpc('kb_context', { q: question, lim });
    if (typeof out === 'string') return out;
    if (out && typeof out === 'object') return JSON.stringify(out);
    return '';
  } catch (e) {
    console.error('[kb] kb_context failed:', e.message);
    return '';
  }
}

// Questions about results / standings / fixtures are answered with one fixed line.
const BLOCKED = [
  'نتيجة', 'نتيجه', 'نتايج', 'نتائج', 'مين كسب', 'مين فاز', 'كسبان', 'خسران', 'التعادل',
  'الترتيب', 'ترتيب', 'الجدول', 'جدول', 'النقاط', 'نقاط',
  'مواعيد', 'ميعاد', 'امتى', 'إمتى', 'هيلعب', 'هتلعب', 'هيتلعب',
  'ماتش', 'مباراة', 'مباراه', 'الماتش', 'الدور الجاي', 'الجولة', 'جوله',
  'انسحاب', 'كأس', 'كاس',
];

export function isTournamentFacts(text) {
  const t = (text || '').toLowerCase();
  return BLOCKED.some((w) => t.includes(w.toLowerCase()));
}

export const DEFAULT_FIXED_LINE = [
  'النتايج والترتيب والمواعيد مش من شغل البوت — دي على موقع البطولة:',
  'https://efootballchampionss.github.io/Efootballchampionss/',
  'ولو محتاج تأكيد رسمي، كلّم مشرف البطولة.',
].join('\n');

export function fixedLine() {
  return process.env.FIXED_LINE || DEFAULT_FIXED_LINE;
}
