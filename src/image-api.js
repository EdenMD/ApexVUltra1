'use strict';
/**
 * image-api.js — APEX Engine Public Image API System
 * Resolves { type: 'stock-image' } layers using public photo APIs.
 * Downloads and caches images to work/stock-images/ before render.
 * Mutates layers in-place: type → 'image', src → local PNG path.
 *
 * Supported sources (in fallback order):
 *   serpapi   — hardcoded key                 (100 searches/mo free)
 *   unsplash  — UNSPLASH_ACCESS_KEY   secret  (25 requests/hr free)
 *   pexels    — PEXELS_API_KEY        secret  (200 requests/hr free)
 *   pixabay   — PIXABAY_API_KEY       secret  (100 requests/hr free)
 *   picsum    — no key                        (random beautiful photos)
 *
 * Multi-image reuse (SerpAPI only):
 *   A single SerpAPI search returns up to 10 image results. Set
 *   `imageIndex` on a stock-image layer to pick a different result from
 *   the SAME cached search instead of firing a new API call. Layers
 *   sharing the same `query` + `orientation` share one search.
 *
 *   {
 *     type: 'stock-image', query: 'Zulu warriors historical', imageIndex: 0,
 *     ...
 *   },
 *   {
 *     type: 'stock-image', query: 'Zulu warriors historical', imageIndex: 1,
 *     ...  // same search, different photo, no extra API call
 *   },
 */

const path   = require('path');
const fs     = require('fs');
const fse    = require('fs-extra');
const https  = require('https');
const http   = require('http');
const crypto = require('crypto');

// ── API keys — all resolved from GitHub Actions secrets, never hardcoded ──
const SERPAPI_KEY  = process.env.SERPAPI_API_KEY   || null;
const UNSPLASH_KEY = process.env.UNSPLASH_ACCESS_KEY || null;
const PEXELS_KEY   = process.env.PEXELS_API_KEY      || null;
const PIXABAY_KEY  = process.env.PIXABAY_API_KEY     || null;

// ── SerpAPI results cache ────────────────────────────────────────────────
// One search returns up to 10 images. Cache the full result list per
// query+orientation so multiple layers can pull different images
// (via layer.imageIndex) from a single API call instead of re-searching.
// Key: `${query}::${orientation}` → array of result objects from SerpAPI.
const serpApiResultsCache = new Map();

// ── Source priority ────────────────────────────────────────────────────────
function getSourceChain(preferred) {
    const chain = [];
    if (preferred) chain.push(preferred);
    if (!chain.includes('serpapi')  && SERPAPI_KEY)   chain.push('serpapi');
    if (!chain.includes('unsplash') && UNSPLASH_KEY)  chain.push('unsplash');
    if (!chain.includes('pexels')   && PEXELS_KEY)    chain.push('pexels');
    if (!chain.includes('pixabay')  && PIXABAY_KEY)   chain.push('pixabay');
    if (!chain.includes('picsum'))                     chain.push('picsum');
    return chain;
}

// ══════════════════════════════════════════════════════════════════════════
// PUBLIC API
// ══════════════════════════════════════════════════════════════════════════

