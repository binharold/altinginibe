# Opt-In Silent Demo Screen Recording (Local Devnet)

This workflow records a silent, mobile-viewport (`390×844`) WebM walkthrough of the Savings Circle MVP on a fresh local `starknet-devnet`, so the owner only needs to add voiceover (and optional real-device clips) for the grant demo video.

## How to run

```bash
scripts/record-demo.sh
```

Prerequisites (installed by `scripts/setup.sh`):
- `starknet-devnet`, `jq`, `curl`, `node`, and `app/node_modules`
- Playwright Chromium headless shell (`cd app && npx playwright install --only-shell chromium`)
- Optional: `ffprobe` (prints the measured video duration after recording)

## Output

- **Path:** `demo-output/demo-<YYYYMMDD-HHMMSS>.webm`
- **Format:** Silent VP9 `.webm`, `390×844` mobile portrait resolution
- **Git safety:** `demo-output/` is listed in `.gitignore`, and `scripts/record-demo.sh` refuses to run unless `git check-ignore` confirms it is ignored. Never commit recorded videos.

## Devnet-only safety & test isolation

- `app/playwright.demo.config.ts` enforces the same local devnet guard as `app/playwright.config.ts` (`NEXT_PUBLIC_WALLET_MODE=devnet`, `NEXT_PUBLIC_STARKNET_NETWORK=devnet`, `127.0.0.1` RPC URL, and a temporary `METADATA_FILE`).
- `scripts/record-demo.sh` starts an isolated `starknet-devnet` on an ephemeral port, deploys contracts and seeds demo circles into a temporary deployment directory, runs `npx playwright test --config=playwright.demo.config.ts`, copies the `.webm` output, and cleans up all temporary processes and files on exit.
- The recording spec (`app/e2e/demo-recording.demo.ts`) is **not** executed by `scripts/verify.sh`, default `playwright test` (which matches `*.spec.ts` / `*.test.ts`), or `vitest` (`src/**/*.test.ts`).

## Coverage against `docs/DEMO_SCRIPT.md`

| Scene | Status | Notes |
| --- | --- | --- |
| **1. Intro & Create Circle** | Covered | Creates `Family Tanda` (`3` members, `50 USDC/month`, organizer `Amina` `#0`) on `/create`, pausing on the MVP free software fee notice. |
| **2. Share Private Invite via WhatsApp** | Partially covered | Displays `/invite/<vault>`, the `#t=...` private invite link, the direct-transfer warning, and the WhatsApp/Telegram/SMS buttons (verifying their `href` targets). **Skipped:** clicking/opening the external `wa.me` or phone share sheet. |
| **3. Members Join** | Partially covered | Shows the pre-join privacy card (`1 / 3 members`, no member names) and joins `Mateo` (`#1`) and `Yuki` (`#2`) via the local test wallet persona switcher. **Skipped:** real passkey sign-in (Starkzap + Cartridge Controller) and `Email sign-in` (disabled / coming soon). |
| **4. Approve, Propose Order & Confirm On-Chain** | Covered | Amina approves Mateo and Yuki, proposes the fixed payout order & dates, shows `Start circle` disabled until all 3 confirm on-chain, then starts the circle. |
| **5. Contributions & Automatic Pot Release** | Covered | Shows Round 1 (`100 USDC` pot, Amina as `Recipient`), Mateo paying `50 USDC` (`1 of 2 payers paid`), and Yuki paying `50 USDC` to close Round 1 and release the pot to Amina in the same transaction bundle (`Round 2 of 3`). |
| **6. Home Screen & Group Status** | Covered | Opens the pre-seeded `active` circle (`Monthly Savings Circle`, 4 members, `100 USDC/month`, `Europe/London`) and scrolls through the summary banner, timezones, and `Group contributions` (`Paid`, `Recipient`, `Paid late`, `Late` badges). |
| **7. Closing Red Lines** | Covered | Scrolls to the footer (`Software fee: Free during MVP`, organizer holds the vault, no admin keys) and holds for closing narration. |

## What the owner must add

1. **Voiceover & captions:** Record narration using `docs/DEMO_SCRIPT.md`. The raw silent capture runs ~70 seconds (`slowMo: 350` plus short scene pauses), so trim or hold frames in a video editor if pacing to the full 2:40 script.
2. **Real passkey sign-in clip (optional/recommended):** Splice in a short screen capture of signing in with a real passkey via Starkzap + Cartridge Controller on Sepolia once deployed, since local devnet uses the persona switcher.
3. **Phone share-sheet clip (optional):** If desired for Scene 2, splice in a 2-second clip showing the WhatsApp/Telegram/SMS share sheet on a phone or browser tab.
4. **Honesty disclosure:** Keep the note that local devnet footage uses MockUSDC test tokens and predeployed test accounts (no real money).
