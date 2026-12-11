'use strict';
/**
 * encoder.js
 * 
 * High-quality video encoder using FFmpeg.
 * Accepts JPEG frame stream via stdin, mixes audio, outputs MP4.
 * 
 * Output spec (social media optimised):
 *   - 1080×1920 (9:16 portrait) or custom from config
 *   - H.264 High 4.1, CRF 18, preset medium
 *   - AAC 192kbps stereo
 *   - faststart (web/mobile playback)
 *   - yuv420p (universal compatibility)
 */

const { spawn } = require('child_process');
const path      = require('path');
const fs        = require('fs');

class VideoEncoder {
    /**
     * @param {object} opts
     * @param {string} opts.outPath      - output .mp4 file path
     * @param {number} opts.fps          - frames per second (default 30)
     * @param {number} opts.width        - frame width  (default 1080)
     * @param {number} opts.height       - frame height (default 1920)
     * @param {string[]} opts.audioPaths - array of WAV paths to mix
     * @param {object} opts.audioMix     - {volumes: [0.9, 0.3], bgLoop: true}
     * @param {string} opts.bgMusic      - optional background music file
     * @param {number} opts.bgMusicVol   - background music volume 0-1 (default 0.25)
     * @param {number} opts.crf          - quality (default 18, lower=better)
     * @param {string} opts.preset       - ffmpeg preset (default 'medium')
     * @param {string} opts.format       - 'portrait' | 'landscape' | 'square'
     */
    constructor(opts = {}) {
        this.opts     = opts;
        this.outPath  = opts.outPath || 'output.mp4';
        this.fps      = opts.fps    || 30;
        this.crf      = opts.crf    || 18;
        this.preset   = process.env.APEX_X264_PRESET || opts.preset || 'medium';

        // Resolve dimensions from format shorthand
        const fmt = opts.format || 'portrait';
        if (opts.width && opts.height) {
            this.W = opts.width; this.H = opts.height;
        } else {
            const dims = { portrait: [1080,1920], landscape: [1920,1080], square: [1080,1080] };
            [this.W, this.H] = dims[fmt] || dims.portrait;
        }

        this.proc     = null;
        this.started  = false;
        this.frameCount = 0;
        this._dead    = false;   // true once ffmpeg stdin is closed/errored
        // FIX: video duration needed to bound apad and anullsrc so FFmpeg terminates
        this._videoDurSecs = opts.videoDurSecs || null;
    }

    /**
     * Start the FFmpeg process.
     * Audio files are mixed together and merged with video.
     */
    async start(audioPaths = [], bgMusic = null, bgMusicVol = 0.25, sourceAudioPaths = []) {
        const args = this._buildArgs(audioPaths, bgMusic, bgMusicVol, sourceAudioPaths);

        console.log('[Encoder] Starting FFmpeg...');
        console.log('[Encoder] Output:', this.outPath);
        console.log('[Encoder] Size:', `${this.W}×${this.H}`, '| FPS:', this.fps, '| CRF:', this.crf, '| Preset:', this.preset);

        this.proc = spawn('ffmpeg', args, {
            stdio: ['pipe', 'pipe', 'pipe']
        });

        // Silence EPIPE — we guard writes with this._dead instead
        this.proc.stdin.on('error', (err) => {
            if (err.code === 'EPIPE' || err.code === 'ERR_STREAM_DESTROYED') {
                this._dead = true;
            } else {
                console.warn('[Encoder] stdin error:', err.message);
            }
        });

        this.proc.stderr.on('data', d => {
            const msg = d.toString();
            if (msg.includes('frame=') || msg.includes('Error') || msg.includes('error')) {
                process.stderr.write('[FFmpeg] ' + msg.split('\n')[0] + '\n');
            }
        });

        this.proc.stdout.on('data', () => {});

        this.started = true;
        this._closePromise = new Promise((resolve, reject) => {
            this.proc.on('close', code => {
                this._dead = true;
                if (code === 0) {
                    const stat = fs.existsSync(this.outPath) ? fs.statSync(this.outPath) : null;
                    const mb   = stat ? (stat.size/1024/1024).toFixed(1) : '?';
                    console.log(`[Encoder] ✓ Done — ${mb} MB — ${this.frameCount} frames`);
                    resolve(this.outPath);
                } else {
                    reject(new Error(`FFmpeg exited with code ${code}`));
                }
            });
            this.proc.on('error', (err) => { this._dead = true; reject(err); });
        });

        return this._closePromise;
    }

