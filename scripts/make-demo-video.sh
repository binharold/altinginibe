#!/usr/bin/env bash
# Build an upload-ready captioned + locally narrated mobile demo video (390x844)
# from the local starknet-devnet recording and docs/DEMO_SCRIPT.md.
#
# Usage:
#   scripts/make-demo-video.sh            # record fresh devnet video, then narrate & caption
#   scripts/make-demo-video.sh --reuse    # reuse newest demo-output/demo-*.webm
#
# Optional environment variables:
#   DEMO_VOICE       macOS 'say' voice name (default: Samantha)
#   DEMO_RATE        macOS 'say' words per minute (default: 165)
#   DEMO_VOICE_DIR   directory with owner-recorded scene-1.* .. scene-7.* audio files
#
# Outputs (in git-ignored demo-output/):
#   demo-output/demo-final.mp4            H.264 + AAC, burned-in captions + voiceover
#   demo-output/demo-captions-only.mp4    H.264, burned-in captions, no audio
#   demo-output/demo-final.srt            synced SRT captions
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
export PATH="$HOME/.local/bin:$HOME/.asdf/shims:/opt/homebrew/bin:/usr/local/bin:$PATH"

REUSE=0
DEMO_VOICE="${DEMO_VOICE:-Samantha}"
DEMO_RATE="${DEMO_RATE:-165}"
DEMO_VOICE_DIR="${DEMO_VOICE_DIR:-}"

usage() {
  cat <<'EOF'
Usage: scripts/make-demo-video.sh [--reuse]

Options:
  --reuse    Reuse the newest demo-output/demo-*.webm instead of running scripts/record-demo.sh
  -h, --help Show this help message

Environment variables:
  DEMO_VOICE       macOS 'say' voice (default: Samantha)
  DEMO_RATE        macOS 'say' speaking rate in WPM (default: 165)
  DEMO_VOICE_DIR   Directory containing scene-1.* .. scene-7.* audio files to use instead of 'say'
EOF
}

while [ $# -gt 0 ]; do
  case "$1" in
    --reuse)
      REUSE=1
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "ERROR: Unknown argument: $1" >&2
      usage >&2
      exit 1
      ;;
  esac
done

die() { echo "ERROR: $*" >&2; exit 1; }

command -v node >/dev/null 2>&1 || die "node is required (run scripts/setup.sh)"

if ! git -C "$ROOT" check-ignore -q -- "$ROOT/demo-output/"; then
  die "demo-output/ must be git-ignored before generating video outputs"
fi

SCRIPT_DOC="$ROOT/docs/DEMO_SCRIPT.md"
[ -f "$SCRIPT_DOC" ] || die "Missing $SCRIPT_DOC"

HAS_SAY=0
HAS_FFMPEG=0
HAS_FFPROBE=0
command -v say >/dev/null 2>&1 && HAS_SAY=1
command -v ffmpeg >/dev/null 2>&1 && HAS_FFMPEG=1
command -v ffprobe >/dev/null 2>&1 && HAS_FFPROBE=1

if [ -z "$DEMO_VOICE_DIR" ] && [ "$HAS_SAY" -eq 0 ]; then
  echo "MISSING: macOS 'say' command not found — skipping local TTS voice-over; will build captions-only output." >&2
fi
if [ "$HAS_FFMPEG" -eq 0 ]; then
  echo "MISSING: 'ffmpeg' not found (install via 'brew install ffmpeg' or system package manager) — cannot encode MP4; will still write SRT captions." >&2
fi
if [ "$HAS_FFPROBE" -eq 0 ]; then
  echo "MISSING: 'ffprobe' not found (bundled with ffmpeg) — duration probing will use fallback estimates." >&2
fi

mkdir -p "$ROOT/demo-output"

# 1. Obtain source .webm (either fresh recording or newest existing file)
if [ "$REUSE" -eq 0 ]; then
  echo "==> Running scripts/record-demo.sh for a fresh devnet recording"
  bash "$ROOT/scripts/record-demo.sh"
