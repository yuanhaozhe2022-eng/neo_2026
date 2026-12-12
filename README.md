# Quick Cut

Quick Cut helps you cook a whole dinner so every dish is ready at the same time. You add 2 or 3 recipes and say when you want to eat, and it builds a single timeline that tells you what to start and when. You can then cook by voice with your hands full: it calls out each step, keeps the timers, and re-plans if you fall behind.

## What it does

- **Imports recipes from a link** by reading the recipe data on the page. If a site blocks the import, you can paste the recipe text instead. 3 demo recipes (rice, chicken stir fry, broccoli) are built in and work offline.
- **Plans the dinner.** The scheduler merges the dishes into one timeline that ends at your dinner time. You can start now, start at a set time, or say when dinner should be ready, and it pings you before the start. Dinner can be on another day ("tomorrow at 7").
- **Gives you a cook mode** with a ring timer coloured by dish, a "Now" card, and Done, Back and Repeat buttons. Waiting steps (simmer, bake, rest) run their own timers.
- **Has a hands-free switch.** When it's on, the app beeps, announces each step and moves to it when its time comes. When it's off, it says "Up next" and waits for you to say "next" or tap Done. If you go back while it's on, it pauses on that step until you resume.
- **Re-plans when you're behind.** Saying "I'm behind" plans everything that isn't done from now, and tells you if dinner moves later.
- **Rewrites a step when something goes wrong.** For example, say "I'm out of eggs" and it rewrites the recipe. Every rewrite is checked in code against your allergy list before you see it, and you can undo it.
- **Keeps an allergy list** with quick-add chips. It's used in rewrites, in import warnings and by the voice agent.
- **Uses an ElevenLabs voice agent** that is sent the full recipe, the schedule and your current step whenever any of them changes, so it can answer questions about the dinner.
- **Keeps your phone usable while cooking.** The screen stays awake, timers send notifications, and you can add the app to your home screen. Saved recipes, saved dinners and cooking notes live in the browser.

## How it's built

```
main.py            Python backend (FastAPI): /import /schedule /replan /check /scale /health. No AI.
tests/             pytest for main.py
start.sh           runs the backend, the website and a public Cloudflare link together
hardware/          countertop timer button (not written yet)
web/               Next.js 16 app: UI, AI routes, voice
  app/api/           import, extract, annotate, rewrite, photo
  lib/schedule.ts    scheduler and re-plan (gives the same answers as main.py)
  lib/store.ts       the cook session; every action returns the sentence the voice says
  lib/guardrails.ts  allergen, ratio and baking checks on every rewrite
  lib/voiceContext.ts, voiceTools.ts, voicePrompt.md   what the voice agent knows and can do
  lib/demo/          the 3 hand-written demo recipes
  components/        CookView, TimerRing, Timeline, CookVoice, ImportPanel, Library, Settings
  tests/             vitest
```

The scheduler and guardrails are plain code, so they give the same answer every time. AI is only used to read messy recipe pages, estimate step times, rewrite steps and pick dish photos. It runs on a local Ollama model by default, and Claude or Gemini can be used instead. The web app has TypeScript copies of the import and the scheduler, so it runs without the Python backend.

## Running it

You need Node 20 or newer and Python 3.10 or newer. If you want local AI, install [Ollama](https://ollama.com) as well.

```bash
# one-time setup
python3 -m venv .venv && .venv/bin/pip install -r requirements-dev.txt
cd web && npm install && cp .env.example .env.local   # then fill in .env.local
ollama pull qwen2.5:7b                                # if you use local AI
```

To run everything at once, from the repo root (it also needs `cloudflared` installed):

```bash
./start.sh        # builds and serves the site, plus the backend and a public link for your phone
./start.sh dev    # same, but reloads when you change code
```

It prints a laptop URL (http://localhost:3000) and a `trycloudflare.com` link to open on your phone. Phones only allow the microphone over HTTPS, so use that link (or a deployed URL) and not your laptop's LAN IP. Logs go to `.logs/`. After you change code in production mode, stop `start.sh` and start it again so it rebuilds.

If you'd rather run the pieces by hand:

```bash
.venv/bin/uvicorn main:app --reload --port 8000   # backend, API docs at localhost:8000/docs
cd web && npm run dev                             # website at localhost:3000
```

To deploy on Vercel, set the project's Root Directory to `web`.

## Settings (`web/.env.local`)

The full list with comments is in `web/.env.example`.

| Variable | What it's for |
| --- | --- |
| `LLM_PROVIDER` | `ollama` (the default: local, free, no key), `anthropic` or `gemini`. Server only. |
| `OLLAMA_MODEL` | Local text model, default `qwen2.5:7b`. Start Ollama with `OLLAMA_CONTEXT_LENGTH=16384`, or long recipe pages get cut off. |
| `OLLAMA_VISION_MODEL` | Photo model for camera help, for example `llava:7b`. Leave it blank to turn camera help off. |
| `ANTHROPIC_API_KEY` / `GEMINI_API_KEY` | Only needed with that provider. The models default to `claude-opus-5-5` and `gemini-3.8-flash`. |
| `NEXT_PUBLIC_AGENT_ID` | Your ElevenLabs agent's public id (`agent_...`). This is not a secret key. |
| `NEXT_PUBLIC_VOICE_IDLE_SECONDS` | Hang up after this many seconds of silence to save voice minutes. 0 stays connected. While hung up, callouts use the browser's own speech. |
| `NEXT_PUBLIC_API_URL` | Where the Python backend is. Leave it empty to use the built-in TypeScript version. `start.sh` sets it to `/py`. |

## Setting up the voice agent

In the ElevenLabs dashboard, create an agent and paste the system prompt and first message from `web/lib/voicePrompt.md`. The app fills in `{{recipe}}`, `{{schedule}}`, `{{current_step}}` and `{{allergies}}` when a session starts. Then add these **client tools**, using exactly these names and with "wait for response" ticked:

| Tool | Parameters | What it does |
| --- | --- | --- |
| `next_step` | none | Marks the step done (or starts its timer) and returns the next one |
| `previous_step` | none | Goes back a step |
| `repeat_step` | none | Reads the current step again |
| `replan` | `reason` (string) | Re-plans everything not done from now ("I'm behind") |
| `rewrite_step` | `problem` (string) | Rewrites the recipe around a problem, checked against allergies |
| `set_hands_free` | `on` (boolean) | Turns hands-free on or off |
| `resume` | none | Lets hands-free move on again after going back |

## Tests

```bash
cd web && npm test && npm run typecheck && npm run lint
.venv/bin/python -m pytest -q          # from the repo root
```

## Helper scripts

- `npm run cache-recipe -- <url>` saves a recipe into `web/data/import-cache/`, so the demo still works if the site blocks imports on the day. Add `--text recipe.txt` to save pasted text under that URL. The app has to be running.
- `npm run dishes-index` tags the photos in `web/public/dishes/` so the app can pick one for each dish. Name photos after what they show, for example `steamed-broccoli-bowl.jpg`.

## Known gaps

- Many big recipe sites (AllRecipes, Serious Eats, Budget Bytes) block server-side fetches with a 403. Those imports fall back to paste mode, which is why the demo recipes and the import cache exist.
- The countertop timer button has no firmware yet (`hardware/counter.ino` is empty). The app side is ready: with hands-free on, the button silences the buzzer, and with it off, the button acts as Done.
- Native notifications for a closed app go through Capacitor, but the iOS and Android projects haven't been generated (`npx cap add ios` / `android`) or tested on a device. In a browser, alerts only fire while the tab is open.

## License

MIT, see [LICENSE](LICENSE).
