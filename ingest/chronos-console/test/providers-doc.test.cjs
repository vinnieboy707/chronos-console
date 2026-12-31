// PURPOSE: Providers doc.test module or file in chronos-console.
'use strict';
// The provider ingestion cannot drift: every address and every API host INGESTED.md names must exist in the code it
// says enforces it, and every chain in the registry must be documented with every contract address it carries. A doc
// that agrees with nothing is prose; this test is what makes it an ingestion.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const DOC = 'docs/providers/INGESTED.md';
const N = require('../lib/networks.cjs');

// The code the doc may point at: this package's lib/, and the repository tooling/lib/ the Firecrawl entry names.
const ROOTS = ['lib', '../../tooling/lib'].map((d) => path.join(ROOT, d)).filter((d) => fs.existsSync(d));
const codeText = ROOTS.flatMap((d) => fs.readdirSync(d)
  .filter((f) => /\.(?:c|m)?js$/.test(f) && fs.statSync(path.join(d, f)).isFile())
  .map((f) => fs.readFileSync(path.join(d, f), 'utf8')))
  .concat([fs.readFileSync(path.join(ROOT, 'venues.json'), 'utf8')]).join('\n');
const codeAddresses = [...new Set((codeText.match(/0x[0-9a-fA-F]{40}/g) || []).map((a) => a.toLowerCase()))];
const doc = fs.readFileSync(path.join(ROOT, DOC), 'utf8').replace(/\r\n/g, '\n');

// The doc elides the middle of an address (`0x794a…4814aD`): both visible ends must name one real code address.
const elided = (text) => [...text.matchAll(/0x([0-9a-fA-F]{4,})…([0-9a-fA-F]{4,6})/g)].map((m) => [m[0], m[1].toLowerCase(), m[2].toLowerCase()]);
const names = (addr) => {
  const a = addr.toLowerCase();
  return doc.toLowerCase().includes(a) || elided(doc).some(([, head, tail]) => a.startsWith('0x' + head) && a.endsWith(tail));
};

// Hosts the doc names on purpose but the console must never call. Each needs the reason it is in no code file.
const NOT_USED = {
  'mainnet-sequencer.base.org': 'submit-only endpoint: the doc records that it is never used for reads',
};

test('every address in the provider doc exists in the code', () => {
  const full = [...new Set(doc.match(/0x[0-9a-fA-F]{40}/g) || [])];
  assert.ok(full.length >= 3, 'the doc still names the shared contract addresses in full');
  for (const a of full) assert.ok(codeAddresses.includes(a.toLowerCase()), `${DOC} names ${a}, which no code file carries`);
  const abbr = elided(doc);
  assert.ok(abbr.length >= 5, 'the doc still elides the addresses it quotes');
  for (const [written, head, tail] of abbr) {
    assert.ok(codeAddresses.some((a) => a.startsWith('0x' + head) && a.endsWith(tail)),
      `${DOC} names ${written}, which matches no address in lib/ (head 0x${head}, tail ${tail})`);
  }
});

test('every host in the provider doc is one the code calls', () => {
  const hosts = [...new Set([...doc.matchAll(/`([^`\n]+)`/g)]
    .flatMap((m) => [...m[1].matchAll(/\b((?:[a-z0-9-]+\.)+(?:com|org|io|net|dev|co|app|xyz|so|gov|ai))\b/gi)])
    .map((m) => m[1].toLowerCase()))];
  assert.ok(hosts.length >= 8, 'the doc still names the endpoints it uses');
  for (const h of hosts) {
    if (NOT_USED[h]) continue;
    assert.ok(codeText.toLowerCase().includes(h), `${DOC} names ${h}, which no code file calls`);
  }
});

test('every venue in venues.json is documented with its addresses', () => {
  const venues = require('../venues.json').venues;
  assert.ok(venues.length >= 10, 'venues.json still lists the exchanges the engine can use');
  for (const v of venues) {
    assert.ok(doc.includes('`' + v.id + '`'), `${DOC} does not document the ${v.id} venue`);
    for (const k of ['factory', 'router', 'quoter']) {
      if (!v[k]) continue;
      assert.ok(names(v[k]), `${DOC} does not document ${v.id} ${k} ${v[k]}`);
    }
  }
});

test('every chain registry entry is documented with every address it carries', () => {
  for (const [key, net] of Object.entries(N.NETWORKS)) {
    assert.ok(doc.includes(net.name) || doc.includes(key), `${DOC} does not document the ${net.name} registry entry`);
    for (const c of N.CONTRACTS) {
      if (net[c] === null) {
        assert.match(doc, new RegExp(`${net.name}[^\\n]*\\babsent\\b`, 'i'), `${DOC} does not record ${c} as absent on ${net.name}`);
        continue;
      }
      assert.ok(names(net[c]), `${DOC} does not document ${net.name} ${c} ${net[c]}`);
    }
  }
});
