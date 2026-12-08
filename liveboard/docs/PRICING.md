# LiveBoard: what an hour costs us, and what we charge

Prices are what LiveBoard's admin page holds (`server/admin.ts`, checked December 2026). Claude prices come from
Anthropic's model list; the Gemini and video prices are estimates from price pages. **Check them against your first real
invoices before quoting a customer**, and correct them on the admin page; the usage page then shows true costs.

| Model / service | Used for | Price |
|---|---|---|
| Claude Haiku 5.5 (default) | teaching: plans, drawings, notes | $0.10 in / $0.50 out per million tokens |
| Claude Sonnet 5.5 (worst case) | teaching | $2 / $10 per million tokens |
| Gemini 3.5 Flash Lite (default) | 3D models | $0.30 / $2.50 per million tokens |
| Gemini 3.5 Flash (worst case) | 3D models, backup | $1.50 / $9 per million tokens |
| Veo 3.1 Fast | video clips (8 s) | about $0.10 per second, so $0.80 a clip |
| Higgsfield (Seedance 2.0) | video clips (8 s) | about $0.25 per second, so $2.00 a clip |
| Narration | device voice | free |

## How one hour is made

One hour is 12 parts of 5 minutes. For each part:
- **Drawing and narration (Claude):** about 5,500 tokens in and up to 9,000 out.
- **3D model (Gemini),** only for parts the plan marks `3d` or `video3d` (about 70% at most): about 7,000 tokens in and up to 12,000 out.
- **Video,** only for `video3d` parts (about 30% at most): one 8-second clip.

On top of that, each hour can have:
- 4 student questions, each answered with a drawing and a 3D model;
- 3 uses of "Explain in 3D".

Each day also has its grilling questions, the course split into days, the day's plan, and the class notes: about $0.30 a day in the worst case.

The worst case assumes:
- every call uses the maximum output;
- 1 call in 3 is retried;
- nothing is reused.

| Setup | One part | One fresh hour |
|---|---|---|
| Worst case: Sonnet + Gemini Flash + Higgsfield | $0.84 | **$11.67** |
| Worst case: Sonnet + Gemini Flash + Veo Fast | $0.48 | **$7.35** |
| Defaults: Haiku + Flash Lite + Veo Fast | $0.28 | **$3.63** |
| A part or hour taught before ("♻️ Reuse saved designs" on) | $0 | **$0** |

Video is most of the cost. With Claude Opus 5.5 for teaching ($4 / $20), add about $1.60 to each fresh hour.

## Monthly subscriptions (per institution)

A **fresh hour** is an hour of teaching made new: a new topic, or reuse switched off. Teaching again from saved
designs is unlimited and does not count. Students, review links, class notes and the whiteboard are included.

| Plan | Fresh hours a month | Teachers | Our worst-case cost (Veo / Higgsfield + hosting) | **Price a month** |
|---|---|---|---|---|
| Starter | 25 | up to 10 | $225 / $340 | **$499** |
| School | 80 | up to 40 | $670 / $1,020 | **$1,499** |
| Institution | 250 | unlimited | $2,040 / $3,120 | **$4,499** |
| Extra fresh hours | per hour | | $7.50 / $12 | **$18** |

- Even if every hour is the most expensive kind, each plan keeps at least 1.4× margin. With the defaults and normal
  reuse, real costs are 3 to 6 times lower, so the margin is much higher.
- **Paying for a year:** 10 months' price for 12 months.
- **Spend guard:** set the monthly budget on the admin page to the plan's worst-case cost. Paid AI then stops before
  it can run over, and the class still runs on saved designs.
- Hosting allowance per month: Starter $40, School $80, Institution $200. This is one Node server plus Postgres;
  video files grow with use.
- The admin usage page records every call and every second of video per school. Use it to check these numbers and
  to bill extra hours.
