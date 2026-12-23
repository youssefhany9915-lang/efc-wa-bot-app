// Reply engine: Gemini -> Groq -> OpenRouter, first one that answers wins.
const TIMEOUT = Number(process.env.AI_TIMEOUT_MS || 25000);

const GEMINI_KEY = process.env.GEMINI_API_KEY || '';
const GROQ_KEY = process.env.GROQ_API_KEY || '';
const OPENROUTER_KEY = process.env.OPENROUTER_API_KEY || '';

const GEMINI_MODEL = process.env.GEMINI_MODEL || 'gemini-2.5-flash';
const GROQ_MODEL = process.env.GROQ_MODEL || 'llama-3.3-70b-versatile';
const OPENROUTER_MODEL = process.env.OPENROUTER_MODEL || 'meta-llama/llama-3.3-70b-instruct:free';

async function gemini(system, question) {
  if (!GEMINI_KEY) throw new Error('no gemini key');
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent?key=${GEMINI_KEY}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: system }] },
      contents: [{ role: 'user', parts: [{ text: question }] }],
      generationConfig: { temperature: 0.4, maxOutputTokens: 600 },
    }),
    signal: AbortSignal.timeout(TIMEOUT),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(`gemini ${res.status}: ${data?.error?.message || 'failed'}`);
  const text = (data?.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('').trim();
  if (!text) throw new Error('gemini empty');
  return text;
}

async function openaiCompatible(name, base, key, model, system, question) {
  if (!key) throw new Error(`no ${name} key`);
  const res = await fetch(`${base}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
    body: JSON.stringify({
      model,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: question },
      ],
      temperature: 0.4,
      max_tokens: 600,
    }),
    signal: AbortSignal.timeout(TIMEOUT),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(`${name} ${res.status}: ${data?.error?.message || 'failed'}`);
  const text = (data?.choices?.[0]?.message?.content || '').trim();
  if (!text) throw new Error(`${name} empty`);
  return text;
}

const groq = (s, q) => openaiCompatible('groq', 'https://api.groq.com/openai/v1', GROQ_KEY, GROQ_MODEL, s, q);
const openrouter = (s, q) => openaiCompatible('openrouter', 'https://openrouter.ai/api/v1', OPENROUTER_KEY, OPENROUTER_MODEL, s, q);

export function providerStatus() {
  return {
    gemini: Boolean(GEMINI_KEY),
    groq: Boolean(GROQ_KEY),
    openrouter: Boolean(OPENROUTER_KEY),
  };
}

export async function answer({ prompt, context, question }) {
  const system = [
    prompt,
    '',
    'مصدر المكتبة (kb_context) لسؤال اللاعب:',
    context ? context : '(مفيش نتيجة من المكتبة لهذا السؤال)',
  ].join('\n');

  const chain = [gemini, groq, openrouter];
  const errors = [];
  for (const fn of chain) {
    try {
      const text = await fn(system, question);
      if (text) return { text, provider: fn.name };
    } catch (e) {
      errors.push(`${fn.name}: ${e.message}`);
    }
  }
  console.error('[ai] all providers failed:', errors.join(' | '));
  return { text: null, provider: null, errors };
}

export const AI_FALLBACK_TEXT = 'حصلت مشكلة مؤقتة عندي، جرب تبعت السؤال تاني بعد شوية.';
