#!/usr/bin/env bash
# Local (CPU) AI fallbacks: Kokoro TTS, plus WhisperX when the config needs it.
# Used when no Kaggle GPU is configured, or when the Kaggle server is unreachable.
set -e
pip3 install --quiet --upgrade pip
pip3 install --quiet numpy soundfile "misaki[en]" "kokoro>=0.9.4"
python3 -c "from kokoro import KPipeline; print('Kokoro OK')"
if [ "${NEED_WHISPERX:-false}" = "true" ]; then
  echo "Installing WhisperX for precise word alignment..."
  pip3 install --quiet whisperx || echo "⚠️ WhisperX install failed — syllable estimator will be used"
  python3 -c "import whisperx; print('WhisperX OK')" || true
fi
