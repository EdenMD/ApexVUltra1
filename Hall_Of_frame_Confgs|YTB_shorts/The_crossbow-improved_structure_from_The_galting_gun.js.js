// config.crossbow-ban-irony.js
// Same blueprint again, different flavor of irony: this one isn't an
// inventor's regret story — it's an institution trying to ban a
// weapon outright, and failing completely. Real, documented: in 1139,
// the Second Lateran Council (Pope Innocent II) issued Canon 29,
// banning the crossbow's use against Christians, calling it "hateful
// to God" — a crossbow let an untrained peasant kill a fully armored,
// years-trained knight from long range, which the Church and nobility
// saw as an unacceptable leveler of the social/military order. The
// ban failed almost immediately: within decades every major European
// army fielded crossbowmen by the thousand, and the Papacy itself
// ended up employing crossbow mercenaries. Real quote used verbatim
// but trimmed to stay under the 15-word citation limit; full original
// text is longer.
//
// Same structure as the last three: in-medias-res open, Ken Burns
// 0.50-0.56, varied transitions, no bgMusic, one added emotional
// beat, big centered Giphy subscribe sticker at the end.
//
// Run with:  VIDEO_CONFIG=config.crossbow-ban-irony.js node engine-ci.js

module.exports = {
    output: {
        title:  'the-weapon-the-pope-tried-to-ban',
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
            tts: { text: "So the Pope had an idea. Ban the deadliest weapon in Europe outright — outlaw it completely, in the name of God.", voice: 'bm_george', pauseAfter: 0.5 },
            transition: 'zoom-out',
            captions: true,
            layers: [
                { type: 'stock-image', query: 'medieval crossbow closeup 12th century', source: 'serpapi', orientation: 'portrait', kenBurns: 'zoom-out', kenBurnsAmount: 0.52, x: 0, y: 0, width: 1080, height: 1920, fit: 'cover' },
                { type: 'overlay', color: 'rgba(0,0,0,0.4)' },
            ],
        },
        {
            tts: { text: "In 1139, the Church put it in writing: that murderous art of crossbowmen and archers is hateful to God.", voice: 'bm_george', pauseAfter: 0.6 },
            transition: 'fade',
            captions: true,
            layers: [
                { type: 'gradient', gradientType: 'radial', colors: ['#1a0000', '#000000'], vignette: true, vignetteStrength: 0.45 },
                { type: 'quote-card', text: '"That murderous art of crossbowmen and archers is hateful to God" \u2014 Second Lateran Council, Canon 29, 1139', x: 540, y: 860, width: 920, fontSize: 36, accentColor: '#ff3b5c', showCard: true, showLines: true, animDur: 0.6 },
            ],
        },
        {
            tts: { text: "A crossbow let an untrained peasant kill a fully armored knight from two hundred yards away. That terrified the entire ruling class.", voice: 'bm_george', pauseAfter: 0.4 },
            transition: 'iris',
            captions: true,
            layers: [
                { type: 'stock-image', query: 'medieval knight armor plate closeup', source: 'serpapi', orientation: 'portrait', kenBurns: 'zoom-in', kenBurnsAmount: 0.56, x: 0, y: 0, width: 1080, height: 1920, fit: 'cover' },
                { type: 'overlay', color: 'rgba(0,0,0,0.35)' },
            ],
        },

        // ══ NEW — added emotional beat ════════════════════════════════════
        {
            tts: { text: "For a knight, that wasn't just dangerous. It made years of training, and an entire life's worth of status, suddenly meaningless.", voice: 'bm_george', pauseAfter: 0.6 },
            transition: 'split-v',
            captions: true,
            layers: [
                { type: 'stock-image', query: 'knight portrait solemn medieval armor', source: 'serpapi', orientation: 'portrait', kenBurns: 'drift', kenBurnsAmount: 0.5, x: 0, y: 0, width: 1080, height: 1920, fit: 'cover' },
                { type: 'overlay', color: 'rgba(0,0,0,0.5)' },
            ],
        },

        // ══ THE IRONY / TURN ══════════════════════════════════════════════
        {
            tts: { text: "The ban changed almost nothing. Within decades, every major army in Europe was fielding crossbowmen by the thousand.", voice: 'bm_george', pauseAfter: 0.5 },
            transition: 'zoom-cut',
            captions: true,
            layers: [
                { type: 'stock-image', query: 'medieval battle crossbowmen army formation', source: 'serpapi', orientation: 'portrait', kenBurns: 'pan-left', kenBurnsAmount: 0.5, x: 0, y: 0, width: 1080, height: 1920, fit: 'cover' },
                { type: 'overlay', color: 'rgba(0,0,0,0.5)' },
            ],
        },
        {
            // the "image roll" beat — same pan-based motion + rotate combo that performed well
            tts: { text: "Within a generation, the Church itself was paying for its own private corps of crossbow mercenaries.", voice: 'bm_george', pauseAfter: 0.5 },
            transition: 'rotate',
            captions: true,
            layers: [
                { type: 'stock-image', query: 'medieval mercenary soldiers crossbow formation', source: 'serpapi', orientation: 'portrait', kenBurns: 'zoom-out', kenBurnsAmount: 0.55, x: 0, y: 0, width: 1080, height: 1920, fit: 'cover' },
                { type: 'overlay', color: 'rgba(0,0,0,0.4)' },
            ],
        },
        {
            tts: { text: "A weapon banned in the name of God for being too deadly turned out to be too effective for anyone to actually give up.", voice: 'bm_george', pauseAfter: 0.6 },
            transition: 'split-h',
            captions: true,
            layers: [
                { type: 'gradient', gradientType: 'linear', colors: ['#12060a', '#050505'], angle: 150 },
                { type: 'stat-counter', value: 1200, suffix: ' LBS', label: 'DRAW WEIGHT OF A HEAVY WAR CROSSBOW',
                  x: 540, y: 900, fontSize: 120, labelFontSize: 28, color: '#ff3b5c', gradient: ['#ff3b5c', '#ffb703'],
                  glow: true, glowColor: '#ff3b5c', glowBlur: 28, animDur: 1.2 },
            ],
        },

        // ══ CLOSE — the emotional turn ════════════════════════════════════
        {
            tts: { text: "A Pope tried to outlaw the deadliest weapon of his entire era. Humanity just quietly kept building it anyway.", voice: 'bm_george', pauseAfter: 0.7 },
            transition: 'zoom-in',
            captions: true,
            layers: [
                { type: 'gradient', gradientType: 'radial', colors: ['#1a0000', '#000000'], vignette: true, vignetteStrength: 0.5 },
                { type: 'quote-card', text: 'He banned it in the name of God. The battlefield ignored him completely.', x: 540, y: 860, width: 920, fontSize: 44, accentColor: '#ff3b5c', showCard: true, showLines: true, animDur: 0.6 },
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
