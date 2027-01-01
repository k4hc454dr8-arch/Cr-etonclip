#!/usr/bin/env bash
# Synchro labiale gratuite : SadTalker (Apache 2.0) anime le visage, Demucs (MIT) isole la voix. Tout est figé à une version précise.
set -euo pipefail
ICI="$(cd "$(dirname "$0")" && pwd)"; D="${SYNCHRO_DIR:-$HOME/synchro}"; export PATH="$HOME/.local/bin:$PATH"
[ -f "$D/pret-1" ] && exit 0
rm -rf "$D"; mkdir -p "$D"; cd "$D"
command -v uv >/dev/null || python3 -m pip install -q --user --break-system-packages uv
git init -q SadTalker; cd SadTalker; git fetch -q --depth 1 https://github.com/OpenTalker/SadTalker.git ede53c597821f74383b1e5d4d217b1a18d36197d; git checkout -q FETCH_HEAD
uv venv -q --python 3.11 "$D/v"; export VIRTUAL_ENV="$D/v" PATH="$D/v/bin:$PATH" BASICSR_EXT=False
uv pip install -q torch==2.8.0 torchvision==0.23.0 torchaudio==2.8.0 --index-url https://download.pytorch.org/whl/cpu
uv pip install -q --no-deps -r "$ICI/versions.txt"
curl -fsSL https://codeload.github.com/XPixelGroup/BasicSR/zip/8d56e3a045f9fb3e1d8872f92ee4a4f07f886b0a -o b.zip
echo "06fb24dd8d4debc9cf9d502a9eb81164018911c8d82b30662e179583761613f0  b.zip" | sha256sum -c --quiet; uv pip install -q --no-deps --no-build-isolation ./b.zip; rm b.zip
mkdir -p checkpoints gfpgan/weights; R=https://github.com/OpenTalker/SadTalker/releases/download/v0.0.2-rc; X=https://github.com/xinntao/facexlib/releases/download
pour() { curl -fsSL --retry 3 -o "$1" "$2"; }
for f in mapping_00109-model.pth.tar mapping_00229-model.pth.tar SadTalker_V0.0.2_256.safetensors; do pour checkpoints/$f $R/$f; done
pour gfpgan/weights/alignment_WFLW_4HG.pth $X/v0.1.0/alignment_WFLW_4HG.pth; pour gfpgan/weights/detection_Resnet50_Final.pth $X/v0.1.0/detection_Resnet50_Final.pth; pour gfpgan/weights/parsing_parsenet.pth $X/v0.2.2/parsing_parsenet.pth; pour gfpgan/weights/GFPGANv1.4.pth https://github.com/TencentARC/GFPGAN/releases/download/v1.3.0/GFPGANv1.4.pth
sha256sum -c --quiet "$ICI/modeles.sha256"
ffmpeg -v error -y -f lavfi -i sine=440:d=2 -ac 2 -ar 44100 "$D/t.wav"; python -m demucs -n htdemucs --two-stems vocals -o "$D/t" "$D/t.wav" >/dev/null 2>&1; rm -rf "$D/t" "$D/t.wav" # range le modèle de voix en mémoire
touch "$D/pret-1"
