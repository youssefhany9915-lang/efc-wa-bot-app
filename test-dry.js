// Dry run: exercise the reply pipeline without WhatsApp.
//   node test-dry.js "سؤال اللاعب"
import { getPrompt, getContext, isTournamentFacts, fixedLine } from './kb.js';
import { answer, providerStatus } from './ai.js';
import { parseCommand, normalizePhone } from './moderation.js';

const question = process.argv.slice(2).join(' ') || 'ازاي أدافع ضد 4-3-3 وأنا 4-2-3-1؟';

console.log('providers:', providerStatus());
console.log('command parse check:', JSON.stringify(parseCommand('إنذار ٠١٠١٢٣٤٥٦٧٨ سب وقذف')));
console.log('phone normalize:', normalizePhone('01070637593'), normalizePhone('+20 107 063 7593'));

if (isTournamentFacts(question)) {
  console.log('\n[fixed line]\n' + fixedLine());
  process.exit(0);
}

const prompt = await getPrompt();
console.log('\nprompt length:', prompt.length);
const context = await getContext(question);
console.log('context length:', context.length);
console.log('context head:', context.slice(0, 300));
const { text, provider, errors } = await answer({ prompt, context, question });
console.log('\nprovider:', provider, errors ? `\nerrors: ${errors.join(' | ')}` : '');
console.log('\nanswer:\n' + (text || '(no answer)'));