fi

WEBM_FILE=""
latest_mtime=0
while IFS= read -r -d '' f; do
  if [ -f "$f" ]; then
    mtime="$(stat -f '%m' "$f" 2>/dev/null || stat -c '%Y' "$f" 2>/dev/null || echo 0)"
    if [ "$mtime" -ge "$latest_mtime" ]; then
      latest_mtime="$mtime"
      WEBM_FILE="$f"
    fi
  fi
done < <(find "$ROOT/demo-output" -maxdepth 1 -type f -name 'demo-*.webm' -print0)

if [ -z "$WEBM_FILE" ] || [ ! -f "$WEBM_FILE" ]; then
  if [ "$REUSE" -eq 1 ]; then
    die "No demo-output/demo-*.webm found to reuse. Run without --reuse first."
  else
    die "scripts/record-demo.sh did not produce demo-output/demo-*.webm"
  fi
fi

SCENES_JSON="${WEBM_FILE%.webm}.scenes.json"
echo "==> Using source recording: $WEBM_FILE"
if [ -f "$SCENES_JSON" ]; then
  echo "==> Found scene timing sidecar: $SCENES_JSON"
else
  echo "==> No scene timing sidecar found; will fall back to proportional scene splits"
fi

TMP_DIR="$(mktemp -d "${TMPDIR:-/tmp}/altinginibe-demo-video.XXXXXXXX")"
cleanup() {
  if [ -n "$TMP_DIR" ] && [ -d "$TMP_DIR" ]; then
    rm -rf -- "$TMP_DIR"
  fi
}
trap cleanup EXIT
trap 'cleanup; exit 130' INT
trap 'cleanup; exit 143' TERM

mkdir -p "$TMP_DIR/audio" "$TMP_DIR/overlays"

# 2. Parse scenes, voiceover lines, and captions directly from docs/DEMO_SCRIPT.md
PARSED_JSON="$TMP_DIR/parsed-scenes.json"
node - "$SCRIPT_DOC" "$PARSED_JSON" <<'NODE'
const fs = require("node:fs");
const [scriptPath, outPath] = process.argv.slice(2);
const md = fs.readFileSync(scriptPath, "utf8");

function parseClock(mmss) {
  const m = /^(\d+):(\d{2})$/.exec(mmss.trim());
  if (!m) return 0;
  return Number(m[1]) * 60 + Number(m[2]);
}

// Short honest caption notes for flows not shown in local devnet recording.
const honestNotes = {
  2: "(WhatsApp share sheet: shown by owner on device)",
  3: "(Passkey sign-in on testnet: shown by owner)",
};

const scenes = [];
for (const line of md.split(/\r?\n/)) {
  if (!line.startsWith("| **")) continue;
  const cols = line.slice(1, -1).split("|").map(s => s.trim());
  if (cols.length < 5) continue;
  const timeMatch = /(\d+:\d{2})\s*[–-]\s*(\d+:\d{2})/.exec(cols[0]);
  if (!timeMatch) continue;
  const sceneMatch = /(\d+)\.\s*([^*]+)/.exec(cols[1]);
  if (!sceneMatch) continue;

  const sceneNum = Number(sceneMatch[1]);
  const title = sceneMatch[2].trim();
  const scriptStartSec = parseClock(timeMatch[1]);
  const scriptEndSec = parseClock(timeMatch[2]);
  const voiceover = cols[3]
    .replace(/^"+|"+$/g, "")
    .replace(/`/g, "")
    .replace(/\s+/g, " ")
    .trim();

  const rawCapLines = cols[4]
    .split(/<br\s*\/?>/i)
    .map(s => s.replace(/`/g, "").replace(/\s+/g, " ").trim())
    .filter(Boolean);

  // Build 2-3 readable caption cues per scene.
  const captionCues = [...rawCapLines];
  if (honestNotes[sceneNum]) {
    captionCues.push(honestNotes[sceneNum]);
  }

  scenes.push({
    scene: sceneNum,
    title,
    scriptStartSec,
    scriptEndSec,
    scriptDur: Math.max(1, scriptEndSec - scriptStartSec),
    voiceover,
    captionCues,
  });
}

