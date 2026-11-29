# HackaTUM SIXT API Explorer

A local explorer with a plain HTML/CSS/JavaScript frontend and a small TypeScript backend. Browse MCP tools, run editable examples, follow a guided booking flow, and try four gateway models while tracking estimated spending. The original Python CLI is also available below.

## Open the explorer

Install **Node.js 20.18+** (a current LTS version is recommended), then run:

```sh
./setup.sh   # first-time dependency installation and hidden API-key entry
./script.sh  # start the backend and open http://127.0.0.1:3210
```

The launcher installs locked dependencies when needed and offers setup if `.env` is missing. Keep the terminal open; Ctrl+C stops the server. Run `./setup.sh` again to change keys, then restart. Empty answers preserve existing keys. Setup preserves unrelated `.env` settings and restricts the file to your user. Set `PORT` in `.env` if 3210 is occupied.

- **Explore tools:** browse a grid of all 14 features, then open a feature to try it in a large detail panel. Essential inputs appear first; more options and technical details stay collapsed. Results show readable cards, facts, prices and next steps, with raw JSON available under **Technical response**. Click **Run example** to call the server. **Connect MCP** loads live schemas and instructions without executing tools; **Refresh tools** re-fetches the catalog.
- **Guided booking:** navigate each step manually. Select actual returned IDs with **Use value**, then click **Use selected values from results** in the next form. For pickup and return selection IDs, choose which field to reuse. No offer or ID is chosen automatically. Follow returned `next_step` instructions; steps may be skipped when the server auto-selects an option.
- **AI playground:** select `claude-haiku-5.5`, `azure/gpt-6.1-terra`, `vertex_ai/gemini-4-hydrogen`, or `azure/gpt-6-luna`. A prompt run sends one request with an output-token cap, a 60-second timeout, and no retries. It does not automatically call rental tools.
- **Budget & usage:** the initial budget is **$25**. Enter gateway prices in **USD per million input/output tokens**, plus any already-spent amount. Unknown prices stay unknown. The pre-run estimate uses prompt characters ÷ 4 plus the output cap; actual tokenization and billing can differ. Reported usage is recorded after each AI request, with price snapshots so changing prices does not rewrite history. Failed requests have unknown outcome/cost. Export usage as JSON.

The spending meter is **not the gateway balance**. It cannot see teammates or other applications. Unpriced calls are excluded from the numeric estimate and explicitly counted. Known tracked spend reaching the budget blocks further AI requests, but unknown costs, in-flight charges, tokenization, caching, reasoning or gateway fees mean this cannot guarantee a shared $25 cap. Direct MCP calls consume no LLM tokens; other MCP service charges are unverified.

Credentials stay in the backend. The server listens only on loopback, checks browser origins and a request token, and serves only the three public frontend files. MCP state is kept per browser session; **Reset MCP session** clears local forms and responses but does not undo server actions. Driver information and tool responses remain in memory. The shared local usage ledger is `.data/usage.json` (git-ignored); run only one explorer process against that file. AI prompts/responses are not persisted by this app. Remote services receive the inputs you explicitly send.

Booking confirmation requires a successful summary for the same draft, the exact total and offered consent IDs, plus a separate approval dialog. Cancellation requires reservation lookup, a cost preview and explicit approval. Approval tokens are bound to one exact request and consumed once. A mutation or final-action attempt invalidates previous review evidence even if it times out. Unsupported final-action response formats are blocked rather than guessed. The MCP server also validates its own booking rules.

```sh
npm run check  # TypeScript
npm test       # ledger, approval gates, DOM interactions and mock HTTP integration
```

Tests do not use paid model calls or create real reservations.

## Original Python CLI

Python 3.12 is available on this machine; the default `python3` is too old for these dependencies.

```sh
python3.12 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
cp .env.example .env
```

The installed environment is ready on this machine. `requirements.lock.txt` records its exact package versions; use `pip install -r requirements.lock.txt` when reproducing it on another machine.

Put your gateway API key in `LLM_GW_API_KEY` inside `.env`. This file is ignored by Git. Do not put the key into source code or a browser frontend. The gateway address is taken from the supplied hackathon slide. If your key belongs to another website, its address and authentication docs are needed instead.

```sh
.venv/bin/python starter.py info
.venv/bin/python starter.py tools
.venv/bin/python starter.py tools --json
.venv/bin/python starter.py locations "Munich Airport"
.venv/bin/python starter.py locations "München" --language de
.venv/bin/python starter.py models
.venv/bin/python starter.py chat "Give me three ideas for a car rental assistant."
```

`models` depends on whether the gateway implements model listing. If it does not, use the organizer's model list and set `LLM_MODEL` in `.env`. The default model name comes from the slide and has not been verified with a key.

Each chat command sends one request, caps the output at 512 tokens, uses a 60-second timeout, and disables automatic retries. The slide asks participants to stay below 60 requests/minute and 1M tokens/minute; these limits apply across your team/key. This starter does not implement a shared rate limiter: leave a delay between commands and avoid parallel scripts. A 429 means stop and wait.

## Two separate connections

1. **SIXT MCP** exposes structured rental tools. It currently allows unauthenticated discovery and location search; its initialization says the customer is not logged in. It does not itself provide a chat model.
2. **LLM gateway** accepts OpenAI-compatible chat requests with your gateway key. It generates language. The starter chat does not call MCP tools automatically.

The MCP client uses the official Python SDK's Streamable HTTP transport and session initialization. Dependencies stay on SDK v1 deliberately; the current upstream v2 API differs. Reference: https://github.com/modelcontextprotocol/python-sdk

