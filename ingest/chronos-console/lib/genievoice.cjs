// PURPOSE: Genievoice module or file in chronos-console.
'use strict';
// Genie's speaking voice: a sex and an accent you choose once, saved in your .env, applied to the speech engine that
// is already on the device (lib/voice.cjs). It is honest about what each platform can do: macOS ships named voices
// per accent and sex; Android text-to-speech picks the voice from a language tag and lets the engine choose the
// speaker (a name is only used when your engine exposes one). Nothing is downloaded and nothing is sent: the text
// goes to the local speech engine, exactly as chronos narrate already does.
const ACCENTS = {
  'en-US': { name: 'American', lang: 'en-US', male: 'Alex', female: 'Samantha', neutral: 'Alex' },
  'en-GB': { name: 'British', lang: 'en-GB', male: 'Daniel', female: 'Kate', neutral: 'Daniel' },
  'en-AU': { name: 'Australian', lang: 'en-AU', male: 'Lee', female: 'Karen', neutral: 'Lee' },
  'en-IE': { name: 'Irish', lang: 'en-IE', male: 'Moira', female: 'Moira', neutral: 'Moira' },
  'en-IN': { name: 'Indian', lang: 'en-IN', male: 'Rishi', female: 'Tessa', neutral: 'Rishi' },
  'en-ZA': { name: 'South African', lang: 'en-ZA', male: 'Tessa', female: 'Tessa', neutral: 'Tessa' },
  'en-CA': { name: 'Canadian', lang: 'en-CA', male: 'Alex', female: 'Samantha', neutral: 'Alex' },
  'en-NZ': { name: 'New Zealand', lang: 'en-NZ', male: 'Lee', female: 'Karen', neutral: 'Lee' },
};
const SEXES = ['female', 'male', 'neutral'];

const pick = (v, allowed, fallback) => { const s = String(v || '').trim().toLowerCase(); return allowed.includes(s) ? s : fallback; };

/** what to say to the speech engine → { sex, accent, lang, voice, why } (voice is a suggestion for named engines) */
function resolve({ sex, accent } = {}) {
  const s = pick(sex, SEXES, 'neutral');
  const a = ACCENTS[String(accent || '').trim()] ? String(accent).trim() : 'en-US';
  const v = ACCENTS[a];
  return { sex: s, accent: a, accentName: v.name, lang: v.lang, voice: v[s], why: `${v.name} English, ${s === 'neutral' ? 'the engine’s default speaker' : s} — ${v.lang}` };
}

/** save the choice in the settings file (the same writer chronos set uses) → { ok, file, wrote } */
function save({ sex, accent, envFile }) {
  if (!envFile) return { ok: false, why: 'no .env found: run chronos setup first' };
  const r = resolve({ sex, accent });
  const E = require('./envfile.cjs');
  const doc = E.load(envFile);
  E.set(doc, 'CHRONOS_GENIE_VOICE_SEX', r.sex);
  E.set(doc, 'CHRONOS_GENIE_ACCENT', r.accent);
  // the language tag is what Android and espeak actually use; it is set from the accent, not typed twice
  E.set(doc, 'CHRONOS_VOICE_LANG', r.lang);
  E.save(doc);
  return { ok: true, file: envFile, wrote: r };
}

/** the settings the voice engine should see (an explicit CHRONOS_VOICE_LANG still wins over the accent) */
function apply(get) {
  const r = resolve({ sex: get('CHRONOS_GENIE_VOICE_SEX'), accent: get('CHRONOS_GENIE_ACCENT') });
  return { ...r, lang: String(get('CHRONOS_VOICE_LANG') || r.lang) };
}

/** the usage line and the current choice */
function render(get) {
  const r = apply(get);
  return [
    `Voice: ${r.accentName} English, ${r.sex} · ${r.lang}${r.voice ? ` · voice ${r.voice} where the engine names voices` : ''}`,
    'Change it: chronos genie voice --sex female|male|neutral --accent en-US|en-GB|en-AU|en-IE|en-IN|en-CA|en-NZ|en-ZA',
    'Then hear it: chronos narrate "Genie here. The engine is running and nothing needs you."',
    'Android: the speech engine chooses the speaker from the language tag; a named voice is used only when your engine exposes one.',
  ];
}

module.exports = { ACCENTS, SEXES, resolve, save, apply, render };
