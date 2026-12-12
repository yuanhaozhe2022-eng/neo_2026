# QuickCook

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
| `ANTHROPIC_API_KEY` | Claude for annotate / extract / rewrite. Server only. Model defaults to `claude-opus-5-5` (override with `ANTHROPIC_MODEL`). |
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
| `set_dinner_time` | `time` (string, "7pm") |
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
| Saved recipes and dinners | localStorage library, hearts, saved dinners, cooking notes read back on the dish's first step, "how did it turn out?" after cooking. The session survives a reload. |

Should/Stretch items (finder, camera, tuner, Instacart, Capacitor, …) aren't started.
