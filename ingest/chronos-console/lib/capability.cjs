// PURPOSE: Capability module or file in chronos-console.
'use strict';
// Can this codebase use the contract it deploys?
//
// The V3 contract is broad on purpose: an enum of flash-loan sources, an enum of DEX kinds, a leg limit, and a set of
// allowed factories/routers. Broad contract + narrow client is the failure mode worth catching, because deploying it
// proves nothing about whether anything can call it. So this reads the Solidity that ships, reads venues.json, and
// looks for the encoder that would build `execute(...)` — then reports each capability as present, absent or unused.
//
// It measures; it does not guess. If the encoder is missing, the answer is "cannot execute", not "should work".
const fs = require('fs');
const path = require('path');

const read = (f) => { try { return fs.readFileSync(f, 'utf8'); } catch (_) { return ''; } };
const enumOf = (sol, name) => {
  const m = sol.match(new RegExp(`enum\\s+${name}\\s*\\{([^}]*)\\}`));
  return m ? m[1].split(',').map((s) => s.trim()).filter(Boolean) : [];
};
// how each contract source is named on the console side
const SOURCE_LENDER = { AaveV3: 'aave_v3', BalancerV2: 'balancer_v2', MorphoBlue: 'morpho_blue', UniswapV4: 'v4' };

function audit({ root = path.join(__dirname, '..') } = {}) {
  const sol = read(path.join(root, 'contracts', 'v3', 'ChronosFlashArbV3.sol'));
  if (!sol) return { ok: false, why: 'contracts/v3/ChronosFlashArbV3.sol is missing: nothing to compare against' };
  const sources = enumOf(sol, 'Source');
  const dexKinds = enumOf(sol, 'Dex');
  const legs = sol.match(/MAX_LEGS\s*=\s*(\d+)/);
  const maxLegs = legs ? Number(legs[1]) : null;

  const venuesFile = path.join(root, 'venues.json');
  let venues = [];
  try { venues = (JSON.parse(read(venuesFile)).venues || []); } catch (_) { venues = []; }
  const kinds = [...new Set(venues.map((v) => v.kind))];
  const executable = venues.filter((v) => v.executable);

  // the console's own library text: is a lender id used, and is there any encoder of execute(...)?
  const libDir = path.join(root, 'lib');
  const libFiles = fs.existsSync(libDir) ? fs.readdirSync(libDir).filter((f) => f.endsWith('.cjs')) : [];
  const libText = libFiles.map((f) => read(path.join(libDir, f))).join('\n');
  const sourceRows = sources.map((s) => {
    const id = SOURCE_LENDER[s] || null;
    return { source: s, consoleId: id, usedByConsole: !!(id && new RegExp(`'${id}'|"${id}"`).test(libText)) };
  });
  const encoderFile = libFiles.find((f) => {
    const t = read(path.join(libDir, f));
    return /ChronosFlashArbV3\.json/.test(t) && /['"]execute['"]/.test(t);
  }) || null;
  const deployOnly = libFiles.filter((f) => /ChronosFlashArbV3\.json/.test(read(path.join(libDir, f))));

  return {
    ok: true,
    contract: { file: 'contracts/v3/ChronosFlashArbV3.sol', sources, dexKinds, maxLegs, functions: (sol.match(/function\s+\w+/g) || []).length },
    console: {
      venues: venues.length, kinds, executable: executable.length,
      notExecutable: venues.filter((v) => !v.executable).map((v) => v.id),
      sources: sourceRows, encoder: encoderFile, touchesContract: deployOnly,
    },
    gaps: [
      ...(encoderFile ? [] : [{ id: 'no-encoder', what: 'no library builds execute(...)', why: 'the console can deploy, configure and read the contract, but cannot send a flash-loan call through it', fix: 'add a leg encoder that maps a route to (Source, Leg[]) and test it against the artifact' }]),
      ...sourceRows.filter((s) => !s.usedByConsole).map((s) => ({ id: `source-unused:${s.source}`, what: `${s.source} is in the contract but no console lender uses it`, why: s.consoleId ? `expected console id "${s.consoleId}" is never referenced` : 'no console id is mapped', fix: 'wire it in the lender order, or remove it from the contract' })),
      ...(executable.length < venues.length ? [{ id: 'venues-view-only', what: `${venues.length - executable.length} of ${venues.length} venues cannot execute`, why: 'they are quoted but have no wired factory/router path', fix: 'verify and wire them (chronos history study names them)' }] : []),
    ],
  };
}

/** One block per finding, for the terminal. */
function lines(a) {
  if (!a.ok) return [a.why];
  const out = [
    `contract: ${a.contract.sources.length} flash-loan sources (${a.contract.sources.join(', ')}) · ${a.contract.dexKinds.length} DEX kinds (${a.contract.dexKinds.join(', ')}) · MAX_LEGS ${a.contract.maxLegs}`,
    `console:  ${a.console.venues} venues (${a.console.executable} executable, ${a.console.notExecutable.length} quote-only: ${a.console.notExecutable.join(', ') || 'none'})`,
    `sources:  ${a.console.sources.map((s) => `${s.source}${s.usedByConsole ? ' ✓' : ' ✗'}`).join(' · ')}`,
    `encoder:  ${a.console.encoder || 'none — execute(...) cannot be built by this console'}`,
  ];
  for (const g of a.gaps) out.push(`gap: ${g.what} — ${g.fix}`);
  return out;
}

module.exports = { audit, lines, enumOf, SOURCE_LENDER };
