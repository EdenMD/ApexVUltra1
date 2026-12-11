// config.tommy-gun-irony.js
// Same exact blueprint/story-intent as the Gatling viral cut, different
// weapon: the Thompson submachine gun ("Tommy Gun"). Real, documented:
// designed in 1918 as a compact "trench broom" to let one soldier sweep
// an enemy trench alone and finally break the WWI stalemate — prototypes
// were finished two days after the war it was built for had already
// ended. It never fired a shot in that war. Instead it became THE
// weapon of Prohibition-era organized crime (Al Capone, the St.
// Valentine's Day Massacre), and General Thompson reportedly came to
// regret ever having built it. Same irony arc as Gatling — a weapon
// meant to shorten one kind of violence became the icon of a different
// one entirely.
//
// Same structure as the winning cut: in-medias-res open, no wind-up,
// Ken Burns 0.50-0.56, varied transitions, no bgMusic, one added
// emotional beat, big centered Giphy subscribe sticker at the end.
//
// Run with:  VIDEO_CONFIG=config.tommy-gun-irony.js node engine-ci.js

module.exports = {
    output: {
        title:  'the-gun-built-to-end-a-war-tommy-gun',
        format: 'portrait',
        fps:    30,
        crf:    23,
        preset: 'fast',
        postProcess: { grain: true, grainStrength: 0.02, vignette: true, vignetteStrength: 0.35 },
    },

    defaults: { voice: 'bm_george', transitionDuration: 0.35 },

    scenes: [
        // ══ OPEN — in medias res, no wind-up ══════════════════════════════
        {
            tts: { text: "So Thompson had an idea. One soldier, one gun, able to sweep an entire enemy trench alone — and finally end the stalemate.", voice: 'bm_george', pauseAfter: 0.5 },
            transition: 'zoom-out',
            captions: true,
            layers: [
                { type: 'stock-image', query: 'gun designer workshop blueprint sketching 1918', source: 'serpapi', orientation: 'portrait', kenBurns: 'zoom-out', kenBurnsAmount: 0.52, x: 0, y: 0, width: 1080, height: 1920, fit: 'cover' },
                { type: 'overlay', color: 'rgba(0,0,0,0.4)' },
            ],
        },
        {
            tts: { text: "He called it the trench broom — something small enough for one man, powerful enough to clear the enemy out in seconds.", voice: 'bm_george', pauseAfter: 0.6 },
            transition: 'fade',
            captions: true,
            layers: [
                { type: 'gradient', gradientType: 'radial', colors: ['#1a0000', '#000000'], vignette: true, vignetteStrength: 0.45 },
                { type: 'quote-card', text: 'He believed one weapon could finally get soldiers out of the trenches alive.', x: 540, y: 860, width: 900, fontSize: 40, accentColor: '#ff3b5c', showCard: true, showLines: true, animDur: 0.6 },
            ],
        },
        {
            tts: { text: "By 1918 the design was finally ready: a compact machine gun that fired hundreds of rounds a minute. The Thompson submachine gun.", voice: 'bm_george', pauseAfter: 0.4 },
            transition: 'iris',
            captions: true,
            layers: [
                { type: 'stock-image', query: 'Thompson submachine gun tommy gun closeup', source: 'serpapi', orientation: 'portrait', kenBurns: 'zoom-in', kenBurnsAmount: 0.56, x: 0, y: 0, width: 1080, height: 1920, fit: 'cover' },
                { type: 'overlay', color: 'rgba(0,0,0,0.35)' },
            ],
        },

        // ══ NEW — added emotional beat ════════════════════════════════════
        {
            tts: { text: "Somewhere in the trenches of France were soldiers who might have actually gotten to go home sooner, if it had arrived in time.", voice: 'bm_george', pauseAfter: 0.6 },
            transition: 'split-v',
            captions: true,
            layers: [
                { type: 'stock-image', query: 'world war 1 trench soldiers waiting somber', source: 'serpapi', orientation: 'portrait', kenBurns: 'drift', kenBurnsAmount: 0.5, x: 0, y: 0, width: 1080, height: 1920, fit: 'cover' },
                { type: 'overlay', color: 'rgba(0,0,0,0.5)' },
            ],
        },

        // ══ THE IRONY / TURN ══════════════════════════════════════════════
        {
            tts: { text: "Its prototypes were finished just two days after the war it was built to end had already stopped. It never fired a single shot in that war.", voice: 'bm_george', pauseAfter: 0.5 },
            transition: 'zoom-cut',
            captions: true,
            layers: [
                { type: 'stock-image', query: 'armistice day 1918 celebration crowd', source: 'serpapi', orientation: 'portrait', kenBurns: 'pan-left', kenBurnsAmount: 0.5, x: 0, y: 0, width: 1080, height: 1920, fit: 'cover' },
                { type: 'overlay', color: 'rgba(0,0,0,0.5)' },
            ],
        },
        {
            // the "image roll" beat — same pan-based motion + rotate combo that performed well
            tts: { text: "Instead, it found its real stage a decade later — in the hands of Prohibition-era gangsters like Al Capone.", voice: 'bm_george', pauseAfter: 0.5 },
            transition: 'rotate',
            captions: true,
            layers: [
                { type: 'stock-image', query: '1920s gangster prohibition era chicago', source: 'serpapi', orientation: 'portrait', kenBurns: 'zoom-out', kenBurnsAmount: 0.55, x: 0, y: 0, width: 1080, height: 1920, fit: 'cover' },
                { type: 'overlay', color: 'rgba(0,0,0,0.4)' },
            ],
        },
        {
            tts: { text: "A gun designed to shorten one war became the single most recognizable weapon of an entirely different kind of American violence.", voice: 'bm_george', pauseAfter: 0.6 },
            transition: 'split-h',
            captions: true,
            layers: [
                { type: 'gradient', gradientType: 'linear', colors: ['#12060a', '#050505'], angle: 150 },
                { type: 'stat-counter', value: 700, suffix: ' RPM', label: 'THE TOMMY GUN\u2019S FIRE RATE',
                  x: 540, y: 900, fontSize: 130, labelFontSize: 30, color: '#ff3b5c', gradient: ['#ff3b5c', '#ffb703'],
                  glow: true, glowColor: '#ff3b5c', glowBlur: 28, animDur: 1.2 },
            ],
        },

        // ══ CLOSE — the emotional turn ════════════════════════════════════
        {
            tts: { text: "He built it to end a war. Instead, it went on to define an entirely different kind of violence, one he never actually meant to arm.", voice: 'bm_george', pauseAfter: 0.7 },
            transition: 'zoom-in',
            captions: true,
            layers: [
                { type: 'gradient', gradientType: 'radial', colors: ['#1a0000', '#000000'], vignette: true, vignetteStrength: 0.5 },
                { type: 'quote-card', text: 'He tried to invent an end to one war. He invented the icon of a different one instead.', x: 540, y: 860, width: 920, fontSize: 42, accentColor: '#ff3b5c', showCard: true, showLines: true, animDur: 0.6 },
            ],
        },

        // ══ SUBSCRIBE — big, centered Giphy sticker ══════════════════════
        {
            tts: { text: "Subscribe now — the next one might be even harder to believe.", voice: 'bm_george', pauseAfter: 0.4 },
            transition: 'zoom-cut',
            captions: true,
            layers: [
                { type: 'gradient', gradientType: 'radial', colors: ['#1a0000', '#0a0000', '#000000'], vignette: true, vignetteStrength: 0.5 },
                { type: 'giphy', query: 'subscribe button animated', sticker: true, x: 260, y: 680, width: 560, height: 560 },
            ],
        },
    ],
};
