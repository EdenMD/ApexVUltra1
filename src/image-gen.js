'use strict';
/**
 * image-gen.js — APEX Engine AI Image Orchestrator v3
 * Scans all scenes for { type: 'ai-image' } layers.
 * Builds a manifest, spawns Python once (model loads once).
 * Mutates each layer in-place: type → 'image', src → generated PNG path.
 *
 * Config usage:
 *   {
 *     type:        'ai-image',
 *     prompt:      'african pharaoh golden throne room, dramatic lighting',
   *     model:       'meinamix',      // dreamshaper|realistic|meinamix|anything-v5|toonyou|sdxl-turbo
 *     style:       'cinematic',      // style prefix (non-anime models)
 *     animeStyle:  'anime-history',  // anime style tag (anime models only)
 *     steps:       25,
 *     genWidth:    768,              // NOTE: anime needs 768, others 512
 *     genHeight:   768,
 *     guidanceScale: 7.0,
 *     // standard image props:
 *     x: 0, y: 0, width: 1080, height: 1920, fit: 'cover',
 *     kenBurns: 'zoom-in', kenBurnsAmount: 0.12,
 *   }
 */

const path          = require('path');
const fs            = require('fs');
const fse           = require('fs-extra');
const { spawnSync } = require('child_process');
const gpuRemote     = require('./gpu-remote');

// ── Style prefix library (non-anime models) ────────────────────────────────
const STYLE_PREFIXES = {
    cinematic:       'cinematic film still, dramatic lighting, shallow depth of field, anamorphic lens, 35mm film,',
    documentary:     'documentary photograph, photojournalism, natural lighting, Canon EOS, sharp focus, real world,',
    illustration:    'vibrant digital illustration, concept art, trending on ArtStation, highly detailed, sharp,',
    anime:           'anime key visual, Studio Ghibli inspired, detailed background, soft cel shading, beautiful,',
    realistic:       'RAW photo, DSLR, 8k uhd, photorealistic, natural lighting, ultra detailed, sharp focus,',
    dark:            'dark moody cinematic, dramatic shadows, rim lighting, atmospheric fog, noir style,',
    bright:          'golden hour photography, vibrant colors, warm sunlight, cheerful, high key lighting,',
    news:            'press photograph, photojournalism, candid, natural light, documentary style,',
    portrait:        'professional portrait, studio lighting, bokeh background, sharp eyes, film photography,',
    aerial:          'aerial drone photography, bird\'s eye view, wide angle, high altitude, epic landscape,',
    abstract:        'abstract digital art, geometric patterns, vibrant bold colors, motion blur, 4k,',
    retro:           'vintage photograph, 35mm film grain, kodachrome colors, 1970s style, faded tones,',
    fantasy:         'epic fantasy illustration, magical atmosphere, dramatic lighting, concept art, detailed,',
    scifi:           'science fiction concept art, futuristic, neon lighting, cyberpunk aesthetic, detailed,',
    nature:          'wildlife photography, National Geographic, natural light, ultra sharp, 4k nature,',
    // Anime style tags (for anime models — Danbooru format)
    'anime-fantasy':  'epic fantasy, dramatic lighting, magic atmosphere, detailed background,',
    'anime-dark':     'dark fantasy, ominous atmosphere, dramatic shadows, cinematic,',
    'anime-battle':   'epic battle scene, dynamic action, dramatic lighting, motion blur,',
    'anime-portrait': 'detailed face, expressive eyes, soft lighting, upper body,',
    'anime-landscape':'detailed background, scenic view, dramatic sky, atmospheric,',
    'anime-myth':     'ancient mythology, divine atmosphere, glowing elements, epic scale,',
    'anime-history':  'historical setting, detailed architecture, period accurate, epic scene,',
};

// ── Which models are anime models ──────────────────────────────────────────
const ANIME_MODELS = new Set(['meinamix', 'anything-v5', 'toonyou']);

// ── Default generation sizes per model type ────────────────────────────────
// SDXL-based models (including anime) run at 768 minimum
// SD1.5-based models (dreamshaper, realistic) run at 512
function getDefaultSize(modelKey) {
    const sdxlModels = new Set(['sdxl-turbo', 'dreamshaper-xl']);
    const animeSD15  = new Set(['meinamix', 'anything-v5', 'toonyou']);
    if (animeSD15.has(modelKey)) return 768;
    return sdxlModels.has(modelKey) ? 768 : 512;
}

