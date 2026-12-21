# Costs, sensitivity and pricing

All USD figures are scenario assumptions or research-baseline examples, not current quotes or validated project costs. Provider prices, taxes, FX, output settings and retries can change. Recheck official pricing before every production quote. No live paid jobs were run.

## Cost formula

Total project spend = language model input/output/cache/tool usage + asset API generations (including rejected attempts) + processing extras + video seconds/resolution/audio/attempts + speech chars/minutes + music/SFX + purchased licenses + cloud GPU hours/storage/egress + engine licensing + distribution fee + human labor. Local compute has no provider API charge but consumes electricity, hardware and time. Track accepted outputs, not just calls.

For one accepted output with independent acceptance probability p, uncapped expected attempts = 1/p, so expected raw spend approximately unit price / p. Real retries are not independent; cap attempts and model actual benchmark. Use worst-case quote reservation and settle real invoice amounts.

## Example 15–20 minute single-player horror project

The earlier research scenario assumed 50 unique props generated twice at $0.40 each, 50 retopo at $0.35, four rigs at $0.25, 20 retargets at $0.10, 30 seconds of video generated three times at $1.12 per 10 seconds, coding/agents $15–60 and audio $5–20. These are historical illustrative unit inputs from the conversation; they must be revalidated against exact SKU and current API docs (Tripo and fal).

| Item | Example arithmetic | USD |
|---|---|---:|
| Models | 50*2*0.40 | 40.00 |
| Retopology | 50*0.35 | 17.50 |
| Rig | 4*0.25 | 1.00 |
| Retarget | 20*0.10 | 2.00 |
| Video | 3*3*1.12 | 10.08 |
| Language/coding | estimate | 15–60 |
| Audio | estimate | 5–20 |
| Local build/render | external API only | 0 |
| Total | above | 90.58–150.58 |
| Steam Direct | separately if publishing | 100.00 |

Not included: taxes, hardware, paid kits, human correction, engine royalties, extra clips, cloud render, failed jobs beyond assumptions. Real production can be much more costly. Remove video line for native-only cinematic and reduce unique models by using licensed existing kit.

Example video comparison assumptions from earlier research: 10s Kling $1.12, Seedance $2.42, Veo $4.00 under particular model/settings; not verified as current price list. 30s accepted with three attempts: $10.08 / $21.78 / $36.00 respectively. Actual model selection, resolution/audio and duration restrictions matter. Source catalog https://fal.ai/models ; official Tripo site https://www.tripo3d.ai/ . Never hardcode these rates in the billing gateway.

## Hardware and local operating costs

Electricity = average kW under load * hours * user's electricity tariff. E.g. 0.45 kW * 40h = 18 kWh, multiply local tariff. GPU purchase and depreciation are separate. Cloud GPU = hourly rate * billed hours + storage/egress; compare to user-owned hardware and API per accepted result. Render idle time and failed downloads matter. Hardware cost not assumed free.

## Project-development budget

Founder with existing computer and coding-agent access: planning hypothesis $100–500 for controlled paid integration tests, domain approximately $10–30/year, early hosted services $20–100/mo at tiny usage; no salaries or hardware included. Fully local prototype may avoid hosting. Professional team, GPU test devices, legal, support and real production QA can raise costs into hundreds of thousands of USD. These are not vendor quotes, staffing estimates or guaranteed total.

## Managed business model

Community $0 software. Proposed Creator $19/mo, Pro $49/mo, Studio $99+/mo, credits separate. These are experiments, not validated willingness to pay. With 1,000 paying users, $19 subscription + $30 average credit revenue -> $49k monthly revenue. At 30% credit gross margin, $21k provider expense; $3k other assumed costs leaves $25k contribution before excluded salary, acquisition, tax, payment fees and refunds. Gross margin vs markup: 30% gross margin on $1 cost means price $1/0.7 = $1.4286, not $1.30. Avoid misleading profit claims.

Scenario sensitivity at 1k users/$19/$30: 15% credit margin leaves $23.5k before other expense, 30% $28k, 45% $32.5k. Subtract all actual overhead. Free users still create support costs. Model churn, payment failures, refund rates, provider price increases, concurrency, reserve balances and taxes. Track cost per accepted output and paid-user retention.

## Price registry and tests

Quote includes exact provider model, unit, currency, quantity, max attempts, tax/markup assumptions, pricing version and expiry. If rate changes mid-job, honor stated policy; do not exceed approved cap without approval. Verify duplicate webhooks, race conditions, partial usage, cancellation, zero-cost local job and refunded payment. Commercial resale rights must be verified before selling credits.
