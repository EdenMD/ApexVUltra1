/**
 * config.test-all.js — Regression test config for the July 2026 fixes
 *
 * Exercises, one scene each:
 *   1. Reflow system   — no `layout` key, deliberately oversized text that
 *                         must widen-before-shrink instead of collapsing to
 *                         an unreadable font size.
 *   2. anchor layout    — new preset, 9-point compass placement.
 *   3. grid layout      — new preset, 2x2 auto-fill.
 *   4. HTML recording   — plain (non-audioSync) Puppeteer capture, proves
 *                         the Chrome executablePath fix works in CI.
 *   5. Audio-synced HTML — audioSync: true, beat/word/amplitude reactive.
 *
 * Run:
 *   VIDEO_CONFIG=config.test-all.js node engine-ci.js
 * Or via workflow_dispatch input: config = config.test-all.js
 *
 * Kept short on purpose (5 short scenes, fast preset, low CRF-effort) —
 * this is a smoke test, not a real upload.
 */

module.exports = {
    output: {
        title:  'apex-regression-test',
        format: 'portrait',
        fps:    30,
        crf:    28,
        preset: 'fast',

        // Real drum events (kick/snare/hihat) for the audioSync scene to
        // react to — using `beat` instead of `bgMusic` so scene 5 actually
        // has something to pulse on. Short + few bars = fast to generate.
        beat: {
            bpm:   96,
            bars:  4,
            genre: 'lofi',
            key:   'Amin',
            vol:   0.28,
        },
    },

    defaults: {
        voice:      'am_adam',
        emotion:    'neutral',
        transition: 'fade',
    },

    scenes: [

        // ── Scene 1 — Reflow system (no `layout` key) ──────────────────────
        // Long title + a second text block right under it. This should:
        //   a) widen the title's text box toward the safe width before
        //      touching font size at all
        //   b) only shrink toward the 30px readable floor if widening still
        //      isn't enough — never straight to 18px
        //   c) push the subtitle down if it would otherwise collide
        {
            tts: {
                text:    'Reflow scene. This text is deliberately too long for its box so we can watch the engine widen it first, then shrink it, before it ever reaches for the emergency font size.',
                voice:   'am_adam',
                emotion: 'serious',
            },
            layers: [
                { type: 'gradient', gradientType: 'radial', colors: ['#1a0035', '#0d0020', '#000'], vignette: true },
                {
                    id: 'reflow-title',
                    type: 'text',
                    text: 'THIS TITLE IS DELIBERATELY WAY TOO LONG FOR ITS BOX AND SHOULD WIDEN BEFORE IT SHRINKS',
                    x: 540, y: 420,
                    fontSize: 96,
                    maxWidth: 500,          // artificially narrow — forces the widen-then-shrink path
                    fontFamily: 'Impact, Arial Black',
                    color: '#fff',
                    stroke: true, strokeColor: '#000', strokeWidth: 4,
                },
                {
                    id: 'reflow-subtitle',
                    type: 'text',
                    text: 'Subtitle directly underneath — should get pushed down if the title above grows taller than expected.',
                    x: 540, y: 640,
                    fontSize: 44,
                    maxWidth: 800,
                    color: 'rgba(255,255,255,0.85)',
                },
            ],
        },

        // ── Scene 2 — `anchor` layout preset ────────────────────────────────
        // 5 of the 9 compass points, one with deliberately long text to
        // confirm fitTextToBox() also fires inside the anchor resolver.
        {
            tts: {
                text:    'Anchor layout scene. Five labels snapped to compass points with zero coordinate math.',
                voice:   'am_adam',
                emotion: 'neutral',
            },
            layout: { type: 'anchor', padding: [140, 48] },
            layers: [
                { type: 'gradient', gradientType: 'linear', colors: ['#001a1a', '#000'] },
                { type: 'text', text: 'TOP-LEFT',      anchorPoint: 'top-left',      fontSize: 40, color: '#fff' },
                { type: 'text', text: 'TOP-RIGHT',     anchorPoint: 'top-right',     fontSize: 40, color: '#fff' },
                {
                    type: 'text',
                    text: 'CENTER — this one is long enough that it should widen before it shrinks, same as the reflow scene',
                    anchorPoint: 'center',
                    fontSize: 64,
                    maxWidth: 420,
                    color: '#ff8c00',
                },
                { type: 'text', text: 'BOTTOM-LEFT',   anchorPoint: 'bottom-left',   fontSize: 40, color: '#fff' },
                { type: 'text', text: 'BOTTOM-RIGHT',  anchorPoint: 'bottom-right',  fontSize: 40, color: '#fff' },
            ],
        },

        // ── Scene 3 — `grid` layout preset ──────────────────────────────────
        // 4 stat-style labels auto-filled into a 2x2 grid.
        {
            tts: {
                text:    'Grid layout scene. Four stats auto-filled into a two by two grid.',
                voice:   'am_adam',
                emotion: 'neutral',
            },
            layout: {
                type: 'grid',
                cols: 2, rows: 2,
                x: 540, y: 700,
                cellW: 460, cellH: 300,
                gapX: 40, gapY: 40,
            },
            layers: [
                { type: 'gradient', gradientType: 'radial', colors: ['#1a0010', '#000'] },
                { type: 'text', text: '92%',  fontSize: 90, color: '#ff3b5c', fontFamily: 'Impact, Arial Black' },
                { type: 'text', text: '4.8M',  fontSize: 90, color: '#ff8c00', fontFamily: 'Impact, Arial Black' },
                { type: 'text', text: '17x',   fontSize: 90, color: '#3bd1ff', fontFamily: 'Impact, Arial Black' },
                { type: 'text', text: '#1',    fontSize: 90, color: '#7cff3b', fontFamily: 'Impact, Arial Black' },
            ],
        },

        // ── Scene 4 — plain HTML recording (non-audioSync) ──────────────────
        // Proves the Chrome executablePath fix: this is Phase 0.25, before
        // TTS/beat generation exist at all, so there's no audio data to lean
        // on — it's purely "did Puppeteer find a browser."
        {
            tts: {
                text:    'Plain HTML recording scene. This proves Chrome launches correctly in CI.',
                voice:   'am_adam',
                emotion: 'neutral',
            },
            layers: [
                {
                    type:     'html-record',
                    src:      './dna_break.html',
                    duration: 4.0,
                    fps:      30,
                    viewport: { width: 1080, height: 1920 },
                    x: 0, y: 0, width: 1080, height: 1920,
                    fit: 'cover',
                },
            ],
        },

        // ── Scene 5 — audioSync HTML recording ──────────────────────────────
        // Deferred to Phase 1.6. Receives window.__APEX_AUDIO__ and the
        // 'apexframe' event with live word/beat/amplitude data.
        {
            tts: {
                text:    'Audio synced recording scene. Watch the orb pulse on every beat and the word display track speech timing live.',
                voice:   'am_adam',
                emotion: 'excited',
            },
            layers: [
                { type: 'gradient', gradientType: 'radial', colors: ['#060010', '#000'] },
                {
                    type:       'html-record',
                    src:        './animations/audiosync_orb.html',
                    audioSync:  true,
                    duration:   6.0,
                    fps:        30,
                    viewport:   { width: 1080, height: 700 },
                    x: 0, y: 500, width: 1080, height: 700,
                    fit: 'cover',
                    waitFor:    '#ready-flag',
                    waitMs:     200,
                },
            ],
        },
    ],
};
