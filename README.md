# eFC WhatsApp bot (unofficial)

WhatsApp group bot for **أبطال إيفوتبول**. It answers players' game and tactics questions
from the tournament knowledge base on Supabase, and gives organizers two moderation commands.

> Unofficial: it runs a real WhatsApp account through WhatsApp Web (Baileys). WhatsApp's
> terms do not allow this, and the number can be banned. Use a secondary number only.

## What it does

- Reads group messages and answers only when it is addressed: mentioned, replied to, or a
  message starts with «بوت».
- Retrieval-augmented answers: `kb_context(question)` on Supabase, with the `player-chat`
  prompt from `kb_prompts`, then Gemini → Groq → OpenRouter (first one that answers wins).
- Results / standings / fixtures questions get one fixed line pointing at the tournament site.
- Organizer commands (only numbers listed in `BOT_ADMINS`):
  - `إنذار 01xxxxxxxxx السبب` — logs a warning in `moderation_actions`, reports the total.
  - `حظر 01xxxxxxxxx السبب` — calls `bot_ban_player` on the site and logs the ban.
- Every command, including refused ones, is logged in `moderation_actions`.
- Rate limits: one reply per chat per 3s, one per player per 20s, ignores the backlog on reconnect.

## Run it

```bash
npm install
npm start
```

First run prints `PAIRING_CODE=XXXXXXXX` in the logs. On the phone that owns the number:
WhatsApp → Linked devices → Link with phone number → enter the code.

The session lives in `AUTH_DIR` (default `/data/auth`, a Railway volume). **Never commit it.**

## Environment

| Variable | Purpose |
| --- | --- |
| `SUPABASE_URL` | project URL |
| `SUPABASE_KEY` | public (publishable) key — used for the knowledge base |
| `SUPABASE_SERVICE_KEY` | service role key — needed for moderation writes |
| `BOT_PHONE` | the bot's number in international form, e.g. `201070637593` |
| `BOT_ADMINS` | comma-separated organizer numbers |
| `GROUPS` | optional comma-separated group JIDs to serve; empty = any group when addressed |
| `GEMINI_API_KEY` / `GEMINI_MODEL` | first provider |
| `GROQ_API_KEY` / `GROQ_MODEL` | second provider |
| `OPENROUTER_API_KEY` / `OPENROUTER_MODEL` | third provider |
| `FIXED_LINE` | override the fixed results/standings line |
| `AUTH_DIR` | where the WhatsApp session is stored |
| `PORT` | health server port (Railway sets it) |

## Test without WhatsApp

```bash
node test-dry.js "ازاي أدافع ضد 4-3-3؟"
```

Runs the retrieval + AI pipeline and prints the answer. No WhatsApp connection.