if (scenes.length === 0) {
  console.error("Failed to parse scene table from " + scriptPath);
  process.exit(1);
}

fs.writeFileSync(outPath, JSON.stringify({ scenes }, null, 2) + "\n", "utf8");
NODE

# 3. Generate per-scene voice-over audio (from DEMO_VOICE_DIR or macOS 'say')
HAS_AUDIO=0
SCENE_COUNT="$(node -e 'const d=require(process.argv[1]); console.log(d.scenes.length);' "$PARSED_JSON")"
AUDIO_META="$TMP_DIR/audio-meta.json"

probe_duration() {
  local file="$1"
  if [ "$HAS_FFPROBE" -eq 1 ]; then
    ffprobe -v error -show_entries format=duration -of default=noprint_wrappers=1:nokey=1 "$file" 2>/dev/null || true
  elif command -v afinfo >/dev/null 2>&1; then
    afinfo "$file" 2>/dev/null | awk '/estimated duration:/ {print $3; exit}' || true
  fi
}

if [ -n "$DEMO_VOICE_DIR" ]; then
  [ -d "$DEMO_VOICE_DIR" ] || die "DEMO_VOICE_DIR does not exist: $DEMO_VOICE_DIR"
  echo "==> Loading owner voice-over files from $DEMO_VOICE_DIR"
  HAS_AUDIO=1
  for i in $(seq 1 "$SCENE_COUNT"); do
    found=""
    for ext in wav aiff m4a mp3 flac ogg; do
      if [ -f "$DEMO_VOICE_DIR/scene-${i}.${ext}" ]; then
        found="$DEMO_VOICE_DIR/scene-${i}.${ext}"
        break
      fi
    done
    [ -n "$found" ] || die "Missing $DEMO_VOICE_DIR/scene-${i}.(wav|aiff|m4a|mp3|flac|ogg)"
    cp -- "$found" "$TMP_DIR/audio/scene-${i}.${found##*.}"
  done
elif [ "$HAS_SAY" -eq 1 ]; then
  echo "==> Generating local English voice-over with macOS 'say' (voice: $DEMO_VOICE, rate: ${DEMO_RATE} wpm)"
  HAS_AUDIO=1
  for i in $(seq 1 "$SCENE_COUNT"); do
    text="$(node -e 'const d=require(process.argv[1]); console.log(d.scenes[Number(process.argv[2])-1].voiceover);' "$PARSED_JSON" "$i")"
    out_aiff="$TMP_DIR/audio/scene-${i}.aiff"
    if ! say -v "$DEMO_VOICE" -r "$DEMO_RATE" -o "$out_aiff" -- "$text" 2>/dev/null; then
      echo "WARN: Voice '$DEMO_VOICE' unavailable; falling back to default macOS 'say' voice" >&2
      say -r "$DEMO_RATE" -o "$out_aiff" -- "$text"
    fi
  done
fi

# Collect audio file paths + measured durations into JSON
node - "$SCENE_COUNT" "$TMP_DIR/audio" "$HAS_AUDIO" "$AUDIO_META" <<'NODE'
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

const [countStr, audioDir, hasAudioStr, outPath] = process.argv.slice(2);
const count = Number(countStr);
const hasAudio = hasAudioStr === "1";

function probe(file) {
  try {
    const out = execFileSync("ffprobe", [
      "-v", "error", "-show_entries", "format=duration",
      "-of", "default=noprint_wrappers=1:nokey=1", file,
    ], { encoding: "utf8" }).trim();
    const v = Number(out);
    if (Number.isFinite(v) && v > 0) return v;
  } catch {}
  try {
    const out = execFileSync("afinfo", [file], { encoding: "utf8" });
    const m = /estimated duration:\s*([0-9.]+)/.exec(out);
    if (m) return Number(m[1]);
  } catch {}
  return 0;
}

