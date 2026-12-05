# radar-restore-933

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/sadiomonro-boop/radar-restore-933/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/sadiomonro-boop/radar-restore-933/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

A program that reads the sealed DefiLlama snapshot and writes a dashboard ranking the 198 pre-token protocols worth farming next, each with a dollar-netted farm plan. Built fresh in this session from the v2 spec (a re-implementation, not a copy of v2's code).

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json>
```

`main.ts` writes `out/board.json`, `out/data.js`, copies `dashboard/` and `screenshots/` to `out/`, and writes `out/dossier.json` with the kit's `buildDossier`. Node 22 standard library only, no network, deterministic: two runs write identical bytes.

## The model

OLS fit of log(market cap) on [1, log(TVL), 7-day growth] over the 128 traded-token comparables in the snapshot. Implied value is the fitted median, with the implied/TVL ratio clamped to 0.5%–75%. Growth stays in the model because the blind tests keep it; age, category and chain count are dropped because they do not.

## Validation (recomputed at every run)

- Walk-forward R², three expanding windows ordered by listing date, vs a flat-median baseline.
- Leave-one-out RMSE vs the same baseline.
- 200 seeded bootstrap refits → a value interval and a rank range per row.

## Farm plans

Per-protocol economics: deposit by TVL tier, expected value = implied value × deposit / TVL, cash cost = $30 setup + $5 exit + $0.50 a day of gas, break-even deposit, $/hour. FARM when expected value clears twice the cost, THIN when it clears the cost, SKIP when it does not (a SKIP row carries a $0 deposit). Six dated steps per row.

## Files

- `main.ts` — entry point
- `lib/model.ts` — model, validation, board builder, farm plans
- `dashboard/` — the page (index.html, app.css, app.js)
- `screenshots/` — three JPEGs rendered from this dashboard
- `vendor/makefun-board.ts` — the kit's dossier library, byte for byte

---

<sub>Entered on [make.fun](https://make.fun/?ref=kpeyh02w&utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