    /**
     * Write a JPEG frame buffer to stdin.
     * Returns false if encoder is no longer accepting frames.
     */
    writeFrame(jpegBuffer) {
        if (this._dead || !this.proc || !this.proc.stdin.writable) return false;
        try {
            this.frameCount++;
            const ok = this.proc.stdin.write(jpegBuffer);
            // Basic backpressure: if buffer is full, we just continue (CI is single-threaded)
            return ok;
        } catch (e) {
            this._dead = true;
            return false;
        }
    }

    /**
     * Signal end of frames then wait for FFmpeg to finish.
     */
    async finish() {
        if (!this._dead && this.proc && this.proc.stdin.writable) {
            await new Promise(r => this.proc.stdin.end(r));
        }
        return this._closePromise;
    }

    // ── FFmpeg argument builder ─────────────────────────────────────────────
    _buildArgs(audioPaths, bgMusic, bgMusicVol, sourceAudioPaths = []) {
        // Parallel render support (engine-ci.js renderParallel):
        //  • opts.videoOnly       — worker segment: frames in, H.264 out, no audio
        //  • opts.videoConcatList — final pass: stream-copy the joined segments
        //                           and mix audio exactly as the normal path does
        if (this.opts.videoOnly) {
            return [
                '-y', '-f', 'image2pipe', '-vcodec', 'mjpeg', '-r', String(this.fps), '-i', 'pipe:0',
                '-an', '-vcodec', 'libx264', '-profile:v', 'high', '-level:v', '4.1',
                '-preset', this.preset, '-crf', String(this.crf), '-pix_fmt', 'yuv420p',
                '-vf', `scale=${this.W}:${this.H},setsar=1`, '-r', String(this.fps),
                this.outPath,
            ];
        }
        const concatMode = !!this.opts.videoConcatList;

        const args = ['-y'];

        // ── Video input (JPEG pipe, or joined segments in concat mode) ──────
        if (concatMode) {
            args.push('-nostdin', '-f', 'concat', '-safe', '0', '-i', this.opts.videoConcatList);
        } else {
            args.push(
                '-f',   'image2pipe',
                '-vcodec', 'mjpeg',
                '-r',   String(this.fps),
                '-i',   'pipe:0'
            );
        }

        // ── Audio inputs ─────────────────────────────────────────────────────
        // Scene WAV files are CONCATENATED sequentially (not mixed in parallel)
        const voicePaths = audioPaths.filter(ap => ap && fs.existsSync(ap) && fs.statSync(ap).size > 100);
        for (const ap of voicePaths) args.push('-i', ap);

        // Kept source-clip audio (video/pexels-video keepAudio: true), one
        // wav per scene (silence-filled where a scene has none) — same
        // concat-then-mix treatment as voicePaths, just a separate track so
        // it can be leveled independently instead of fighting narration.
        const srcPaths = (sourceAudioPaths || []).filter(ap => ap && fs.existsSync(ap));
        const nSrc     = srcPaths.length;
        for (const ap of srcPaths) args.push('-i', ap);

        const hasBg  = bgMusic && fs.existsSync(bgMusic);
        if (hasBg) args.push('-stream_loop', '-1', '-i', bgMusic);

        const nVoice   = voicePaths.length;
        const hasAudio = nVoice > 0 || nSrc > 0 || hasBg;

        // ── Filter complex ──────────────────────────────────────────────────
        if (hasAudio) {
            const parts = [];

            if (nVoice > 0) {
                // Normalise every voice track to 44100 stereo
                for (let i = 0; i < nVoice; i++) {
                    parts.push(`[${i+1}:a]aresample=44100,aformat=channel_layouts=stereo[a${i}]`);
                }
                // CONCAT all scenes end-to-end  →  [voice]
                if (nVoice === 1) {
                    parts.push(`[a0]anull[voice]`);
                } else {
                    const ins = Array.from({ length: nVoice }, (_, i) => `[a${i}]`).join('');
                    parts.push(`${ins}concat=n=${nVoice}:v=0:a=1[voice]`);
                }
            }

            // Source-clip audio inputs sit right after the voice inputs.
            const srcBaseIdx = nVoice + 1;
            if (nSrc > 0) {
                for (let i = 0; i < nSrc; i++) {
                    parts.push(`[${srcBaseIdx + i}:a]aresample=44100,aformat=channel_layouts=stereo[s${i}]`);
                }
                if (nSrc === 1) {
                    parts.push(`[s0]anull[srcaudio]`);
                } else {
                    const ins = Array.from({ length: nSrc }, (_, i) => `[s${i}]`).join('');
                    parts.push(`${ins}concat=n=${nSrc}:v=0:a=1[srcaudio]`);
                }
            }

            const bgIdx = nVoice + nSrc + 1;

            if (hasBg && nVoice > 0 && nSrc > 0) {
                parts.push(`[${bgIdx}:a]aresample=44100,aformat=channel_layouts=stereo,volume=${bgMusicVol}[bgn]`);
                parts.push(`[voice]apad[vpadded];[vpadded][srcaudio][bgn]amix=inputs=3:duration=first:normalize=0[aout]`);
            } else if (hasBg && nVoice > 0) {
                parts.push(`[${bgIdx}:a]aresample=44100,aformat=channel_layouts=stereo,volume=${bgMusicVol}[bgn]`);
                // FIX: use duration=first so bg music is bounded by the voice track length,
                // then apad only fills any gap between voice end and video end (not forever).
                parts.push(`[voice]apad[vpadded];[vpadded][bgn]amix=inputs=2:duration=first:normalize=0[aout]`);
            } else if (hasBg && nSrc > 0) {
                parts.push(`[${bgIdx}:a]aresample=44100,aformat=channel_layouts=stereo,volume=${bgMusicVol}[bgn]`);
                parts.push(`[srcaudio]apad[spadded];[spadded][bgn]amix=inputs=2:duration=first:normalize=0[aout]`);
            } else if (nVoice > 0 && nSrc > 0) {
                parts.push(`[voice]apad[vpadded];[vpadded][srcaudio]amix=inputs=2:duration=first:normalize=0[aout]`);
            } else if (nSrc > 0) {
                parts.push(`[srcaudio]anull[aout]`);
            } else if (hasBg) {
                parts.push(`[${bgIdx}:a]aresample=44100,volume=${bgMusicVol}[aout]`);
            } else {
                // FIX: apad without whole_dur loops forever when there is no bg music.
                // Bound it to the video duration so FFmpeg terminates.
                parts.push(`[voice]apad=whole_dur=${this._videoDurSecs || 120}[aout]`);
            }

            args.push('-filter_complex', parts.join(';'));
            args.push('-map', '0:v', '-map', '[aout]');
        } else {
            // No audio at all — inject a bounded silent track.
            // FIX: -f lavfi -t N -i anullsrc MUST appear before any -map flags.
            // Placing -map 0:v first caused FFmpeg to treat the subsequent -f/-t/-i
            // as output options → "cannot be applied to input url" → exit code 234.
            const silDur = this._videoDurSecs || 10;
            args.push('-f', 'lavfi', '-t', String(silDur), '-i', 'anullsrc=r=44100:cl=stereo');
            args.push('-map', '0:v', '-map', '1:a');
        }

        // ── Video codec settings ────────────────────────────────────────────
        if (concatMode) {
            args.push('-c:v', 'copy');
        } else {
            args.push(
                '-vcodec', 'libx264',
                '-profile:v', 'high',
                '-level:v', '4.1',
                '-preset', this.preset,
                '-crf', String(this.crf),
                '-pix_fmt', 'yuv420p',
                '-vf', `scale=${this.W}:${this.H},setsar=1`,
                '-r', String(this.fps)
            );
        }

        // ── Audio codec settings ────────────────────────────────────────────
        if (hasAudio) {
            args.push(
                '-acodec', 'aac',
                '-b:a', '192k',
                '-ar', '44100',
                '-ac', '2'
            );
        }

        // ── Container & optimization ────────────────────────────────────────
        // FIX: -t must come BEFORE the output path — FFmpeg ignores output options after path.
        // This hard-clamps the MP4 to exactly the rendered frame duration,
        // preventing any audio overflow (apad, bg music, concat) from adding silent tail.
        if (this._videoDurSecs) {
            args.push('-t', this._videoDurSecs.toFixed(3));
        }
        args.push(
            '-movflags', '+faststart',
            '-brand',    'mp42',
            this.outPath
        );

        return args;
    }
}

module.exports = { VideoEncoder };