async function resolveStockImages(scenes, workDir) {
    const stockDir = path.join(workDir, 'stock-images');
    const urlDir   = path.join(workDir, 'url-images');
    fse.ensureDirSync(stockDir);
    fse.ensureDirSync(urlDir);

    const stockTasks = [];
    const urlTasks   = [];
    const seqTasks   = [];

    for (let si = 0; si < scenes.length; si++) {
        const scene = scenes[si];
        if (!scene.layers) continue;

        for (let li = 0; li < scene.layers.length; li++) {
            const layer = scene.layers[li];

            if (layer.type === 'stock-image') {
                stockTasks.push({ layer, stockDir });
            }

            if (layer.type === 'stock-image-sequence') {
                seqTasks.push({ layer, stockDir });
            }

            if (layer.type === 'image' && layer.src &&
                (layer.src.startsWith('http://') || layer.src.startsWith('https://'))) {
                urlTasks.push({ layer, urlDir });
            }
        }
    }

    const total = stockTasks.length + urlTasks.length + seqTasks.length;
    if (total === 0) {
        console.log('[ImageAPI] No stock-image, stock-image-sequence, or URL image layers found.');
        return;
    }

    console.log(`[ImageAPI] Resolving ${stockTasks.length} stock image(s), ${seqTasks.length} stock-image-sequence(s), ${urlTasks.length} URL image(s)...`);

    for (const task of stockTasks) {
        await resolveStockLayer(task.layer, task.stockDir);
    }

    for (const task of seqTasks) {
        await resolveStockImageSequenceLayer(task.layer, task.stockDir);
    }

    for (const task of urlTasks) {
        await resolveUrlLayer(task.layer, task.urlDir);
    }

    const resolved = [...stockTasks, ...urlTasks]
        .filter(t => t.layer.type === 'image' && t.layer.src && !t.layer.src.startsWith('http'))
        .length
        + seqTasks.filter(t => t.layer.type === 'image-sequence').length;

    console.log(`[ImageAPI] ✓ ${resolved}/${total} image(s) ready.\n`);
}

// ── Resolve a single stock-image layer ────────────────────────────────────
async function resolveStockLayer(layer, stockDir) {
    const query       = layer.query || 'nature landscape';
    const preferred   = layer.source || null;
    const orientation = layer.orientation || 'portrait';
    const imageIndex  = Number.isInteger(layer.imageIndex) ? layer.imageIndex : 0;
    const id          = crypto.createHash('md5').update(`${query}-${preferred}-${orientation}-${imageIndex}`).digest('hex').slice(0, 12);
    const outPath     = path.join(stockDir, `${id}.jpg`);

    if (fs.existsSync(outPath)) {
        console.log(`[ImageAPI] Cached: "${query.slice(0, 40)}" [#${imageIndex}]`);
        mutateToImage(layer, outPath);
        return;
    }

    const chain = getSourceChain(preferred);
    let downloaded = false;

    for (const source of chain) {
        if (source === 'serpapi') {
            // SerpAPI gets special treatment: if the requested index fails
            // to download (dead link, 429, HTML error page, etc.), walk
            // forward through every OTHER cached result for this query
            // before giving up on SerpAPI entirely. A single search can
            // return up to 100 results, so there's almost always a working
            // alternative before we ever need a different source.
            try {
                const ok = await trySerpApiWithFallback(query, orientation, imageIndex, outPath);
                if (ok) { downloaded = true; break; }
            } catch (e) {
                console.warn(`[ImageAPI]  ⚠ serpapi exhausted all results: ${e.message?.slice(0, 80)}`);
            }
            continue;
        }

        try {
            console.log(`[ImageAPI] Searching ${source}: "${query.slice(0, 40)}" [#${imageIndex}]`);
            const imageUrl = await searchSource(source, query, orientation, imageIndex);
            if (!imageUrl) continue;
            await downloadFile(imageUrl, outPath);
            console.log(`[ImageAPI]  ✓ Downloaded from ${source}`);
            downloaded = true;
            break;
        } catch (e) {
            console.warn(`[ImageAPI]  ⚠ ${source} failed: ${e.message?.slice(0, 60)}`);
        }
    }

    if (!downloaded) {
        console.warn(`[ImageAPI]  ✗ All sources failed for "${query}" — using dark fallback`);
        layer.type  = 'background';
        layer.color = '#0a0a12';
        return;
    }

    mutateToImage(layer, outPath);
}