## What the actual server exposes

Discovered on 28 November 2026. `mcp-tools.snapshot.json` preserves the complete tool schemas. Run `tools --json` for the live version.

| Area | Tools | What you can build |
| --- | --- | --- |
| Locations | SuggestLocations, SelectLocation | Search airports, cities, addresses and branches; choose pickup and return locations, including one-way trips |
| Offers | GetOffers | Search by dates/times, driver age, cars or trucks; filter electric, transmission, seats, bags, navigation and vehicle category; paginate or show cheapest/premium offers |
| Draft rental | CreateBooking | Turn a chosen offer into a draft |
| Mileage | GetMileagePlans, ConfigureMileagePlan | Compare included mileage and excess-mileage charges |
| Protection and extras | GetProtectionPackages, GetAddOns, ConfigureAddOns | Explain protection/deductibles and configure offered extras such as child seats or GPS |
| Driver | ConfigureDriver | Supply required driver and contact details; fields may depend on location |
| Review and reserve | GetBookingSummary, ConfirmBooking | Show the total and terms, collect consent, then reserve after explicit approval |
| Existing reservation | GetBooking, CancelBooking | Look up a reservation using its number, last name and email; preview cancellation cost and cancel after approval |

There are **14 tools** in the observed catalog. Some descriptions mention `GetMyBookings`, but that tool is **not exposed** here. Account login, general account reservation listing, reservation modification, payment processing, fleet telemetry, route planning, and emissions estimates are not exposed by this catalog. They would require another source or API. Vehicle categories do not guarantee a specific make/model.

## Booking sequence and constraints

Follow initialization instructions and each result's `next_step`:

```text
SuggestLocations → user chooses → SelectLocation (pickup/return)
→ GetOffers → user chooses → CreateBooking
→ GetMileagePlans → ConfigureMileagePlan (unless auto_selected)
→ GetProtectionPackages → ConfigureAddOns (protection)
→ GetAddOns → ConfigureAddOns (extras)
→ ConfigureDriver → GetBookingSummary → explicit approval → ConfirmBooking
```

The server's initialization explicitly requires driver details for this unauthenticated flow, although some tool descriptions assume a logged-in customer. Prefer the active session instructions and returned missing-field/next-step information. Never invent location, offer, booking or consent IDs.

Offers expire quickly; the server says drafts expire about 60 minutes after GetOffers. Restart from GetOffers when expiry is reported. Show the summary, price and terms before confirming; pass the exact agreed total and required consent IDs. The service says payment is at pickup. A staging hostname alone does not establish that reservations are harmless test data.

Cancellation requires GetBooking first, then CancelBooking with `confirmed=false` to preview the cost. Show that cost and obtain explicit agreement before calling with `confirmed=true` and the agreed amount/currency.

The starter intentionally only exposes discovery and location search through MCP. It makes no reservations or cancellations.

## Ideas to consider tomorrow

- **Natural-language rental finder:** collect dates, location, passenger/luggage needs and budget, then present matching live offers. A useful first demo can stop before creating a draft.
- **Family or group assistant:** translate seats, bags and child-seat needs into filters and available extras.
- **Electric rental finder:** surface electric offers and explain supplied rental details. Charging stations/range-aware routes need additional data.
- **Mileage/protection explainer:** compare real plan costs and deductibles in plain language, using tool results for every price.
- **Multilingual booking guide:** walk through the server's booking flow, preserving the user's choices and collecting missing details.
- **Reservation support assistant:** retrieve an existing booking and explain cancellation costs before seeking approval.

For an agent later, bridge MCP tool schemas into gateway function calls, execute requested tools on the backend, and feed results back to the model. First verify that your chosen gateway model supports tool calling. Keep the explorer’s confirmation gates and session state, then add a bounded tool loop and team-wide throttling. The current AI playground sends text prompts only.

## Validation status

Verified: CLI help, missing-key handling, MCP initialization, discovery of all 14 tools, and a live Munich Airport location search returning `BRANCH:11`. No booking was created. Gateway authentication/chat requires your local API key and cannot be verified from the slide alone.

Explorer verification: TypeScript and JavaScript syntax checks, shell syntax checks, 14 automated tests covering approval/cost logic, overview navigation, readable results, full approval terms, DOM interactions and HTTP integration against mock MCP/gateway services. The hidden-key setup flow was tested in a separate temporary directory, including file permissions. Live gateway calls and visual browser review remain unverified; browser automation was unavailable in this session.
# LinAI


## Local agent demos

Run `npm run demo`, then open either demo:

- **[Negotiation demo](http://127.0.0.1:3210/demo)**: an inbox with three customer agents, real Poisson valuations, scripted offers and counteroffers, an acceptance curve, user approval gates, and estimated net benefit after simulated arrival.
- **[LinAI auction](http://127.0.0.1:3210/linai)**: a one-minute presentation with six operations-agent assessment steps and a sequential valuation checklist. Leo bids €50, Amy bids €40, Leo bids €35, and Amy withdraws. The popup simulates pressing Accept, then shows €89.48 gross relocation value minus €35 cashback as €54.48 estimated net benefit. The return is scheduled; arrival remains pending.

Both demos reuse the deterministic Poisson model with simulated stock and demand. Public auction bids stay within its cashback limit. Personal schedules and minimum compensation remain outside the public auction payload. All conversations, approvals, and booking changes are simulated; no LLM, live MCP, or database calls are made. The demos use the presentation's bot artwork and dark/orange theme, and are linked from the explorer navigation.

Use `npm run check` and `npm test` for local validation. Browser visual review was unavailable in this session.
