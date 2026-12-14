'use strict';
// The voice for chronos narrate (2.9.17): the text-to-speech already on your device, free and offline-capable.
//   · phone (Termux): termux-tts-speak (needs the Termux:API app and `pkg install termux-api`); your Android voice
//     engine decides the voice (Google's natural voices by default). CHRONOS_VOICE_ENGINE picks another engine
//     (chronos narrate --voices lists them), CHRONOS_VOICE_LANG / CHRONOS_VOICE_REGION / CHRONOS_VOICE_VARIANT pick
//     the voice, CHRONOS_VOICE_RATE and CHRONOS_VOICE_PITCH (1.0 = normal) tune it.
//   · Mac: say (CHRONOS_VOICE = a voice name from `say -v ?`) · Linux: spd-say, else espeak-ng.
// Claude's own voice-mode voices are not available to apps outside the Claude app, so they cannot be used here.
const { spawn, spawnSync } = require('child_process');

const has = (bin) => { try { return spawnSync(process.platform === 'win32' ? 'where' : 'which', [bin], { encoding: 'utf8' }).status === 0; } catch (_) { return false; } };
const num = (v, lo, hi) => { const n = Number(v); return Number.isFinite(n) && n >= lo && n <= hi ? n : null; };

/** the command that speaks one line on this device → { bin, args(text), name } or null */
function backend(get = () => undefined, which = has) {
  const rate = num(get('CHRONOS_VOICE_RATE'), 0.25, 4), pitch = num(get('CHRONOS_VOICE_PITCH'), 0.25, 4);
  if (which('termux-tts-speak')) {
    const base = [];
    for (const [k, f] of [['CHRONOS_VOICE_ENGINE', '-e'], ['CHRONOS_VOICE_LANG', '-l'], ['CHRONOS_VOICE_REGION', '-n'], ['CHRONOS_VOICE_VARIANT', '-v']]) { const v = String(get(k) || '').trim(); if (v && /^[\w.@-]{1,80}$/.test(v)) base.push(f, v); }
    if (rate) base.push('-r', String(rate)); if (pitch) base.push('-p', String(pitch));
    return { bin: 'termux-tts-speak', args: (t) => [...base, t], name: 'Android text-to-speech (termux-tts-speak)' };
  }
  if (process.platform === 'darwin' && which('say')) {
    const v = String(get('CHRONOS_VOICE') || '').trim(); const base = v && /^[\w .()-]{1,60}$/.test(v) ? ['-v', v] : [];
    if (rate) base.push('-r', String(Math.round(175 * rate)));
    return { bin: 'say', args: (t) => [...base, t], name: 'macOS say' };
  }
  if (which('spd-say')) return { bin: 'spd-say', args: (t) => ['-w', ...(rate ? ['-r', String(Math.round((rate - 1) * 50))] : []), t], name: 'speech-dispatcher' };
  if (which('espeak-ng')) return { bin: 'espeak-ng', args: (t) => [...(rate ? ['-s', String(Math.round(175 * rate))] : []), t], name: 'eSpeak NG' };
  return null;
}

/**
 * speak one line → { done: Promise<'done'|'stopped'|'failed'|'timeout'>, stop() } (text only goes to the local speech
 * engine). A deadline (about 1 s per 12 characters, at least 20 s, at most 6 min) ends a speech command that never
 * returns (termux-tts-speak waits forever when the Termux:API app is missing): its whole process group is killed.
 */
function speak(b, text, run = spawn, { deadlineMs } = {}) {
  let child; let stopped = false; let timer = null;
  const line = String(text).slice(0, 3900);
  const limit = deadlineMs || Math.min(360000, Math.max(20000, Math.round(line.length / 12) * 1000 + 10000));
  const killAll = () => { try { process.kill(-child.pid, 'SIGKILL'); } catch (_) { try { child && child.kill('SIGKILL'); } catch (__) { /* gone */ } } };
  const done = new Promise((resolve) => {
    const end = (r) => { clearTimeout(timer); resolve(r); };
    try { child = run(b.bin, b.args(line), { stdio: 'ignore', detached: true }); } catch (_) { resolve('failed'); return; }
    timer = setTimeout(() => { killAll(); end('timeout'); }, limit);
    child.on('error', () => end('failed'));
    child.on('exit', (code) => end(stopped ? 'stopped' : code === 0 ? 'done' : 'failed'));
  });
  return { done, stop: () => { stopped = true; try { process.kill(-child.pid, 'SIGTERM'); } catch (_) { try { child && child.kill('SIGTERM'); } catch (__) { /* gone */ } } } };
}

/** the voice engines on an Android phone (termux-tts-engines, 15 s at most) → Promise<array | null> (null elsewhere) */
async function engines(which = has, run) {
  if (!which('termux-tts-engines')) return null;
  const r = await (run || require('./notify.cjs').runBounded)('termux-tts-engines', [], { timeoutMs: 15000 });
  if (r.timedOut || r.code !== 0) return null;
  try { return JSON.parse(r.stdout || '[]'); } catch (_) { return null; }
}

module.exports = { backend, speak, engines };
