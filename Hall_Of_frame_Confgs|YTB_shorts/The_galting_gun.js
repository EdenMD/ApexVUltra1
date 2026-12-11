// config.gatling-gun-irony.js
// New topic (not covered before): Richard Gatling, inventor of the
// Gatling gun — a real doctor who watched Civil War soldiers die of
// disease more than gunfire, and built the world's first successful
// rapid-fire gun genuinely believing it would shrink armies and save
// lives. It became the ancestor of the modern minigun instead. Real,
// documented (his own 1877 letter, quoted by History.com/Smithsonian-
// adjacent sources), obscure angle on an object most people already
// half-recognize (the minigun/Vulcan lineage), strong built-in irony
// as the emotional engine instead of a straight body-count hook.
//
// No bgMusic this pass (removed per instruction — "no beat").
// Giphy queries are all scene-specific, no generic reaction clips.
// Ken Burns stays high (0.30-0.36) across every image/giphy layer.
//
// Run with:  VIDEO_CONFIG=config.gatling-gun-irony.js node engine-ci.js

module.exports = {
    output: {
        title:  'the-gun-built-to-end-war',
        format: 'portrait',
        fps:    30,
        crf:    23,
        preset: 'fast',
        postProcess: { grain: true, grainStrength: 0.02, vignette: true, vignetteStrength: 0.35 },
        // no bgMusic — instruction was explicit: no beat this time
    },

    defaults: { voice: 'bm_george', transition: 'fade', transitionDuration: 0.3 },

    scenes: [
        // ══ HOOK ═══════════════════════════════════════════════════════
        {
            tts: { text: "The ancestor of every minigun on Earth today was invented by a doctor who was trying to end war forever.", voice: 'bm_george', pauseAfter: 0.4 },
            transition: 'fade',
            captions: true,
            layers: [
                { type: 'stock-image', query: 'Gatling gun antique multi barrel closeup', source: 'serpapi', orientation: 'portrait', kenBurns: 'zoom-in', kenBurnsAmount: 0.34, x: 0, y: 0, width: 1080, height: 1920, fit: 'cover' },
                { type: 'overlay', color: 'rgba(0,0,0,0.4)' },
            ],
        },
        {
            tts: { text: "He wasn't wrong about what his gun would do. He was wrong about everything it would actually cause.", voice: 'bm_george', pauseAfter: 0.5 },
            transition: 'zoom-in',
            captions: true,
            layers: [
                { type: 'gradient', gradientType: 'radial', colors: ['#1a0000', '#0a0000', '#000000'], vignette: true, vignetteStrength: 0.5 },
                { type: 'neon-text', text: 'THE GUN BUILT\nTO END WAR', x: 540, y: 880, fontSize: 84, color: '#ff3b5c', align: 'center', glowLayers: 5, glowSpread: 16, flicker: true, hookLayer: true },
            ],
            sfx: 'dramatic-hit', sfxAt: 0.1,
        },

        // ══ THE STORY ═════════════════════════════════════════════════════
        {
            tts: { text: "Eighteen sixty one. Richard Gatling was a doctor in Indianapolis, watching trains unload the wounded from the Civil War.", voice: 'bm_george', pauseAfter: 0.4 },
            transition: 'fade',
            captions: true,
            layers: [
                { type: 'stock-image', query: 'civil war wounded soldiers train station 1860s', source: 'serpapi', orientation: 'portrait', kenBurns: 'pan-up', kenBurnsAmount: 0.32, x: 0, y: 0, width: 1080, height: 1920, fit: 'cover' },
                { type: 'overlay', color: 'rgba(0,0,0,0.45)' },
            ],
        },
        {
            tts: { text: "But most of those soldiers weren't dying from bullets. They were dying from disease, exposure, and infection in army camps.", voice: 'bm_george', pauseAfter: 0.4 },
            transition: 'fade',
            captions: true,
            layers: [
                { type: 'background', color: '#050505' },
                { type: 'giphy', query: 'civil war army camp tents historical', sticker: false, preferMp4: true, kenBurns: 'drift', kenBurnsAmount: 0.35, x: 0, y: 0, width: 1080, height: 1920, fit: 'cover' },
            ],
        },
        {
            tts: { text: "So Gatling had an idea. If one man with a machine could fight like a hundred, armies could shrink — and fewer men would ever have to go.", voice: 'bm_george', pauseAfter: 0.5 },
            transition: 'fade',
            captions: true,
            layers: [
                { type: 'stock-image', query: '19th century inventor workshop sketching blueprint', source: 'serpapi', orientation: 'portrait', kenBurns: 'zoom-out', kenBurnsAmount: 0.33, x: 0, y: 0, width: 1080, height: 1920, fit: 'cover' },
                { type: 'overlay', color: 'rgba(0,0,0,0.4)' },
            ],
        },
        {
            tts: { text: "Fewer soldiers in the field meant fewer men exposed to the camps that were actually killing them. That was his real goal.", voice: 'bm_george', pauseAfter: 0.6 },
            transition: 'fade',
            captions: true,
            layers: [
                { type: 'gradient', gradientType: 'radial', colors: ['#1a0000', '#000000'], vignette: true, vignetteStrength: 0.45 },
                { type: 'quote-card', text: 'He believed a more efficient gun would mean smaller armies \u2014 and fewer deaths overall.', x: 540, y: 860, width: 900, fontSize: 40, accentColor: '#ff3b5c', showCard: true, showLines: true, animDur: 0.6 },
            ],
        },
        {
            tts: { text: "In 1862 he patented it: a hand-cranked, multi-barreled gun that could fire hundreds of rounds a minute. The Gatling gun.", voice: 'bm_george', pauseAfter: 0.4 },
            transition: 'fade',
            captions: true,
            layers: [
                { type: 'background', color: '#050505' },
                { type: 'giphy', query: 'old machine gun firing rapid rounds', sticker: false, preferMp4: true, kenBurns: 'zoom-in', kenBurnsAmount: 0.36, x: 0, y: 0, width: 1080, height: 1920, fit: 'cover' },
            ],
        },

        // ══ THE IRONY / TURN ══════════════════════════════════════════════
        {
            tts: { text: "It did not shrink armies. It did not end wars. It became the blueprint for every rapid-fire weapon that came after it.", voice: 'bm_george', pauseAfter: 0.5 },
            transition: 'fade',
            captions: true,
            layers: [
                { type: 'stock-image', query: 'modern minigun aircraft weapon system', source: 'serpapi', orientation: 'portrait', kenBurns: 'pan-left', kenBurnsAmount: 0.31, x: 0, y: 0, width: 1080, height: 1920, fit: 'cover' },
                { type: 'overlay', color: 'rgba(0,0,0,0.5)' },
            ],
        },
        {
            tts: { text: "The modern minigun mounted on helicopters and gunships today traces its design directly back to his original rotating barrels.", voice: 'bm_george', pauseAfter: 0.5 },
            transition: 'fade',
            captions: true,
            layers: [
                { type: 'background', color: '#050505' },
                { type: 'giphy', query: 'helicopter gunship flying combat', sticker: false, preferMp4: true, kenBurns: 'zoom-out', kenBurnsAmount: 0.33, x: 0, y: 0, width: 1080, height: 1920, fit: 'cover' },
            ],
        },
        {
            tts: { text: "A weapon invented to make large armies unnecessary became the direct ancestor of some of the deadliest guns ever built.", voice: 'bm_george', pauseAfter: 0.6 },
            transition: 'iris',
            captions: false,
            layers: [{
                type: 'html-record', src: './ApexCasing/flip-countdown.html?gatling=1', fps: 30,
                viewport: { width: 1080, height: 1920 }, x: 0, y: 0, width: 1080, height: 1920, fit: 'cover',
                waitFor: '[data-ready="1"]', duration: 6, cursor: false,
                data: { value: '350 RPM', label: 'THE GATLING GUN\u2019S FIRE RATE IN 1862', accent: '#ff2b2b' },
            }],
        },

        // ══ CLOSE — the emotional turn ════════════════════════════════════
        {
            tts: { text: "He set out to make war smaller. Instead, he handed history the first blueprint for making it faster, and far more deadly.", voice: 'bm_george', pauseAfter: 0.7 },
            transition: 'zoom-in',
            captions: true,
            layers: [
                { type: 'gradient', gradientType: 'radial', colors: ['#1a0000', '#000000'], vignette: true, vignetteStrength: 0.5 },
                { type: 'quote-card', text: 'He tried to invent an end to war. He invented its next chapter instead.', x: 540, y: 860, width: 900, fontSize: 44, accentColor: '#ff3b5c', showCard: true, showLines: true, animDur: 0.6 },
            ],
        },
        {
            tts: { text: "Follow for the weapons everyone recognizes, and the origin stories almost nobody actually knows.", voice: 'bm_george', pauseAfter: 0.4 },
            transition: 'fade',
            captions: true,
            layers: [
                { type: 'gradient', gradientType: 'radial', colors: ['#1a0000', '#0a0000', '#000000'], vignette: true, vignetteStrength: 0.5 },
                { type: 'notification-card', appColor: '#ff3b5c', x: 540, y: 900, width: 860, height: 160 },
            ],
        },
    ],
};
