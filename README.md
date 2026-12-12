# Quick Cut

Hands-free sous chef: paste 2 or 3 recipes and a dinner time, get 1 timeline where every dish lands together, and cook by voice. Full plan in PLAN.md; business side in BUSINESS.md.

```
main.py          Python backend (FastAPI): /import /schedule /replan /check /scale /health. No AI.
tests/           pytest for main.py (scheduler matches the plan's table)
web/             Next.js 16 app (UI, LLM routes, voice)
  lib/types.ts       frozen data model (copied exactly from the plan)
  lib/schedule.ts    scheduler + replan + step sanitizer (same answers as main.py)
  lib/guardrails.ts  checkChange: allergens, ratios, baking lock
  lib/store.ts       cook session; every action returns the sentence the agent says
  lib/api.ts         uses main.py if NEXT_PUBLIC_API_URL is set, else the local TS versions
  lib/substitutions.ts  starter swap table, needs a check against a real reference (person B)
  lib/demo/*.json    rice + stir fry + broccoli, hand-written, work offline
  app/api/           import, extract (prompt 1), annotate (prompt 2), rewrite (prompt 3 + guardrails)
  components/        CookVoice (ElevenLabs), CookView, Timeline, ImportPanel, Library, Settings
```

## Run it

Backend (optional, the web app works without it):

```bash
python3 -m venv .venv && .venv/bin/pip install -r requirements-dev.txt
.venv/bin/uvicorn main:app --reload --port 8000      # docs at localhost:8000/docs
.venv/bin/python -m pytest -q tests
```

Web app (needs Node 20+):

```bash
cd web
cp .env.example .env.local    # fill in the keys
npm install
npm run dev                   # localhost:3000
npm test && npm run typecheck && npm run lint
```

Phones block the mic on plain HTTP: test on the Vercel URL (or an ngrok tunnel), never a LAN IP. On Vercel, set the project's Root Directory to `web`.

## Keys (web/.env.local)

| Variable | What |
| --- | --- |
| `LLM_PROVIDER` | `ollama` (default, local and free), `anthropic` or `gemini`. Picks the AI for every AI feature. Server only. |
| `OLLAMA_MODEL` | Local model, default `qwen2.5:7b` (`ollama pull qwen2.5:7b`). Ollama's default 4096-token context is too small for long pages: start Ollama with `OLLAMA_CONTEXT_LENGTH=16384`. |
| `OLLAMA_VISION_MODEL` | Model for camera help, e.g. `llava:7b`. Blank turns camera help off. |
| `ANTHROPIC_API_KEY` / `GEMINI_API_KEY` | Only with `LLM_PROVIDER=anthropic` / `gemini`. Models default to `claude-opus-5-5` / `gemini-3.8-flash`. |
| `NEXT_PUBLIC_AGENT_ID` | ElevenLabs public agent id |
| `NEXT_PUBLIC_VOICE_IDLE_SECONDS` | Hang up after this much silence to save voice minutes. 0 = stay connected. While hung up, callouts use the browser's own speech. |
| `NEXT_PUBLIC_API_URL` | Python backend URL, e.g. `http://localhost:8000`. Empty = use the TypeScript versions. |

## ElevenLabs agent setup

Paste the system prompt from PLAN.md ("Agent system prompt"). Create these **client tools** with exactly these names, tick **wait for response**:

| Tool | Params |
| --- | --- |
| `next_step`, `previous_step`, `repeat_step`, `step_done`, `im_behind`, `undo_change` | none |
| `get_amount` | `ingredient` (string) |
| `start_timer` | `label` (string), `minutes` (number) |
| `rewrite_recipe` | `problem` (string) |
| `set_dinner_time` | `time` (string: "7pm", "tomorrow at 7", "Saturday at 6", "Dec 24 at 6") |
| `find_saved` | `query` (string) |

Callouts ("start the rice now") are sent with `sendContextualUpdate("Tell the cook now: …")`. Test early that the agent speaks them without the user talking first (PLAN.md, Plan A vs Plan B).

## Status: Must features

| Must | State |
| --- | --- |
| Link import, clean recipe | JSON-LD import (TS route and main.py), LLM fallback, paste-text mode, rating badge. Many big sites (AllRecipes, Serious Eats, Budget Bytes) return 403 to server fetches, and those land in paste mode. Rely on the demo JSON for judging. |
| Multi-dish timeline + re-plan | Scheduler, timeline view, re-plan on done / "I'm behind", dinner moves later when needed. Waiting steps start a timer and finish on their own. |
| Voice cook mode with tools | 11 client tools wired to the store, idle hang-up, callouts. Not tested against a live agent (no agent id here). |
| Mid-cook rewrites | `/api/rewrite`: prompt 3, guardrails, 1 retry, then "I couldn't change this safely". Shows the change with Undo. Not run against the live API yet (no key here). |
| Allergies + trust rules | Allergy setting, checked in code on every rewrite and flagged on import. "Tested" vs "Modified, not tested yet" labels. |
| Screen awake + timer notifications | Wake Lock (taken again when the tab comes back), notifications through a service worker (Android needs it), vibration, manifest for Add to Home Screen. |

## Dinner date and native notifications

The Dinner tab has a date and a time picker (today, 7 PM by default), and the voice tool takes phrases like "tomorrow at 7" or "next Saturday at 6". The app sends `dinner_at` to the backend as a full ISO datetime with the timezone offset, for example `2026-12-13T19:00:00-05:00`. When the plan crosses midnight, the timeline puts the day on every row ("Fri 8:00 PM").

A browser tab can only notify while it's open, so the web build still alerts from the in-tab timer. Inside the Capacitor app (`@capacitor/local-notifications`), every future step start and timer end is handed to the OS with `schedule.at`, so a Friday "start thawing the turkey" fires even if the app is closed. The schedule is replaced whenever the plan or timers change, capped at the 60 soonest because iOS keeps 64 at most. This hasn't run on a device yet: the Capacitor iOS/Android projects aren't generated (`npx cap add ios` / `android`).
| Saved recipes and dinners | localStorage library, hearts, saved dinners, cooking notes read back on the dish's first step, "how did it turn out?" after cooking. The session survives a reload. |

Should/Stretch items (finder, camera, tuner, Instacart, Capacitor, …) aren't started.
