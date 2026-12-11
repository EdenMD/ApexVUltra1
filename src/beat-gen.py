#!/usr/bin/env python3
"""
beat-gen.py — APEX Engine Beat Generator v1.0
══════════════════════════════════════════════════════════════════════════

Generates a complete beat as a WAV file + a beat-timeline JSON file.
Called by the engine as a subprocess — no GUI, no daemon, fully headless.

Pipeline:
  1. Python generates MIDI via midiutil (pure Python, zero install)
  2. FluidSynth renders MIDI → WAV using a bundled/downloaded GM SoundFont
  3. Outputs: beat.wav  +  beat-timeline.json

beat-timeline.json format (used by layers for beat-sync):
  {
    "bpm": 140,
    "bars": 8,
    "beatDur": 0.4286,      # seconds per beat
    "totalDur": 13.714,     # total seconds
    "events": [
      { "t": 0.000, "type": "kick",   "bar": 0, "beat": 0, "velocity": 120 },
      { "t": 0.214, "type": "hihat",  "bar": 0, "beat": 0.5, "velocity": 80 },
      { "t": 0.429, "type": "snare",  "bar": 0, "beat": 1, "velocity": 100 },
      ...
    ]
  }

Usage (called by JS engine):
  python3 beat-gen.py <params_json_stdin>

Params JSON:
  {
    "outWav":    "/path/to/beat.wav",
    "outJson":   "/path/to/beat-timeline.json",
    "bpm":       140,
    "bars":      8,
    "genre":     "hiphop",
    "key":       "Cmin",
    "layers":    ["kick","snare","hihat","bass","melody"],
    "swing":     0.1,
    "reverb":    0.2,
    "soundfont": "/path/to/font.sf2"
  }

Genres: hiphop | trap | lofi | cinematic | edm | afrobeats | drill
Keys:   Cmaj | Cmin | Dmin | Amin | Fmaj | Gmaj | Emaj (etc)
"""

import sys, os, json, math, random, subprocess, tempfile, urllib.request

# ── midiutil — pure Python, no C deps ───────────────────────────────────────
try:
    from midiutil import MIDIFile
except ImportError:
    subprocess.run([sys.executable, '-m', 'pip', 'install', 'midiutil', '--break-system-packages', '-q'],
                   capture_output=True)
    from midiutil import MIDIFile

# ════════════════════════════════════════════════════════════════════════════
# GENRE PATTERNS
# Each genre defines:
#   kick   — list of beat positions (0=beat1, 1=beat2 etc, 0.5=off-beat)
#   snare  — beat positions
#   hihat  — beat positions (higher density)
#   openhat— beat positions (sparse)
#   bass   — list of (beat_pos, midi_note, duration_beats, velocity)
#   melody — list of (beat_pos, scale_degree, duration_beats, velocity)
#   groove — swing amount override (0=straight, 0.15=laid back, 0.3=heavy swing)
# ════════════════════════════════════════════════════════════════════════════

