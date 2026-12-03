# Rotunda

**One door. Eight billion people.**

An idle game for a small group of friends. You run one revolving door: spin it, people come through, every one of them pays. Spend the money on upgrades until your corner shop has swallowed the city and all of humanity has passed through.

- **Spin:** draw circles on the door (or press **Push** / Space). Hand spins charge a flywheel that slowly winds down.
- **Upgrades:** Promotion (arrivals), Entry fare, Motor drive (idle spinning), Gearing (top speed), Wider door, Extra blades (2 → 10 compartments, with the blade shape changing as you add them), Group admission.
- **Bottlenecks:** throughput is the smaller of *people arriving* and *door capacity* (speed × compartments × people per compartment). A hint in the top-right corner tells you which one is holding you back.
- **Settings:** Corner shop → Boutique → Department store → Shopping centre → Headquarters tower → Business district → The whole city → Humanity. Each one adds a permanent income bonus for the rest of the run.
- **Reopen (rebirth):** from 25,000 people in a run, sell up and start again for **Spin Energy**. Spend it on perks (Momentum, Crowd pull, Head start, Self-starter, Bulk contracts, Night shift, Heavy flywheel). Every point you ever earn also adds 1% to all income.
- **Idle:** while you're away the motor keeps going at 50% efficiency for up to 8 hours. The Night shift perk raises both.
- **Accounts and leaderboard:** sign up with a name, password and invite code. The leaderboard ranks everyone by people let through all time.

## Run locally

```bash
cd rotunda
npm run dev          # http://localhost:8787  (no npm install needed)
```

Local accounts and saves go to `rotunda/.local-db.json`. Delete that file to start fresh.

```bash
npm run check        # game-logic and API tests
npm run sim          # balance simulator: how long a full game takes
```

## Architecture (AWS)

```
CloudFront (HTTPS, one URL)
  ├─ /*      → S3 bucket (static files, private via Origin Access Control)
  └─ /api/*  → Lambda function URL (Node.js 22, arm64) → DynamoDB (on-demand)
```

- **No build step, no dependencies.** The front end is plain ES modules. The Lambda only uses the AWS SDK that's built into the runtime.
- **Auth:** passwords are hashed with scrypt, and sessions are HMAC-signed tokens sent in the `X-Auth-Token` header. Sign-up needs an invite code.
- **Cost:** for a handful of players this sits inside the AWS free tier, or a few pence a month: on-demand DynamoDB, a Lambda call every 30 s per active player, and CloudFront PriceClass_100.

## Deploy / redeploy

You need the AWS CLI v2 and credentials that can manage S3, CloudFront, Lambda, IAM and DynamoDB.

```bash
cd rotunda
bash deploy/deploy.sh                 # region defaults to eu-west-2 (London)
AWS_REGION=us-east-1 bash deploy/deploy.sh
SIGNUP_CODE=mycode bash deploy/deploy.sh   # change the invite code
SIGNUP_CODE= bash deploy/deploy.sh         # open sign-up (no code)
```

The same command does the first deploy and every redeploy. It creates anything missing, then updates the Lambda code, uploads `web/` and clears the CloudFront cache. The first run takes 5–10 minutes while CloudFront deploys; later runs take about a minute. At the end it prints the URL and invite code.

The token secret and invite code are kept in `deploy/.env` (git-ignored). If you lose that file, the script reads them back from the live Lambda, so nobody gets logged out.

`bash deploy/teardown.sh` deletes everything, **including all saves**.

## Tweaking the numbers

**All balance lives in [`web/config.js`](web/config.js).** Each value has a comment. The main levers:

| What | Where |
| --- | --- |
| Upgrade prices | `upgrades.<id>.baseCost`, `growth` (price × growth per level) |
| Upgrade strength | `upgrades.<id>.effect` (a small function of the level) |
| Late-game wall | `costScaling` (higher = each run stalls sooner, so you reopen more often) |
| Settings and their thresholds | `tiers`, `tierBonus` |
| Rebirth reward | `rebirth.divisor`, `power`, `minPeople`, `passivePerPoint` |
| Perks | `perks.<id>` |
| Idle earnings | `offline.maxHours`, `offline.efficiency` |
| Hand spinning | `spin.handGain`, `friction`, `pushRotations` |

After changing anything, run `npm run sim` to see the pacing (a bot that plays well wins in about a day of play time with the current numbers), then `bash deploy/deploy.sh`.

**Watch out:** if two income multipliers each grow faster than about half their price growth (for example Promotion and Entry fare), the economy runs away and a game ends in minutes. The simulator will show it.

Saves only store levels, not prices, so balance changes apply to existing players straight away.
