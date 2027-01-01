#!/usr/bin/env bash
# chanter.sh photo musique début durée sortie.mp4 : la photo chante ce passage
set -euo pipefail
ICI="$(cd "$(dirname "$0")" && pwd)"
D="${SYNCHRO_DIR:-$HOME/synchro}"; export VIRTUAL_ENV="$D/v" PATH="$D/v/bin:$PATH"; T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
ffmpeg -v error -y -ss "$3" -t "$4" -i "$2" -ac 2 -ar 44100 "$T/m.wav"
python -m demucs -n htdemucs --two-stems vocals -o "$T/s" "$T/m.wav" >/dev/null 2>&1
ffmpeg -v error -y -i "$T/s/htdemucs/m/vocals.wav" -ac 1 -ar 16000 "$T/voix.wav"
ffmpeg -v error -y -i "$1" -vf "scale='if(gt(iw,ih),min(iw,1280),-2)':'if(gt(iw,ih),-2,min(ih,1280))'" -frames:v 1 "$T/p.png"
cd "$D/SadTalker"
if ! python "$ICI/rapide.py" --driven_audio "$T/voix.wav" --source_image "$T/p.png" --result_dir "$T/r" --result_name a.mp4 --cpu --size 256 --batch_size "${LOT:-2}" --preprocess full --still --expression_scale 1.45 > "$T/j" 2>&1; then
  grep -qi "can not detect\|no face\|landmark" "$T/j" && { echo "VISAGE"; exit 3; }; tail -c 400 "$T/j"; exit 1
fi
[ -f "$T/r/a.mp4" ] || { echo "VISAGE"; exit 3; }
ffmpeg -v error -y -i "$T/r/a.mp4" -an -vf "setpts=${PAS:-2}*PTS,scale=trunc(iw/2)*2:trunc(ih/2)*2,tpad=stop_mode=clone:stop_duration=1,minterpolate=fps=30:mi_mode=mci:mc_mode=aobmc:vsbmc=1" -t "$4" -c:v libx264 -preset veryfast -g 1 -crf 18 -pix_fmt yuv420p -movflags +faststart "$5"