GENRE_PATTERNS = {
    'hiphop': {
        'kick':    [0, 0.75, 2.5, 3.25],
        'snare':   [1, 3],
        'hihat':   [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5],
        'openhat': [0.5, 2.5],
        'groove':  0.12,
        'bass_pattern': [(0,0,1.5,110),(2,0,0.5,100),(2.5,7,0.5,90),(3.25,-5,0.75,105)],
        'melody_pattern':[(0,0,0.5,80),(1,2,0.5,75),(1.5,4,0.5,70),(2,5,1.0,85),(3,2,0.5,75)],
    },
    'trap': {
        'kick':    [0, 0, 1.5, 2.75, 3.5],  # double kick on 0
        'snare':   [1, 3],
        'hihat':   [i*0.25 for i in range(16)],  # 16th note hats
        'openhat': [],
        'groove':  0.0,
        'bass_pattern': [(0,0,2.0,120),(2,-5,0.5,110),(2.5,0,0.5,100),(3.5,-7,0.5,115)],
        'melody_pattern':[(0,0,1.0,90),(1.5,4,0.5,80),(2,7,0.5,85),(3,-2,1.0,80)],
    },
    'lofi': {
        'kick':    [0, 2.5],
        'snare':   [1, 3],
        'hihat':   [0, 0.75, 1.5, 2.25, 3.0, 3.75],
        'openhat': [0.5],
        'groove':  0.20,
        'bass_pattern': [(0,0,2.0,85),(2,-5,0.5,75),(3,-3,1.0,80)],
        'melody_pattern':[(0,0,1.0,65),(1,4,0.5,60),(2,2,1.0,65),(3,5,0.5,60),(3.5,7,0.5,55)],
    },
    'cinematic': {
        'kick':    [0, 2],
        'snare':   [],
        'hihat':   [],
        'openhat': [],
        'perc':    [1, 3],
        'groove':  0.0,
        'bass_pattern': [(0,0,4.0,100),(4,-5,2.0,90),(6,-7,2.0,85)],  # 2-bar
        'melody_pattern':[(0,0,2.0,80),(2,4,1.0,75),(3,7,1.0,85),(4,5,4.0,90)],
    },
    'edm': {
        'kick':    [0, 1, 2, 3],  # 4-on-the-floor
        'snare':   [1, 3],
        'hihat':   [0.25, 0.75, 1.25, 1.75, 2.25, 2.75, 3.25, 3.75],
        'openhat': [0.5, 1.5, 2.5, 3.5],
        'groove':  0.0,
        'bass_pattern': [(0,0,0.5,120),(0.5,-12,0.5,110),(1,0,0.5,120),(2,-5,0.5,115),(3,0,1.0,120)],
        'melody_pattern':[(0,0,0.25,90),(0.5,4,0.25,85),(1,7,0.25,90),(1.5,9,0.25,80),(2,7,0.5,85),(3,4,1.0,90)],
    },
    'afrobeats': {
        'kick':    [0, 0.75, 2, 2.75],
        'snare':   [1, 3],
        'hihat':   [0, 0.25, 0.75, 1, 1.5, 2, 2.25, 2.75, 3, 3.5],
        'openhat': [0.5, 2.5],
        'groove':  0.08,
        'bass_pattern': [(0,0,1.0,110),(1,-5,0.5,100),(2,0,1.0,110),(3,-3,0.5,105),(3.5,-7,0.5,95)],
        'melody_pattern':[(0,0,0.5,85),(0.5,2,0.5,80),(1,4,0.5,85),(2,5,0.5,80),(2.5,7,0.5,85),(3,5,1.0,90)],
    },
    'drill': {
        'kick':    [0, 0.5, 1.75, 2.5, 3.25],
        'snare':   [1, 3],
        'hihat':   [i*0.25 for i in range(16)],
        'openhat': [1.5, 3.5],
        'groove':  0.0,
        'bass_pattern': [(0,0,1.0,120),(1,-7,0.5,110),(2,0,1.0,115),(3,-5,0.5,110),(3.5,-12,0.5,105)],
        'melody_pattern':[(0,0,0.5,90),(1,2,0.5,85),(1.5,3,0.5,80),(2,-2,0.5,85),(3,0,1.0,90)],
    },
    'military': {
        # Rudimental marching-band cadence: steady bass drum on every beat,
        # a busy 16th-note snare roll (the actual "drumline" texture), and
        # rim-click accents on the off-beats standing in for stick clicks /
        # tenor drum hits. No hi-hat at all — traditional marching
        # percussion doesn't use one, and including it reads as "hip-hop
        # beat with a marching snare" rather than an actual cadence.
        # Strictly on-grid (groove: 0.0) — cadences are drilled dead straight,
        # swing/groove would undercut the effect entirely.
        'kick':    [0, 1, 2, 3],
        'snare':   [0, 0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.25, 2.5, 2.75, 3, 3.25, 3.5, 3.75],
        'hihat':   [],
        'openhat': [],
        'perc':    [],
        'rim':     [0.5, 1.5, 2.5, 3.5],  # rim-click accents on the off-beats (Side Stick, not bongo)
        'groove':  0.0,
        # Punchy root-note bass on every beat — a sousaphone/bass-drum-doubling feel.
        'bass_pattern': [(0,0,1.0,120),(1,0,1.0,110),(2,0,1.0,120),(3,0,1.0,110)],
        # Bright ascending fanfare figure — pairs with the brass melody instrument below.
        'melody_pattern':[(0,0,0.5,100),(0.5,4,0.5,95),(1,7,1.0,105),(2,0,0.5,100),(2.5,4,0.5,95),(3,7,1.0,110)],
    },
}

# ════════════════════════════════════════════════════════════════════════════
# SCALE / KEY SYSTEM
# ════════════════════════════════════════════════════════════════════════════

SCALES = {
    'major':     [0,2,4,5,7,9,11],
    'minor':     [0,2,3,5,7,8,10],
    'dorian':    [0,2,3,5,7,9,10],
    'phrygian':  [0,1,3,5,7,8,10],
    'mixolydian':[0,2,4,5,7,9,10],
    'pentatonic_minor': [0,3,5,7,10],
    'pentatonic_major': [0,2,4,7,9],
}

NOTE_MAP = {'C':60,'D':62,'E':64,'F':65,'G':67,'A':69,'B':71,
            'Db':61,'Eb':63,'Gb':66,'Ab':68,'Bb':70,
            'C#':61,'D#':63,'F#':66,'G#':68,'A#':70}