const files = hasAudio ? fs.readdirSync(audioDir) : [];
const result = [];
for (let i = 1; i <= count; i++) {
  const match = files.find(f => f.startsWith(`scene-${i}.`));
  if (match) {
    const full = path.join(audioDir, match);
    result.push({ scene: i, file: full, durationSec: probe(full) });
  } else {
    result.push({ scene: i, file: null, durationSec: 0 });
  }
}
fs.writeFileSync(outPath, JSON.stringify({ hasAudio, items: result }, null, 2) + "\n", "utf8");
NODE

WEBM_DURATION="$(probe_duration "$WEBM_FILE")"
WEBM_DURATION="${WEBM_DURATION:-0}"

# 4. Build synced timeline plan and write demo-output/demo-final.srt
PLAN_JSON="$TMP_DIR/timeline-plan.json"
SRT_OUT="$ROOT/demo-output/demo-final.srt"

node - "$PARSED_JSON" "$AUDIO_META" "$SCENES_JSON" "$WEBM_DURATION" "$PLAN_JSON" "$SRT_OUT" <<'NODE'
const fs = require("node:fs");
const [parsedPath, audioPath, scenesJsonPath, webmDurStr, planPath, srtPath] = process.argv.slice(2);

const parsed = JSON.parse(fs.readFileSync(parsedPath, "utf8"));
const audio = JSON.parse(fs.readFileSync(audioPath, "utf8"));
const webmDur = Number(webmDurStr) || 0;

let recordedScenes = null;
if (fs.existsSync(scenesJsonPath)) {
  const raw = JSON.parse(fs.readFileSync(scenesJsonPath, "utf8"));
  if (Array.isArray(raw.scenes) && raw.scenes.length === parsed.scenes.length) {
    recordedScenes = raw.scenes;
  }
}

const totalScriptDur = parsed.scenes.reduce((acc, s) => acc + s.scriptDur, 0);
const sourceTotal = webmDur > 0 ? webmDur : totalScriptDur;

// Breathing gap after each scene's narration so transitions feel calm and readable.
const SCENE_BREATH_SEC = 1.2;

let cursorOut = 0;
let cursorFallback = 0;
const planScenes = [];
const srtCues = [];

for (let idx = 0; idx < parsed.scenes.length; idx++) {
  const sc = parsed.scenes[idx];
  const au = audio.items[idx];

  let srcStart;
  let srcEnd;
  if (recordedScenes) {
    srcStart = Math.max(0, Number(recordedScenes[idx].startSec));
    srcEnd = Number(recordedScenes[idx].endSec);
    if (webmDur > 0) {
      srcEnd = Math.min(webmDur, srcEnd);
      if (idx === parsed.scenes.length - 1 && webmDur > srcEnd) {
        srcEnd = webmDur;
      }
    }
  } else {
    const share = (sc.scriptDur / totalScriptDur) * sourceTotal;
    srcStart = cursorFallback;
    srcEnd = Math.min(sourceTotal, cursorFallback + share);
    cursorFallback = srcEnd;
  }

  const rawDur = Math.max(0.5, srcEnd - srcStart);
  const voiceDur = au.durationSec > 0 ? au.durationSec : 0;
  // Ensure each scene lasts at least as long as its narration (+ breathing pause),
  // or its script duration when running without audio (captions-only fallback).
  const minTargetDur = voiceDur > 0 ? voiceDur + SCENE_BREATH_SEC : Math.max(rawDur, sc.scriptDur);
  const finalDur = Number(Math.max(rawDur, minTargetDur).toFixed(3));
  const videoPad = Number(Math.max(0, finalDur - rawDur).toFixed(3));

  const outStart = Number(cursorOut.toFixed(3));
  const outEnd = Number((cursorOut + finalDur).toFixed(3));
  cursorOut = outEnd;

  planScenes.push({
    scene: sc.scene,
    title: sc.title,
    srcStart: Number(srcStart.toFixed(3)),
    srcEnd: Number(srcEnd.toFixed(3)),
    rawDur: Number(rawDur.toFixed(3)),
    voiceFile: au.file,
    voiceDur: Number(voiceDur.toFixed(3)),
    finalDur,
    videoPad,
    outStart,
    outEnd,
  });

  // Distribute caption cues across the scene's active window.
  const cues = sc.captionCues;
  const winStart = outStart + 0.25;
  const winEnd = Math.max(winStart + 0.5, outEnd - 0.35);
  const winDur = winEnd - winStart;
  const weights = cues.map(c => Math.max(18, c.length));
  const totalWeight = weights.reduce((a, b) => a + b, 0);
  let cueCursor = winStart;

  for (let cIdx = 0; cIdx < cues.length; cIdx++) {
    const frac = weights[cIdx] / totalWeight;
    const cStart = Number(cueCursor.toFixed(3));
    const cEnd = Number((cIdx === cues.length - 1 ? winEnd : cueCursor + winDur * frac).toFixed(3));
    cueCursor = cEnd;
    srtCues.push({
      index: srtCues.length + 1,
      scene: sc.scene,
      startSec: cStart,
      endSec: cEnd,
      text: cues[cIdx],
    });
  }
}

