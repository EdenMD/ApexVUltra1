# Voice samples for Chatterbox cloning

Put a clean 10–20 second recording of one voice here (WAV or MP3), e.g. `voices/me.wav`.
Tips: no music, no echo, one speaker, natural pace, the same mood you want in the video.

Use it per scene:
    tts: { text: '...', engine: 'chatterbox', voiceSample: './voices/me.wav' }

Or for every scene:
    defaults: { ttsEngine: 'chatterbox', chatterbox: { voiceSample: './voices/me.wav', exaggeration: 0.5, cfgWeight: 0.5 } }

A URL works too: voiceSample: 'https://files.catbox.moe/xxxx.wav'
Only clone voices you own or have permission to use.