def parse_key(key_str):
    """Parse 'Cmin', 'Amin', 'Fmaj', 'Ddorian' etc → (root_midi, scale_intervals)"""
    key_str = key_str.strip()
    for suffix, scale_name in [('maj','major'),('min','minor'),('dorian','dorian'),
                                 ('phrygian','phrygian'),('mixolydian','mixolydian'),
                                 ('pentatonic','pentatonic_minor')]:
        if key_str.lower().endswith(suffix):
            root_name = key_str[:-len(suffix)]
            root_midi = NOTE_MAP.get(root_name, NOTE_MAP.get(root_name.capitalize(), 60))
            return root_midi, SCALES[scale_name]
    # Default: treat as minor if no suffix recognised
    root_midi = NOTE_MAP.get(key_str, NOTE_MAP.get(key_str[:1], 60))
    return root_midi, SCALES['minor']

def scale_degree_to_midi(degree, root_midi, scale, octave=4):
    """Map a scale degree (0=root, 1=2nd, etc) to a MIDI note number."""
    scale_len = len(scale)
    oct_shift = degree // scale_len
    deg       = degree % scale_len
    # Handle negative degrees (bass notes going down)
    if degree < 0:
        oct_shift = -((-degree - 1) // scale_len + 1)
        deg       = (degree % scale_len + scale_len) % scale_len
    return root_midi + oct_shift * 12 + scale[deg] + (octave - 4) * 12

# ════════════════════════════════════════════════════════════════════════════
# GM DRUM MAP (channel 9)
# ════════════════════════════════════════════════════════════════════════════
DRUM_MAP = {
    'kick':    36,   # Bass Drum 1
    'snare':   38,   # Acoustic Snare
    'clap':    39,   # Hand Clap
    'hihat':   42,   # Closed Hi-Hat
    'openhat': 46,   # Open Hi-Hat
    'ride':    51,   # Ride Cymbal 1
    'crash':   49,   # Crash Cymbal 1
    'perc':    63,   # High Bongo
    'rim':     37,   # Side Stick
    'shaker':  82,   # Shaker
}

# GM instrument program numbers
INSTRUMENT_MAP = {
    'bass':    33,   # Acoustic Bass (fingered)
    'melody':  0,    # Acoustic Grand Piano — change per genre below
}

MELODY_INSTRUMENTS = {
    'hiphop':    81,  # Lead 2 (sawtooth)
    'trap':      80,  # Lead 1 (square) — 808-ish lead
    'lofi':       0,  # Piano
    'cinematic':49,   # String Ensemble 2
    'edm':       81,  # Lead sawtooth
    'afrobeats': 24,  # Acoustic Guitar (nylon) — marimba-like vibe
    'drill':     80,  # Square lead
    'military':  61,  # Brass Section — fanfare feel
}

# ════════════════════════════════════════════════════════════════════════════
# FULL GENERAL MIDI INSTRUMENT MAP (all 128 GM1 program numbers)
# The soundfont already contains every one of these — INSTRUMENT_MAP and
# MELODY_INSTRUMENTS above only ever used 2-3 of them. This is what actually
# exposes the rest: any config can now set `output.beat.instruments` to pick
# any GM instrument by name for the bass/melody/pad/fx tracks, e.g.
# `instruments: { bass: 'violin', melody: 'trumpet' }`. Names are matched
# case-insensitively with spaces/hyphens/parentheses normalized to
# underscores, so 'Acoustic Guitar (nylon)', 'acoustic-guitar-nylon', and
# 'acoustic_guitar_nylon' all resolve the same way. Raw integers 0-127 are
# also accepted directly for anyone who already knows GM program numbers.
# ════════════════════════════════════════════════════════════════════════════
GM_INSTRUMENTS = {
    # Piano
    'acoustic_grand_piano': 0, 'bright_acoustic_piano': 1, 'electric_grand_piano': 2,
    'honky_tonk_piano': 3, 'electric_piano_1': 4, 'electric_piano_2': 5,
    'harpsichord': 6, 'clavinet': 7,
    # Chromatic Percussion
    'celesta': 8, 'glockenspiel': 9, 'music_box': 10, 'vibraphone': 11,
    'marimba': 12, 'xylophone': 13, 'tubular_bells': 14, 'dulcimer': 15,
    # Organ
    'drawbar_organ': 16, 'percussive_organ': 17, 'rock_organ': 18,
    'church_organ': 19, 'reed_organ': 20, 'accordion': 21, 'harmonica': 22,
    'tango_accordion': 23,
    # Guitar
    'acoustic_guitar_nylon': 24, 'acoustic_guitar_steel': 25,
    'electric_guitar_jazz': 26, 'electric_guitar_clean': 27,
    'electric_guitar_muted': 28, 'overdriven_guitar': 29,
    'distortion_guitar': 30, 'guitar_harmonics': 31,
    # Bass
    'acoustic_bass': 32, 'electric_bass_finger': 33, 'electric_bass_pick': 34,
    'fretless_bass': 35, 'slap_bass_1': 36, 'slap_bass_2': 37,
    'synth_bass_1': 38, 'synth_bass_2': 39,
    # Strings
    'violin': 40, 'viola': 41, 'cello': 42, 'contrabass': 43,
    'tremolo_strings': 44, 'pizzicato_strings': 45, 'orchestral_harp': 46,
    'timpani': 47,
    # Ensemble
    'string_ensemble_1': 48, 'string_ensemble_2': 49, 'synth_strings_1': 50,
    'synth_strings_2': 51, 'choir_aahs': 52, 'voice_oohs': 53,
    'synth_choir': 54, 'orchestra_hit': 55,
    # Brass
    'trumpet': 56, 'trombone': 57, 'tuba': 58, 'muted_trumpet': 59,
    'french_horn': 60, 'brass_section': 61, 'synth_brass_1': 62,
    'synth_brass_2': 63,
    # Reed
    'soprano_sax': 64, 'alto_sax': 65, 'tenor_sax': 66, 'baritone_sax': 67,
    'oboe': 68, 'english_horn': 69, 'bassoon': 70, 'clarinet': 71,
    # Pipe
    'piccolo': 72, 'flute': 73, 'recorder': 74, 'pan_flute': 75,
    'blown_bottle': 76, 'shakuhachi': 77, 'whistle': 78, 'ocarina': 79,
    # Synth Lead
    'lead_1_square': 80, 'lead_2_sawtooth': 81, 'lead_3_calliope': 82,
    'lead_4_chiff': 83, 'lead_5_charang': 84, 'lead_6_voice': 85,
    'lead_7_fifths': 86, 'lead_8_bass_and_lead': 87,
    # Synth Pad
    'pad_1_new_age': 88, 'pad_2_warm': 89, 'pad_3_polysynth': 90,
    'pad_4_choir': 91, 'pad_5_bowed': 92, 'pad_6_metallic': 93,
    'pad_7_halo': 94, 'pad_8_sweep': 95,
    # Synth FX
    'fx_1_rain': 96, 'fx_2_soundtrack': 97, 'fx_3_crystal': 98,
    'fx_4_atmosphere': 99, 'fx_5_brightness': 100, 'fx_6_goblins': 101,
    'fx_7_echoes': 102, 'fx_8_sci_fi': 103,
    # Ethnic
    'sitar': 104, 'banjo': 105, 'shamisen': 106, 'koto': 107,
    'kalimba': 108, 'bagpipe': 109, 'fiddle': 110, 'shanai': 111,
    # Percussive
    'tinkle_bell': 112, 'agogo': 113, 'steel_drums': 114, 'woodblock': 115,
    'taiko_drum': 116, 'melodic_tom': 117, 'synth_drum': 118,
    'reverse_cymbal': 119,
    # Sound FX
    'guitar_fret_noise': 120, 'breath_noise': 121, 'seashore': 122,
    'bird_tweet': 123, 'telephone_ring': 124, 'helicopter': 125,
    'applause': 126, 'gunshot': 127,
    # A few convenience aliases for common asks
    'strings': 48, 'string_section': 48, 'orchestra': 48,
    'sax': 65, 'saxophone': 65, 'guitar': 25, 'organ': 19,
    'piano': 0, 'bass': 33, 'horn': 60, 'brass': 61,
}

def resolve_instrument(value, default_program):
    """Resolve a config instrument value (name string OR raw 0-127 program
    number) to a GM program number. Unrecognized names fall back to
    `default_program` with a warning, rather than crashing generation."""
    if value is None:
        return default_program
    if isinstance(value, (int, float)):
        prog = int(value)
        if 0 <= prog <= 127:
            return prog
        print(f"[BeatGen] ⚠ instrument program {prog} out of range 0-127 — using default {default_program}")
        return default_program
    key = str(value).strip().lower()
    key = key.replace('(', '').replace(')', '').replace('-', '_').replace(' ', '_')
    if key in GM_INSTRUMENTS:
        return GM_INSTRUMENTS[key]
    print(f"[BeatGen] ⚠ Unknown instrument \"{value}\" — using default (program {default_program}). "
          f"See GM_INSTRUMENTS in beat-gen.py for all valid names.")
    return default_program

# ════════════════════════════════════════════════════════════════════════════
# SOUNDFONT MANAGEMENT
# Downloads a free GM SoundFont if none is present
# ════════════════════════════════════════════════════════════════════════════

SF2_URLS = [
    # GeneralUser GS — high quality, ~30MB, CC license
    'https://github.com/fd00/yabridge-nightly/releases/download/latest/GeneralUser_GS_1.471.sf2',
    # Fluid R3 GM — standard GM font, ~142MB
    'https://github.com/bzamecnik/midi2audio/releases/download/v0.1.1/FluidR3_GM.sf2',
    # TimGM6mb — tiny 6MB fallback, lower quality but always works
    'https://sourceforge.net/projects/timidity/files/SoundFonts/TimGM6mb/TimGM6mb.sf2/download',
]

def ensure_soundfont(sf2_path_hint, work_dir):
    """Return path to a valid .sf2 file, downloading if needed."""
    # 1. Try hint path
    if sf2_path_hint and os.path.exists(sf2_path_hint):
        return sf2_path_hint

    # 2. Try system locations
    system_sf2 = [
        '/usr/share/sounds/sf2/FluidR3_GM.sf2',
        '/usr/share/sounds/sf2/default.sf2',
        '/usr/share/soundfonts/FluidR3_GM.sf2',
        '/usr/share/soundfonts/default.sf2',
    ]
    for p in system_sf2:
        if os.path.exists(p):
            print(f'[BeatGen] SoundFont: {p}', flush=True)
            return p

    # 3. Try apt install (fluidsynth usually ships fluid-soundfont-gm)
    sf2_cache = os.path.join(work_dir, 'fluid-gm.sf2')
    if os.path.exists(sf2_cache):
        return sf2_cache

    print('[BeatGen] Installing fluidsynth + fluid-soundfont-gm...', flush=True)
    # FIX: install the fluidsynth BINARY as well as the soundfont package.
    # Previously only fluid-soundfont-gm was installed which provides the .sf2
    # samples but NOT the fluidsynth synthesiser binary — causing FileNotFoundError.
    subprocess.run(['sudo', 'apt-get', 'install', '-y', '-q',
                    'fluidsynth', 'fluid-soundfont-gm'],
                   capture_output=True, timeout=180)
    for p in system_sf2:
        if os.path.exists(p):
            return p

    # 4. Download smallest usable SF2
    print('[BeatGen] Downloading fallback SoundFont (~6MB)...', flush=True)
    for url in SF2_URLS:
        try:
            req = urllib.request.Request(url, headers={'User-Agent':'ApexEngine/1.0'})
            with urllib.request.urlopen(req, timeout=60) as r:
                data = r.read()
            if len(data) > 100_000:
                with open(sf2_cache, 'wb') as f:
                    f.write(data)
                print(f'[BeatGen] Downloaded {len(data)//1024}KB SoundFont', flush=True)
                return sf2_cache
        except Exception as e:
            print(f'[BeatGen] SF2 URL failed: {e}', flush=True)

    return None  # Give up — FluidSynth will use its built-in default

# ════════════════════════════════════════════════════════════════════════════
# MIDI GENERATION
# ════════════════════════════════════════════════════════════════════════════

def apply_swing(beat_pos, swing, beats_per_bar=4):
    """Apply swing to off-beat positions (0.5, 1.5, 2.5, etc)."""
    if swing == 0:
        return beat_pos
    frac = beat_pos % 1
    # Only swing 8th-note off-beats (frac ≈ 0.5)
    if abs(frac - 0.5) < 0.05:
        return math.floor(beat_pos) + 0.5 + swing * 0.5
    return beat_pos

def generate_midi(params, out_mid_path):
    """Generate a complete beat MIDI file. Returns list of beat events."""
    bpm         = params.get('bpm', 140)
    bars        = params.get('bars', 8)
    genre       = params.get('genre', 'hiphop').lower()
    key_str     = params.get('key', 'Cmin')
    layers      = params.get('layers', ['kick','snare','hihat','bass','melody'])
    swing_param = params.get('swing', None)  # override pattern swing

    pattern   = GENRE_PATTERNS.get(genre, GENRE_PATTERNS['hiphop'])
    root_midi, scale = parse_key(key_str)
    swing     = swing_param if swing_param is not None else pattern.get('groove', 0.0)
    bpb       = 4  # beats per bar
    beat_dur  = 60.0 / bpm  # seconds per beat

    # MIDI setup — 5 tracks: drums, bass, melody, chord pad, FX
    num_tracks = 5
    midi = MIDIFile(num_tracks, deinterleave=False)
    for t in range(num_tracks):
        midi.addTempo(t, 0, bpm)

    DRUM_TRACK  = 0; DRUM_CH  = 9
    BASS_TRACK  = 1; BASS_CH  = 0
    MEL_TRACK   = 2; MEL_CH   = 1
    PAD_TRACK   = 3; PAD_CH   = 2
    FX_TRACK    = 4; FX_CH    = 3

    # Set instruments — config-level overrides (output.beat.instruments) take
    # priority over the genre defaults; anything not overridden behaves
    # exactly as before.
    instrument_overrides = params.get('instruments', {}) or {}
    bass_prog = resolve_instrument(instrument_overrides.get('bass'),  INSTRUMENT_MAP['bass'])
    mel_prog  = resolve_instrument(instrument_overrides.get('melody'), MELODY_INSTRUMENTS.get(genre, 0))
    pad_prog  = resolve_instrument(instrument_overrides.get('pad'),  48)  # String Ensemble 1
    fx_prog   = resolve_instrument(instrument_overrides.get('fx'),   95)  # Pad 8 (sweep)

    midi.addProgramChange(BASS_TRACK, BASS_CH,  0, bass_prog)
    midi.addProgramChange(MEL_TRACK,  MEL_CH,   0, mel_prog)
    midi.addProgramChange(PAD_TRACK,  PAD_CH,   0, pad_prog)
    midi.addProgramChange(FX_TRACK,   FX_CH,    0, fx_prog)

    events = []  # Will be returned for timeline JSON

    # ── DRUMS ──────────────────────────────────────────────────────────────
    if any(d in layers for d in ['kick','snare','hihat','drums']):
        for bar in range(bars):
            bar_start = bar * bpb  # in beats (MIDI time)

            # Kick
            if 'kick' in layers or 'drums' in layers:
                for pos in pattern.get('kick', []):
                    t_midi = bar_start + apply_swing(pos, 0)  # kick: no swing
                    vel    = random.randint(100, 127)
                    midi.addNote(DRUM_TRACK, DRUM_CH, DRUM_MAP['kick'], t_midi, 0.5, vel)
                    events.append({
                        't':   (bar * bpb + pos) * beat_dur,
                        'type':'kick', 'bar':bar, 'beat':pos, 'velocity':vel
                    })

            # Snare / clap
            if 'snare' in layers or 'drums' in layers:
                for pos in pattern.get('snare', []):
                    t_midi = bar_start + pos
                    vel    = random.randint(90, 115)
                    drum_note = DRUM_MAP['clap'] if genre in ('trap','drill') else DRUM_MAP['snare']
                    midi.addNote(DRUM_TRACK, DRUM_CH, drum_note, t_midi, 0.5, vel)
                    # Add snare layer too for weight
                    if genre in ('trap','drill'):
                        midi.addNote(DRUM_TRACK, DRUM_CH, DRUM_MAP['snare'], t_midi, 0.5, vel-10)
                    events.append({
                        't':   (bar * bpb + pos) * beat_dur,
                        'type':'snare', 'bar':bar, 'beat':pos, 'velocity':vel
                    })

            # Hi-hat
            if 'hihat' in layers or 'drums' in layers:
                for pos in pattern.get('hihat', []):
                    t_midi = bar_start + apply_swing(pos, swing)
                    # Velocity variation — accents on beat positions
                    vel    = random.randint(55, 85)
                    if pos % 1 == 0: vel = random.randint(70, 95)  # stronger on beats
                    midi.addNote(DRUM_TRACK, DRUM_CH, DRUM_MAP['hihat'], t_midi, 0.22, vel)

                for pos in pattern.get('openhat', []):
                    t_midi = bar_start + apply_swing(pos, swing)
                    vel    = random.randint(60, 85)
                    midi.addNote(DRUM_TRACK, DRUM_CH, DRUM_MAP['openhat'], t_midi, 0.4, vel)

                # Extra percussion for afrobeats / cinematic
                for pos in pattern.get('perc', []):
                    t_midi = bar_start + pos
                    vel    = random.randint(70, 100)
                    midi.addNote(DRUM_TRACK, DRUM_CH, DRUM_MAP['perc'], t_midi, 0.4, vel)

                # Rim-click accents (Side Stick) — used by the military cadence
                # genre for that "drumline stick click" texture; distinct from
                # 'perc' above (which is a bongo sound, wrong timbre for this).
                for pos in pattern.get('rim', []):
                    t_midi = bar_start + pos
                    vel    = random.randint(75, 100)
                    midi.addNote(DRUM_TRACK, DRUM_CH, DRUM_MAP['rim'], t_midi, 0.15, vel)

    # ── BASS ───────────────────────────────────────────────────────────────
    if 'bass' in layers:
        bass_oct = 2  # Bass octave
        # Pattern repeats every bar
        for bar in range(bars):
            bar_start = bar * bpb
            # Slight variation every 2 bars
            variation = (bar // 2) % 3

            for pos, degree, dur_beats, vel in pattern.get('bass_pattern', []):
                # Apply chord progression variation
                deg_shift = [0, -5, -7][variation]  # root, 4th, 5th
                if bar % 4 == 3: deg_shift = -7  # resolve on bar 4
                midi_note = scale_degree_to_midi(degree, root_midi, scale, octave=bass_oct)
                t_midi    = bar_start + apply_swing(pos, swing * 0.5)
                vel_var   = max(60, min(127, vel + random.randint(-8, 8)))
                midi.addNote(BASS_TRACK, BASS_CH, midi_note, t_midi, dur_beats * 0.92, vel_var)

    # ── MELODY ─────────────────────────────────────────────────────────────
    if 'melody' in layers:
        mel_oct = 5
        for bar in range(bars):
            # Only play melody every other bar for space (esp. lofi/cinematic)
            if genre in ('lofi', 'cinematic') and bar % 2 != 0:
                continue
            bar_start = bar * bpb
            # Slight melodic variation per 4-bar section
            phrase = bar // 4

            for pos, degree, dur_beats, vel in pattern.get('melody_pattern', []):
                # Transpose melody up a step on phrase 2
                deg_shift = phrase * 2
                midi_note = scale_degree_to_midi(degree + deg_shift, root_midi, scale, octave=mel_oct)
                t_midi    = bar_start + apply_swing(pos, swing * 0.8)
                vel_var   = max(55, min(110, vel + random.randint(-10, 10)))
                midi.addNote(MEL_TRACK, MEL_CH, midi_note, t_midi, dur_beats * 0.88, vel_var)

    # ── CHORD PAD (cinematic / lofi only) ──────────────────────────────────
    if genre in ('cinematic', 'lofi', 'edm') and 'melody' in layers:
        chord_oct = 4
        # Simple 4-chord progression — I, VI, III, VII
        chord_prog = [0, -3, 4, -5]  # degrees
        chord_len  = max(1, bars // 4)

        for ci, root_deg in enumerate(chord_prog):
            start_bar = ci * chord_len
            if start_bar >= bars: break
            # Build a triad from scale degrees
            chord_notes = []
            for interval in [0, 2, 4]:  # root, 3rd, 5th of scale degree
                midi_note = scale_degree_to_midi(root_deg + interval, root_midi, scale, octave=chord_oct)
                chord_notes.append(midi_note)

            t_midi = start_bar * bpb
            dur    = chord_len * bpb * 0.95
            for note in chord_notes:
                midi.addNote(PAD_TRACK, PAD_CH, note, t_midi, dur, 55)

    # ── Write MIDI ──────────────────────────────────────────────────────────
    with open(out_mid_path, 'wb') as f:
        midi.writeFile(f)

    total_dur = bars * bpb * beat_dur
    events.sort(key=lambda e: e['t'])

    return events, total_dur, beat_dur

# ════════════════════════════════════════════════════════════════════════════
# MAIN
# ════════════════════════════════════════════════════════════════════════════

def main():
    params = json.loads(sys.stdin.read())

    out_wav  = params['outWav']
    out_json = params['outJson']
    work_dir = os.path.dirname(out_wav) or '.'
    os.makedirs(work_dir, exist_ok=True)

    bpm  = params.get('bpm', 140)
    bars = params.get('bars', 8)

    # 1. Generate MIDI
    mid_path = out_wav.replace('.wav', '.mid')
    print(f'[BeatGen] Generating MIDI — genre={params.get("genre","hiphop")} bpm={bpm} bars={bars} key={params.get("key","Cmin")}', flush=True)
    events, total_dur, beat_dur = generate_midi(params, mid_path)
    print(f'[BeatGen] MIDI written: {mid_path} ({len(events)} events)', flush=True)

    # 2. Ensure SoundFont
    sf2 = ensure_soundfont(params.get('soundfont'), work_dir)
    if not sf2:
        # Last resort: try to render with fluidsynth's default (may or may not work)
        print('[BeatGen] WARNING: No SoundFont found — using FluidSynth default', flush=True)

    # 3. Render MIDI → WAV with FluidSynth
    print('[BeatGen] Rendering WAV via FluidSynth...', flush=True)

    # FIX: wrap entire FluidSynth section in try/except.
    # If the fluidsynth binary is missing, subprocess.run raises FileNotFoundError
    # (not a non-zero returncode) — this was crashing the whole script at line 484.
    fluidsynth_ok = False
    try:
        # Check binary exists before attempting
        which = subprocess.run(['which', 'fluidsynth'], capture_output=True)
        if which.returncode != 0:
            raise FileNotFoundError('fluidsynth binary not found after install attempt')

        fs_cmd = ['fluidsynth', '-ni']
        if sf2:
            fs_cmd += [sf2]
        fs_cmd += [mid_path, '-F', out_wav, '-r', '44100']

        reverb = params.get('reverb', 0.2)
        if reverb > 0:
            fs_cmd += ['--reverb=yes', f'--reverb-room={reverb:.2f}']
        else:
            fs_cmd += ['--reverb=no']

        result = subprocess.run(fs_cmd, capture_output=True, timeout=120)
        if result.returncode == 0 and os.path.exists(out_wav) and os.path.getsize(out_wav) > 1000:
            fluidsynth_ok = True
        else:
            err = result.stderr.decode(errors='replace')[:300]
            print(f'[BeatGen] FluidSynth returned {result.returncode}: {err}', flush=True)
            # Alternate argument order (older FluidSynth versions)
            alt_cmd = f'fluidsynth -ni -F "{out_wav}" -r 44100 {sf2 or ""} "{mid_path}" 2>/dev/null'
            os.system(alt_cmd)
            if os.path.exists(out_wav) and os.path.getsize(out_wav) > 1000:
                fluidsynth_ok = True

    except (FileNotFoundError, OSError, subprocess.TimeoutExpired) as e:
        print(f'[BeatGen] FluidSynth unavailable: {e}', flush=True)

    if not fluidsynth_ok:
        # Final fallback: use FFmpeg sine synthesis (no SoundFont needed)
        print('[BeatGen] FluidSynth failed — generating FFmpeg synthetic beat', flush=True)
        generate_ffmpeg_fallback(params, events, beat_dur, total_dur, out_wav)

    # 4. Apply post-processing (compression, EQ)
    if os.path.exists(out_wav) and os.path.getsize(out_wav) > 1000:
        apply_mastering(out_wav, params.get('genre', 'hiphop'))
        file_size_kb = os.path.getsize(out_wav) // 1024
        print(f'[BeatGen] WAV ready: {out_wav} ({file_size_kb}KB)', flush=True)

    # 5. Write timeline JSON
    timeline = {
        'bpm':      bpm,
        'bars':     bars,
        'beatDur':  round(beat_dur, 6),
        'totalDur': round(total_dur, 4),
        'genre':    params.get('genre', 'hiphop'),
        'key':      params.get('key', 'Cmin'),
        'events':   events,
    }
    with open(out_json, 'w') as f:
        json.dump(timeline, f, indent=2)
    print(f'[BeatGen] Timeline JSON: {out_json}', flush=True)
    print('OK', flush=True)

def apply_mastering(wav_path, genre):
    """Apply light mastering: EQ + compression + normalize."""
    tmp = wav_path + '.master.wav'
    # Genre-specific EQ
    eq_map = {
        'trap':      'equalizer=f=200:t=q:w=1:g=-3,equalizer=f=5000:t=q:w=1:g=2',
        'lofi':      'equalizer=f=8000:t=q:w=1:g=-6,equalizer=f=100:t=q:w=1:g=3',
        'cinematic': 'equalizer=f=60:t=q:w=0.5:g=2,equalizer=f=10000:t=q:w=1:g=1',
        'edm':       'equalizer=f=60:t=q:w=1:g=3,equalizer=f=8000:t=q:w=1:g=3',
        'hiphop':    'equalizer=f=80:t=q:w=1:g=2,equalizer=f=3000:t=q:w=1:g=1',
        'afrobeats': 'equalizer=f=100:t=q:w=1:g=2,equalizer=f=4000:t=q:w=1:g=2',
        'drill':     'equalizer=f=60:t=q:w=1:g=3,equalizer=f=2000:t=q:w=1:g=1',
    }
    eq = eq_map.get(genre, 'equalizer=f=100:t=q:w=1:g=1')
    cmd = (f'ffmpeg -y -i "{wav_path}" -af '
           f'"{eq},acompressor=threshold=0.3:ratio=4:attack=5:release=50,'
           f'loudnorm=I=-14:TP=-1:LRA=7" '
           f'"{tmp}" 2>/dev/null')
    if os.system(cmd) == 0 and os.path.exists(tmp) and os.path.getsize(tmp) > 1000:
        os.replace(tmp, wav_path)

def generate_ffmpeg_fallback(params, events, beat_dur, total_dur, out_wav):
    """Generate a minimal beat using FFmpeg sine waves — no SoundFont needed."""
    bpm   = params.get('bpm', 140)
    genre = params.get('genre', 'hiphop')

    # Build FFmpeg inputs from beat events
    kick_times  = [e['t'] for e in events if e['type'] == 'kick']
    snare_times = [e['t'] for e in events if e['type'] == 'snare']

    inputs = []
    filters = []
    idx = 0

    # Kick — low sine burst
    for t in kick_times:
        ms = int(t * 1000)
        f = f'-f lavfi -i "sine=f=60:d=0.12:r=44100"'
        inputs.append(f)
        filters.append(f'[{idx}:a]adelay={ms}|{ms},volume=0.8[k{idx}]')
        idx += 1

    # Snare — noise burst
    for t in snare_times:
        ms = int(t * 1000)
        f = f'-f lavfi -i "anoisesrc=d=0.08:color=white:r=44100"'
        inputs.append(f)
        filters.append(f'[{idx}:a]adelay={ms}|{ms},highpass=f=800,volume=0.5[s{idx}]')
        idx += 1

    if not inputs:
        # Absolute fallback — silence
        os.system(f'ffmpeg -y -f lavfi -i "anullsrc=r=44100:cl=stereo" -t {total_dur} "{out_wav}" 2>/dev/null')
        return

    all_labels = [f'[k{i}]' if events[i]['type']=='kick' else f'[s{i}]'
                  for i in range(idx)]
    mix = ''.join(all_labels) + f'amix=inputs={idx}:normalize=0[out]'
    filters.append(mix)

    fc = ';'.join(filters)
    cmd = f'ffmpeg -y {" ".join(inputs)} -filter_complex "{fc}" -map "[out]" -t {total_dur} "{out_wav}" 2>/dev/null'
    os.system(cmd)


if __name__ == '__main__':
    main()