function fmtSrtTime(sec) {
  const msTotal = Math.max(0, Math.round(sec * 1000));
  const hours = Math.floor(msTotal / 3_600_000);
  const mins = Math.floor((msTotal % 3_600_000) / 60_000);
  const secs = Math.floor((msTotal % 60_000) / 1000);
  const ms = msTotal % 1000;
  return (
    String(hours).padStart(2, "0") + ":" +
    String(mins).padStart(2, "0") + ":" +
    String(secs).padStart(2, "0") + "," +
    String(ms).padStart(3, "0")
  );
}

const srtBody = srtCues
  .map(c => `${c.index}\n${fmtSrtTime(c.startSec)} --> ${fmtSrtTime(c.endSec)}\n${c.text}\n`)
  .join("\n");

fs.writeFileSync(srtPath, srtBody, "utf8");
fs.writeFileSync(planPath, JSON.stringify({
  hasAudio: audio.hasAudio,
  totalDurationSec: Number(cursorOut.toFixed(3)),
  scenes: planScenes,
  cues: srtCues,
}, null, 2) + "\n", "utf8");
NODE

echo "==> Wrote captions SRT: $SRT_OUT"

if [ "$HAS_FFMPEG" -eq 0 ]; then
  echo "==> Stopped after SRT generation because 'ffmpeg' is not installed." >&2
  exit 0
fi

# 5. Render transparent 390x844 caption overlay PNGs via Playwright Chromium
#    (works even when Homebrew ffmpeg is built without libass/libfreetype)
echo "==> Rendering crisp caption overlays (390x844)"
(
  cd "$ROOT/app"
  node - "$PLAN_JSON" "$TMP_DIR/overlays" <<'NODE'
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require("@playwright/test");

const [planPath, outDir] = process.argv.slice(2);
const plan = JSON.parse(fs.readFileSync(planPath, "utf8"));

function escapeHtml(s) {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

(async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    for (const cue of plan.cues) {
      const isNote = cue.text.startsWith("(") && cue.text.endsWith(")");
      const html = `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body {
    width: 390px;
    height: 844px;
    background: transparent;
    overflow: hidden;
    font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  }
  .wrap {
    position: absolute;
    left: 12px;
    right: 12px;
    bottom: 72px;
    display: flex;
    justify-content: center;
  }
  .pill {
    max-width: 366px;
    background: rgba(15, 23, 42, 0.90);
    color: ${isNote ? "#fde68a" : "#ffffff"};
    border: 1px solid rgba(255, 255, 255, 0.18);
    border-radius: 10px;
    padding: 8px 12px;
    font-size: 13.5px;
    font-weight: 600;
    line-height: 1.35;
    text-align: center;
    letter-spacing: 0.01em;
    box-shadow: 0 4px 14px rgba(0, 0, 0, 0.35);
    word-wrap: break-word;
  }
</style>
</head>
<body>
  <div class="wrap"><div class="pill">${escapeHtml(cue.text)}</div></div>
</body>
</html>`;
      await page.setContent(html, { waitUntil: "load" });
      await page.screenshot({
        path: path.join(outDir, `cue-${String(cue.index).padStart(3, "0")}.png`),
        omitBackground: true,
      });
    }
  } finally {
    await browser.close();
  }
})().catch(err => {
  console.error(err);
  process.exit(1);
});
NODE
)