// ── SerpAPI download with same-search fallback ─────────────────────────────
// Tries the requested imageIndex first. If the download fails for any
// reason, tries the next cached result, then the next, cycling through
// the ENTIRE cached result set (up to 100 images) before reporting failure.
// This means picsum/other sources are only reached if literally every
// result from the search is unreachable — which is effectively impossible
// for a real query with 100 results.
async function trySerpApiWithFallback(query, orientation, startIndex, outPath) {
    // Ensure the cache is populated (this also logs the cache hit/miss line)
    const firstUrl = await searchSerpApi(query, orientation, startIndex);
    const cacheKey  = `${query.toLowerCase().trim()}::${orientation}`;
    const results   = serpApiResultsCache.get(cacheKey) || [];
    const total     = results.length || 1;

    let lastErr = null;

    for (let attempt = 0; attempt < total; attempt++) {
        const idx = (startIndex + attempt) % total;
        const pick = results[idx];
        const candidateUrl = attempt === 0 ? firstUrl : pick?.original;

        if (!candidateUrl) continue;

        try {
            if (attempt > 0) {
                console.log(`[ImageAPI]  ↻ serpapi retry [#${idx}] → ${candidateUrl.slice(0, 70)}`);
            }
            await downloadFile(candidateUrl, outPath);
            console.log(`[ImageAPI]  ✓ Downloaded from serpapi${attempt > 0 ? ` (fallback #${idx})` : ''}`);
            return true;
        } catch (e) {
            lastErr = e;
            console.warn(`[ImageAPI]  ⚠ serpapi [#${idx}] failed: ${e.message?.slice(0, 60)}`);
        }
    }

    throw lastErr || new Error('No working result found across entire cached set');
}

// ── Resolve a stock-image-sequence layer: N stock photos, pre-downloaded,
// mutated into an `image-sequence` layer that cuts between them on a
// timer — this is the "many images in one scene" layer. Reuses the exact
// same download/fallback machinery as a single stock-image layer, just
// looped once per slide, so it degrades exactly the same way per-slide
// (SerpAPI fallback chain, then other sources, then a skipped slide) and
// only falls back to a dark background if EVERY slide fails.
//
// { type: 'stock-image-sequence',
//   queries: ['F-22 cockpit', 'F-22 engine nozzle', ...],  // one photo per entry
//   // — OR, for one topic viewed from different angles instead of a list —
//   query: 'F-22 Raptor', count: 12,                        // same search,
//                                                            // 12 different results
//   source: 'serpapi', cutEvery: 3,       // seconds per slide (default:
//                                         // sceneDuration / slide count)
//   kenBurns: 'zoom-in', kenBurnsAmount: 0.3,   // applied per-slide —
//   fit: 'cover', x: 0, y: 0, width: 1080, height: 1920 }    // any kenBurns
//                                                            // type works here,
//                                                            // including the
//                                                            // new rotate-cw/
//                                                            // rotate-ccw.
async function resolveStockImageSequenceLayer(layer, stockDir) {
    const preferred   = layer.source || null;
    const orientation = layer.orientation || 'portrait';
    const queries     = Array.isArray(layer.queries) && layer.queries.length ? layer.queries : null;
    const count       = queries ? queries.length : Math.max(1, layer.count || 6);
    const baseQuery   = layer.query || 'nature landscape';

    const srcs = [];
    for (let i = 0; i < count; i++) {
        const query      = queries ? queries[i] : baseQuery;
        // Distinct queries each start at their own top result (#0). A single
        // shared query instead walks through DIFFERENT results of the same
        // search (imageIndex 0,1,2...) so it doesn't download the same photo
        // `count` times.
        const imageIndex = queries ? 0 : i;
        const id      = crypto.createHash('md5')
            .update(`seq-${query}-${preferred}-${orientation}-${imageIndex}`).digest('hex').slice(0, 12);
        const outPath = path.join(stockDir, `${id}.jpg`);

        if (fs.existsSync(outPath)) {
            console.log(`[ImageAPI] Cached (seq ${i + 1}/${count}): "${query.slice(0, 40)}" [#${imageIndex}]`);
            srcs.push(outPath);
            continue;
        }

        const chain = getSourceChain(preferred);
        let downloaded = false;

        for (const source of chain) {
            if (source === 'serpapi') {
                try {
                    const ok = await trySerpApiWithFallback(query, orientation, imageIndex, outPath);
                    if (ok) { downloaded = true; break; }
                } catch (e) {
                    console.warn(`[ImageAPI]  ⚠ serpapi exhausted all results for seq slide ${i + 1}/${count}: ${e.message?.slice(0, 80)}`);
                }
                continue;
            }
            try {
                const imageUrl = await searchSource(source, query, orientation, imageIndex);
                if (!imageUrl) continue;
                await downloadFile(imageUrl, outPath);
                downloaded = true;
                break;
            } catch (e) {
                console.warn(`[ImageAPI]  ⚠ ${source} failed for seq slide ${i + 1}/${count}: ${e.message?.slice(0, 60)}`);
            }
        }

        if (downloaded) {
            console.log(`[ImageAPI]  ✓ seq slide ${i + 1}/${count}: "${query.slice(0, 40)}"`);
            srcs.push(outPath);
        } else {
            // Skip this one slide rather than failing the whole sequence —
            // a 14-image slideshow missing one slide still looks fine; the
            // remaining cutEvery segments just cover a bit more time each.
            console.warn(`[ImageAPI]  ✗ seq slide ${i + 1}/${count} failed for "${query}" — skipping this slide`);
        }
    }

    if (srcs.length === 0) {
        console.warn('[ImageAPI]  ✗ stock-image-sequence: every slide failed — using dark fallback');
        layer.type  = 'background';
        layer.color = '#0a0a12';
        return;
    }

    layer.type = 'image-sequence';
    layer.srcs = srcs;
    // layer.cutEvery, if already set, is left as-authored. drawImageSequence
    // already defaults it to sceneDuration/srcs.length when omitted, which
    // is "one slide per equal share of the scene" — the common case.
    delete layer.query;
    delete layer.queries;
    delete layer.count;
    delete layer.source;
    delete layer.orientation;
}

// ── Resolve a URL image layer ──────────────────────────────────────────────
async function resolveUrlLayer(layer, urlDir) {
    const url     = layer.src;
    const id      = crypto.createHash('md5').update(url).digest('hex').slice(0, 16);
    const ext     = url.split('.').pop().split('?')[0].toLowerCase();
    const safe    = ['jpg','jpeg','png','webp'].includes(ext) ? ext : 'jpg';
    const outPath = path.join(urlDir, `${id}.${safe}`);

    if (fs.existsSync(outPath)) {
        layer.src = outPath;
        return;
    }

    try {
        console.log(`[ImageAPI] Downloading URL image: ${url.slice(0, 60)}...`);
        await downloadFile(url, outPath);
        layer.src = outPath;
        console.log(`[ImageAPI]  ✓ Cached to disk`);
    } catch (e) {
        console.warn(`[ImageAPI]  ⚠ URL download failed: ${e.message?.slice(0, 60)}`);
    }
}

// ── Mutate stock-image → standard image layer ──────────────────────────────
function mutateToImage(layer, src) {
    layer.type = 'image';
    layer.src  = src;
    delete layer.query;
    delete layer.source;
    delete layer.orientation;
}

// ══════════════════════════════════════════════════════════════════════════
// API IMPLEMENTATIONS
// ══════════════════════════════════════════════════════════════════════════

async function searchSource(source, query, orientation, imageIndex) {
    switch (source) {
        case 'serpapi':  return searchSerpApi(query, orientation, imageIndex);
        case 'unsplash': return searchUnsplash(query, orientation);
        case 'pexels':   return searchPexels(query, orientation);
        case 'pixabay':  return searchPixabay(query, orientation);
        case 'picsum':   return getPicsum(orientation);
        default:         return null;
    }
}

// ── SerpAPI Google Images ──────────────────────────────────────────────────
// Docs: https://serpapi.com/google-images-api
// Auth: api_key query param AND Authorization: Bearer header (belt + braces)
//
// One search call returns up to 10 results. We cache the whole list per
// query+orientation so repeated calls with the same query (different
// imageIndex) reuse the cached list instead of burning another API call.
async function searchSerpApi(query, orientation, imageIndex = 0) {
    if (!SERPAPI_KEY) throw new Error('SERPAPI_API_KEY secret not set — skipping serpapi');

    const cacheKey = `${query.toLowerCase().trim()}::${orientation}`;

    let results = serpApiResultsCache.get(cacheKey);

    if (!results) {
        const url =
            `https://serpapi.com/search.json` +
            `?engine=google_images` +
            `&q=${encodeURIComponent(query)}` +
            `&ijn=0` +
            `&num=100` +
            `&safe=active` +
            `&api_key=${SERPAPI_KEY}`;

        const data = await fetchJSON(url, { 'Authorization': `Bearer ${SERPAPI_KEY}` });
        results    = data?.images_results || [];

        if (!results.length) throw new Error('No image results from SerpAPI');

        // Filter out unusable entries once, cache the clean list
        const usable = results.filter(r => r.original && !r.original.startsWith('x-raw-image'));
        serpApiResultsCache.set(cacheKey, usable.length ? usable : results);
        results = serpApiResultsCache.get(cacheKey);

        console.log(`[ImageAPI]  SerpAPI search cached: ${results.length} result(s) for "${query.slice(0, 40)}"`);
    } else {
        console.log(`[ImageAPI]  SerpAPI cache hit (${results.length} results) for "${query.slice(0, 40)}"`);
    }

    // Prefer the requested index; large images first within that slice;
    // wrap around if imageIndex exceeds what's available.
    const safeIndex = results.length ? imageIndex % results.length : 0;
    const pick       = results[safeIndex] || results[0];

    if (!pick?.original) throw new Error('No usable image URL in SerpAPI results');

    console.log(`[ImageAPI]  SerpAPI [#${safeIndex}] → ${pick.original.slice(0, 70)}`);
    return pick.original;
}

// ── Unsplash ───────────────────────────────────────────────────────────────
async function searchUnsplash(query, orientation) {
    if (!UNSPLASH_KEY) throw new Error('No UNSPLASH_ACCESS_KEY');
    const url = `https://api.unsplash.com/photos/random` +
        `?query=${encodeURIComponent(query)}` +
        `&orientation=${orientation}` +
        `&content_filter=high` +
        `&client_id=${UNSPLASH_KEY}`;
    const data = await fetchJSON(url);
    return data?.urls?.regular || data?.urls?.full || null;
}

// ── Pexels ─────────────────────────────────────────────────────────────────
async function searchPexels(query, orientation) {
    if (!PEXELS_KEY) throw new Error('No PEXELS_API_KEY');
    const orMap = { portrait: 'portrait', landscape: 'landscape', squarish: 'square' };
    const url = `https://api.pexels.com/v1/search` +
        `?query=${encodeURIComponent(query)}` +
        `&orientation=${orMap[orientation] || 'portrait'}` +
        `&per_page=5&page=1`;
    const data  = await fetchJSON(url, { Authorization: PEXELS_KEY });
    const photos = data?.photos;
    if (!photos?.length) return null;
    const photo = photos[Math.floor(Math.random() * photos.length)];
    return photo?.src?.large2x || photo?.src?.large || null;
}

// ── Pixabay ────────────────────────────────────────────────────────────────
async function searchPixabay(query, orientation) {
    if (!PIXABAY_KEY) throw new Error('No PIXABAY_API_KEY');
    const orMap = { portrait: 'vertical', landscape: 'horizontal', squarish: 'square' };
    const url = `https://pixabay.com/api/` +
        `?key=${PIXABAY_KEY}` +
        `&q=${encodeURIComponent(query)}` +
        `&image_type=photo` +
        `&orientation=${orMap[orientation] || 'vertical'}` +
        `&safesearch=true` +
        `&per_page=5` +
        `&min_width=1080`;
    const data = await fetchJSON(url);
    const hits = data?.hits;
    if (!hits?.length) return null;
    const hit = hits[Math.floor(Math.random() * hits.length)];
    return hit?.largeImageURL || hit?.webformatURL || null;
}

// ── Picsum (no key, fallback) ──────────────────────────────────────────────
async function getPicsum(orientation) {
    const w    = orientation === 'landscape' ? 1920 : 1080;
    const h    = orientation === 'landscape' ? 1080 : 1920;
    const seed = Math.floor(Math.random() * 1000);
    return `https://picsum.photos/seed/${seed}/${w}/${h}`;
}

// ══════════════════════════════════════════════════════════════════════════
// NETWORK HELPERS
// ══════════════════════════════════════════════════════════════════════════

function fetchJSON(url, headers = {}) {
    return new Promise((resolve, reject) => {
        const lib  = url.startsWith('https') ? https : http;
        const opts = {
            headers: { 'User-Agent': 'APEX-Engine/2.0', ...headers },
            timeout: 10000,
        };
        lib.get(url, opts, res => {
            if ([301,302,303,307,308].includes(res.statusCode) && res.headers.location) {
                const nextUrl = new URL(res.headers.location, url).toString();
                return fetchJSON(nextUrl, headers).then(resolve).catch(reject);
            }
            if (res.statusCode !== 200) return reject(new Error(`HTTP ${res.statusCode}`));
            let data = '';
            res.on('data', c => data += c);
            res.on('end', () => {
                try { resolve(JSON.parse(data)); }
                catch (e) { reject(new Error('JSON parse error')); }
            });
        }).on('error', reject).on('timeout', () => reject(new Error('Timeout')));
    });
}

function downloadFile(fileUrl, outPath, headers = {}) {
    return new Promise((resolve, reject) => {
        fse.ensureDirSync(path.dirname(outPath));
        const opts = { headers: { 'User-Agent': 'APEX-Engine/2.0', ...headers }, timeout: 30000 };

        const makeReq = (url) => {
            const proto = url.startsWith('https') ? https : http;
            proto.get(url, opts, res => {
                if ([301,302,303,307,308].includes(res.statusCode) && res.headers.location) {
                    res.resume();
                    // Location can be relative (e.g. Medium's image proxy
                    // redirects to a bare path like "/v2/...") — resolve it
                    // against the URL we just requested before following it,
                    // or http.get() throws ERR_INVALID_URL on the bare path.
                    const nextUrl = new URL(res.headers.location, url).toString();
                    return makeReq(nextUrl);
                }
                if (res.statusCode !== 200) {
                    return reject(new Error(`HTTP Error ${res.statusCode}: ${url.slice(0,80)}`));
                }
                const ct = res.headers['content-type'] || '';
                if (ct.includes('text/html') && !outPath.endsWith('.html')) {
                    res.resume();
                    return reject(new Error(`Server returned HTML instead of image`));
                }
                const file = fs.createWriteStream(outPath);
                res.pipe(file);
                file.on('finish', () => {
                    file.close(() => {
                        const size = fs.existsSync(outPath) ? fs.statSync(outPath).size : 0;
                        if (size < 1024) {
                            fs.unlink(outPath, () => {});
                            reject(new Error(`File too small (${size}B) — likely error response`));
                        } else {
                            resolve(outPath);
                        }
                    });
                });
                file.on('error', err => { fs.unlink(outPath, () => {}); reject(err); });
            }).on('error', reject).on('timeout', () => reject(new Error('Download timeout')));
        };
        makeReq(fileUrl);
    });
}

module.exports = { resolveStockImages, downloadFile, fetchJSON };