// ── Main export ────────────────────────────────────────────────────────────
async function generateAIImages(scenes, workDir) {
    const imgDir = path.join(workDir, 'ai-images');
    fse.ensureDirSync(imgDir);

    const tasks = [];

    for (let si = 0; si < scenes.length; si++) {
        const scene = scenes[si];
        if (!scene.layers) continue;

        for (let li = 0; li < scene.layers.length; li++) {
            const layer = scene.layers[li];
            if (layer.type !== 'ai-image') continue;

            const modelKey   = layer.model || 'dreamshaper';
            const isAnime    = ANIME_MODELS.has(modelKey);
            const defaultSz  = getDefaultSize(modelKey);

            // For anime models, style goes into animeStyle field
            // For other models, style goes into stylePrefix
            const stylePrefix = isAnime
                ? ''
                : (STYLE_PREFIXES[layer.style] || '');

            const animeStyle = isAnime
                ? (STYLE_PREFIXES[layer.animeStyle] || layer.animeStyle || '')
                : '';

            const id      = `s${si}_l${li}`;
            // Content-addressed: any change to prompt/style/size/seed/backend gets a
            // fresh file, so a cached image from an old prompt or from the fallback
            // generator is never silently reused for the Kaggle GPU model.
            const sig = require('crypto').createHash('sha1').update(JSON.stringify([
                layer.prompt, stylePrefix, animeStyle, modelKey,
                layer.genWidth || defaultSz, layer.genHeight || defaultSz,
                layer.seed ?? null, layer.negative || '', layer.steps ?? null, layer.guidanceScale ?? null,
                gpuRemote.enabled ? 'remote-gpu' : 'local',
            ])).digest('hex').slice(0, 10);
            const outPath = path.join(imgDir, `${id}_${sig}.png`);

            tasks.push({
                id,
                prompt:        layer.prompt        || 'scenic landscape',
                stylePrefix,
                animeStyle,
                model:         modelKey,
                width:         layer.genWidth       || defaultSz,
                height:        layer.genHeight      || defaultSz,
                steps:         layer.steps          || null,
                guidanceScale: layer.guidanceScale  || null,
                seed:          layer.seed ?? undefined,
                negative:      layer.negative       || '',
                outPath,
                sceneIdx: si,
                layerIdx: li,
            });
        }
    }

    if (tasks.length === 0) {
        console.log('[ImageGen] No ai-image layers found — skipping.');
        return;
    }

    console.log(`[ImageGen] Found ${tasks.length} ai-image layer(s).`);

    // Log model summary
    const counts = {};
    for (const t of tasks) counts[t.model] = (counts[t.model] || 0) + 1;
    for (const [model, count] of Object.entries(counts)) {
        console.log(`[ImageGen]   ${model}: ${count} image(s)`);
    }

    // Cache check — skip Python if every image already exists
    let missing = tasks.filter(t => !fs.existsSync(t.outPath));

    // Remote GPU (Kaggle) path — opt-in via APEX_GPU_URL. Generates in
    // parallel across the server's GPUs; anything that fails stays in
    // `missing` and goes through the unchanged Python/Pollinations path.
    if (missing.length && await gpuRemote.available('image')) {
        console.log(`[ImageGen] Generating ${missing.length} image(s) on remote GPU...`);
        const t0 = Date.now();
        await gpuRemote.mapPool(missing, gpuRemote.CONCURRENCY, async (t) => {
            const ok = await gpuRemote.image(t);
            console.log(`[ImageGen]   ${ok ? '✓' : '✗'} ${t.id}`);
        });
        missing = tasks.filter(t => !fs.existsSync(t.outPath));
        console.log(`[ImageGen] Remote GPU done in ${((Date.now() - t0) / 1000).toFixed(1)}s — ${missing.length} left for fallback.`);
    }
    if (missing.length === 0) {
        console.log('[ImageGen] All images cached — skipping Python.');
        applyGeneratedImages(tasks, scenes);
        return;
    }

    if (missing.length < tasks.length) {
        console.log(`[ImageGen] ${tasks.length - missing.length} cached, ${missing.length} to generate.`);
    }

    // Write manifest — only missing tasks
    const manifestPath = path.join(workDir, 'image-manifest.json');
    fs.writeFileSync(manifestPath, JSON.stringify(missing, null, 2));

    const scriptPath = path.join(__dirname, 'generate_images.py');
    console.log('[ImageGen] Spawning Python generator...\n');

    const result = spawnSync('python3', [scriptPath, manifestPath], {
        stdio:   'inherit',
        timeout: 5 * 60 * 1000,
        env: { ...process.env, POLLINATIONS_API_KEY: process.env.POLLINATIONS_API_KEY || '' },
    });

    console.log('');

    if (result.status !== 0) {
        console.warn('[ImageGen] ⚠ Python generator failed. Affected layers use dark fallback.');
    }

    applyGeneratedImages(tasks, scenes);

    const ready = tasks.filter(t => fs.existsSync(t.outPath)).length;
    console.log(`[ImageGen] ✓ ${ready}/${tasks.length} image(s) ready.\n`);
}

// ── Mutate ai-image layers → standard image layers ─────────────────────────
function applyGeneratedImages(tasks, scenes) {
    for (const task of tasks) {
        const layer = scenes[task.sceneIdx].layers[task.layerIdx];
        if (fs.existsSync(task.outPath)) {
            layer.type = 'image';
            layer.src  = task.outPath;
        } else {
            layer.type  = 'background';
            layer.color = '#0a0a12';
        }
        // Remove ai-image-only props
        delete layer.prompt;
        delete layer.model;
        delete layer.style;
        delete layer.animeStyle;
        delete layer.genWidth;
        delete layer.genHeight;
        delete layer.steps;
        delete layer.guidanceScale;
        delete layer.seed;
        delete layer.negative;
    }
}

module.exports = { generateAIImages };