# 6. Build synced silent video with per-scene freeze-frame padding
SYNCED_VIDEO="$TMP_DIR/synced-video.mp4"
VIDEO_FILTER="$TMP_DIR/video-sync.filter"
node - "$PLAN_JSON" "$VIDEO_FILTER" <<'NODE'
const fs = require("node:fs");
const [planPath, outPath] = process.argv.slice(2);
const plan = JSON.parse(fs.readFileSync(planPath, "utf8"));

const lines = [];
const labels = [];
for (let i = 0; i < plan.scenes.length; i++) {
  const s = plan.scenes[i];
  const padPart = s.videoPad > 0.02
    ? `,tpad=stop_mode=clone:stop_duration=${s.videoPad.toFixed(3)}`
    : "";
  lines.push(
    `[0:v]trim=start=${s.srcStart.toFixed(3)}:end=${s.srcEnd.toFixed(3)},setpts=PTS-STARTPTS,fps=30,scale=390:844:flags=lanczos${padPart},trim=duration=${s.finalDur.toFixed(3)},setpts=PTS-STARTPTS[v${i}]`
  );
  labels.push(`[v${i}]`);
}
lines.push(`${labels.join("")}concat=n=${plan.scenes.length}:v=1:a=0,format=yuv420p[vout]`);
fs.writeFileSync(outPath, lines.join(";\n") + "\n", "utf8");
NODE

echo "==> Syncing video scenes with freeze-frame padding"
VIDEO_FILTER_STR="$(cat "$VIDEO_FILTER")"
ffmpeg -y -v error -i "$WEBM_FILE" \
  -filter_complex "$VIDEO_FILTER_STR" \
  -map "[vout]" \
  -c:v libx264 -preset fast -crf 20 -pix_fmt yuv420p -an \
  "$SYNCED_VIDEO"

# 7. Burn in caption overlays -> demo-output/demo-captions-only.mp4
CAPTIONS_ONLY_MP4="$ROOT/demo-output/demo-captions-only.mp4"
OVERLAY_FILTER="$TMP_DIR/overlay.filter"
FFMPEG_OVERLAY_ARGS=()
FFMPEG_OVERLAY_ARGS+=(-y -v error -i "$SYNCED_VIDEO")

CUE_COUNT="$(node -e 'const d=require(process.argv[1]); console.log(d.cues.length);' "$PLAN_JSON")"
for i in $(seq 1 "$CUE_COUNT"); do
  png_path="$(printf '%s/cue-%03d.png' "$TMP_DIR/overlays" "$i")"
  FFMPEG_OVERLAY_ARGS+=(-i "$png_path")
done

node - "$PLAN_JSON" "$OVERLAY_FILTER" <<'NODE'
const fs = require("node:fs");
const [planPath, outPath] = process.argv.slice(2);
const plan = JSON.parse(fs.readFileSync(planPath, "utf8"));

