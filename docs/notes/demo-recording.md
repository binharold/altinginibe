# Local Devnet Demo Recording & Captioned Video Pipeline

This workflow produces an upload-ready, mobile-viewport (`390×844`) demo video of the Savings Circle MVP on a fresh local `starknet-devnet` using **free local tools only** (Playwright Chromium, macOS `say`, and `ffmpeg`). No paid services, online TTS, or accounts are required.

## Quick start

### 1. Build the full narrated + captioned MP4 (end-to-end)

```bash
scripts/make-demo-video.sh
```

This runs `scripts/record-demo.sh` on a fresh ephemeral `starknet-devnet`, parses the scene voice-over and captions from `docs/DEMO_SCRIPT.md`, generates offline English narration via macOS `say`, syncs each scene with freeze-frame padding so picture and voice stay aligned, and renders:

- `demo-output/demo-final.mp4` — H.264 + AAC (`390×844`), burned-in captions + local voice-over
- `demo-output/demo-captions-only.mp4` — H.264 (`390×844`), burned-in captions, no audio
- `demo-output/demo-final.srt` — synced SRT subtitles

### 2. Reuse the newest recording (fast re-render)

```bash
scripts/make-demo-video.sh --reuse
```

Reuses the newest `demo-output/demo-*.webm` (and its matching `demo-*.scenes.json` timing sidecar if present) without re-running devnet or Playwright recording.

### 3. Record silent WebM only

```bash
scripts/record-demo.sh
```

Writes `demo-output/demo-<YYYYMMDD-HHMMSS>.webm` (silent VP9, `390×844`) plus `demo-output/demo-<YYYYMMDD-HHMMSS>.scenes.json` (per-scene start/end timestamps).

## Prerequisites & fallbacks

- Core (installed by `scripts/setup.sh`): `starknet-devnet`, `jq`, `curl`, `node`, `app/node_modules`, and Playwright Chromium headless shell (`cd app && npx playwright install --only-shell chromium`).
- Video & audio encoding: `ffmpeg` + `ffprobe` (e.g., `brew install ffmpeg`), plus built-in macOS `say` for offline TTS.
- **Missing-tool behavior:**
  - If `say` is missing (e.g., on Linux) and `DEMO_VOICE_DIR` is not set, `scripts/make-demo-video.sh` prints what is missing and still builds `demo-output/demo-final.srt` and `demo-output/demo-captions-only.mp4`.
  - If `ffmpeg` is missing, `scripts/make-demo-video.sh` prints what is missing and still writes `demo-output/demo-final.srt`.
- **Git safety:** `demo-output/` is listed in `.gitignore`, and both scripts refuse to run unless `git check-ignore` confirms it is ignored. Never commit generated video, audio, or frame files.

## How the owner can swap in their own voice

### Option A: Per-scene voice recordings (recommended — keeps exact scene sync)

Record 7 short clips following the `Voiceover` column in `docs/DEMO_SCRIPT.md` and save them in a local folder (outside the repo, or inside git-ignored `demo-output/`):

```text
my-voice/
  scene-1.m4a   # (or .wav, .aiff, .mp3, .flac, .ogg)
  scene-2.m4a
  scene-3.m4a
  scene-4.m4a
  scene-5.m4a
  scene-6.m4a
  scene-7.m4a
```

Then run:

```bash
DEMO_VOICE_DIR=/path/to/my-voice scripts/make-demo-video.sh --reuse
```

The script automatically re-times each scene's freeze-frame padding and SRT timestamps to match your recorded voice length.

### Option B: Single full-length voice-over track

Record one continuous voice-over while watching `demo-output/demo-captions-only.mp4`, then mux it in with `ffmpeg`:

```bash
ffmpeg -y -i demo-output/demo-captions-only.mp4 -i /path/to/my-voiceover.m4a \
  -map 0:v:0 -map 1:a:0 -c:v copy -c:a aac -b:a 128k -movflags +faststart -shortest \
  demo-output/demo-owner-voice.mp4
```

### Option C: Tune the built-in macOS `say` voice

```bash
DEMO_VOICE="Daniel" DEMO_RATE=160 scripts/make-demo-video.sh --reuse
```

Run `say -v '?'` on macOS to list available local voices.

## Devnet-only safety & test isolation

- `app/playwright.demo.config.ts` enforces the same local devnet guard as `app/playwright.config.ts` (`NEXT_PUBLIC_WALLET_MODE=devnet`, `NEXT_PUBLIC_STARKNET_NETWORK=devnet`, `127.0.0.1` RPC URL, and a temporary `METADATA_FILE`).
- `scripts/record-demo.sh` starts an isolated `starknet-devnet` on an ephemeral port, deploys contracts and seeds demo circles into a temporary deployment directory, runs `npx playwright test --config=playwright.demo.config.ts`, copies the `.webm` and `.scenes.json` outputs, and cleans up all temporary processes and files on exit.
- The recording spec (`app/e2e/demo-recording.demo.ts`) is **not** executed by `scripts/verify.sh`, default `playwright test` (which matches `*.spec.ts` / `*.test.ts`), or `vitest` (`src/**/*.test.ts`).

## Coverage against `docs/DEMO_SCRIPT.md`

| Scene | Status | Notes |
| --- | --- | --- |
| **1. Intro & Create Circle** | Covered | Creates `Family Tanda` (`3` members, `50 USDC/month`, organizer `Amina` `#0`) on `/create`, pausing on the MVP free software fee notice. |
| **2. Share Private Invite via WhatsApp** | Partially covered | Displays `/invite/<vault>`, the `#t=...` private invite link, the direct-transfer warning, and the WhatsApp/Telegram/SMS buttons (verifying their `href` targets). External share sheet is not opened; caption explicitly notes `(WhatsApp share sheet: shown by owner on device)`. |
| **3. Members Join** | Partially covered | Shows the pre-join privacy card (`1 / 3 members`, no member names) and joins `Mateo` (`#1`) and `Yuki` (`#2`) via the local test wallet persona switcher. Real passkey sign-in is not recorded on devnet; caption explicitly notes `(Passkey sign-in on testnet: shown by owner)`. |
| **4. Approve, Propose Order & Confirm On-Chain** | Covered | Amina approves Mateo and Yuki, proposes the fixed payout order & dates, shows `Start circle` disabled until all 3 confirm on-chain, then starts the circle. |
| **5. Contributions & Automatic Pot Release** | Covered | Shows Round 1 (`100 USDC` pot, Amina as `Recipient`), Mateo paying `50 USDC` (`1 of 2 payers paid`), and Yuki paying `50 USDC` to close Round 1 and release the pot to Amina in the same transaction bundle (`Round 2 of 3`). |
| **6. Home Screen & Group Status** | Covered | Opens the pre-seeded `active` circle (`Monthly Savings Circle`, 4 members, `100 USDC/month`, `Europe/London`) and scrolls through the summary banner, timezones, and `Group contributions` (`Paid`, `Recipient`, `Paid late`, `Late` badges). |
| **7. Closing Red Lines** | Covered | Scrolls to the footer (`Software fee: Free during MVP`, organizer holds the vault, no admin keys) and holds for closing narration. |