const lines = [];
let prev = "[0:v]";
for (let i = 0; i < plan.cues.length; i++) {
  const c = plan.cues[i];
  const inp = `[${i + 1}:v]`;
  const next = i === plan.cues.length - 1 ? "[vcap]" : `[ov${i}]`;
  lines.push(
    `${prev}${inp}overlay=0:0:enable='between(t,${c.startSec.toFixed(3)},${c.endSec.toFixed(3)})'${next}`
  );
  prev = next;
}
fs.writeFileSync(outPath, lines.join(";\n") + "\n", "utf8");
NODE

echo "==> Burning in captions -> $CAPTIONS_ONLY_MP4"
OVERLAY_FILTER_STR="$(cat "$OVERLAY_FILTER")"
ffmpeg "${FFMPEG_OVERLAY_ARGS[@]}" \
  -filter_complex "$OVERLAY_FILTER_STR" \
  -map "[vcap]" \
  -c:v libx264 -preset medium -crf 20 -pix_fmt yuv420p -movflags +faststart -an \
  "$CAPTIONS_ONLY_MP4"

# 8. If audio is available, build synced AAC narration track -> demo-output/demo-final.mp4
FINAL_MP4="$ROOT/demo-output/demo-final.mp4"
if [ "$HAS_AUDIO" -eq 1 ]; then
  AUDIO_FILTER="$TMP_DIR/audio-sync.filter"
  FFMPEG_AUDIO_ARGS=()
  FFMPEG_AUDIO_ARGS+=(-y -v error)

  while IFS= read -r afile; do
    FFMPEG_AUDIO_ARGS+=(-i "$afile")
  done < <(node -e 'const d=require(process.argv[1]); for (const s of d.scenes) console.log(s.voiceFile);' "$PLAN_JSON")

  node - "$PLAN_JSON" "$AUDIO_FILTER" <<'NODE'
const fs = require("node:fs");
const [planPath, outPath] = process.argv.slice(2);
const plan = JSON.parse(fs.readFileSync(planPath, "utf8"));

const lines = [];
const labels = [];
for (let i = 0; i < plan.scenes.length; i++) {
  const s = plan.scenes[i];
  lines.push(
    `[${i}:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,apad,atrim=0:${s.finalDur.toFixed(3)},asetpts=PTS-STARTPTS[a${i}]`
  );
  labels.push(`[a${i}]`);
}
lines.push(`${labels.join("")}concat=n=${plan.scenes.length}:v=0:a=1[aout]`);
fs.writeFileSync(outPath, lines.join(";\n") + "\n", "utf8");
NODE

  SYNCED_AUDIO="$TMP_DIR/synced-audio.m4a"
  echo "==> Syncing per-scene voice-over audio"
  AUDIO_FILTER_STR="$(cat "$AUDIO_FILTER")"
  ffmpeg "${FFMPEG_AUDIO_ARGS[@]}" \
    -filter_complex "$AUDIO_FILTER_STR" \
    -map "[aout]" \
    -c:a aac -b:a 128k -ar 48000 -ac 2 \
    "$SYNCED_AUDIO"

  echo "==> Muxing final video -> $FINAL_MP4"
  ffmpeg -y -v error -i "$CAPTIONS_ONLY_MP4" -i "$SYNCED_AUDIO" \
    -map 0:v:0 -map 1:a:0 \
    -c:v copy -c:a copy -movflags +faststart -shortest \
    "$FINAL_MP4"
fi

echo ""
echo "==> Done!"
echo "    SRT captions:       $SRT_OUT"
echo "    Captions-only MP4:  $CAPTIONS_ONLY_MP4"
if [ "$HAS_AUDIO" -eq 1 ]; then
  echo "    Final narrated MP4: $FINAL_MP4"
  if [ "$HAS_FFPROBE" -eq 1 ]; then
    echo "==> ffprobe summary (demo-final.mp4):"
    ffprobe -v error -show_entries format=duration,size:stream=codec_type,codec_name,width,height \
      -of default=noprint_wrappers=1 "$FINAL_MP4"
  fi
else
  echo "    Final narrated MP4: (skipped — no 'say' and no DEMO_VOICE_DIR)"
fi
