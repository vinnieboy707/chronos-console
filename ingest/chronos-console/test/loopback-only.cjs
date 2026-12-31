// PURPOSE: Loopback only module or file in chronos-console.
'use strict';
// Loaded with --require into an engine that a test runs against the local test chain (test/devchain.cjs). Such a
// test must not depend on any outside host: the engine also starts background readers that go to the internet (the
// Arbitrum sequencer feed, the portal database, the daily real checks on public nodes, Blockscout), and their answer,
// their silence or a proxy's refusal used to decide whether the test passed. Here every TCP connection to a host
// that is not this machine is sent to 127.0.0.1 port 9, where nothing listens: the caller gets a real, immediate
// "connection refused" from the real network stack (fetch, WebSocket, http, ethers alike), exactly what it gets when
// a host is down, and the test runs the same with or without an internet connection.
//
// The host it asked for is appended to CHRONOS_TEST_OUTSIDE_LOG (one line per attempt) so a failing test can name it.
// Only ever loaded with --require into a child process: requiring it from a test file would redirect that file too.
const net = require('net');
const fs = require('fs');

const LOOPBACK = /^(127\.\d+\.\d+\.\d+|localhost|::1|\[::1\])$/i;
const REFUSED = { host: '127.0.0.1', port: 9 }; // nothing listens on 9 (isolate.cjs uses the same port for the release service)
const logFile = process.env.CHRONOS_TEST_OUTSIDE_LOG;

const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
  const first = Array.isArray(args[0]) ? args[0][0] : args[0];
  // a unix socket path or a loopback host is left alone; so is the (port, host) call form when the host is loopback
  if (first && typeof first === 'object' && !first.path && first.host !== undefined && !LOOPBACK.test(String(first.host))) {
    if (logFile) { try { fs.appendFileSync(logFile, `${first.host}:${first.port}\n`); } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* the redirect below still runs */ } }
    const copy = { ...first, ...REFUSED };
    delete copy.lookup; // 127.0.0.1 needs no lookup, and a custom lookup would resolve the outside name again
    if (Array.isArray(args[0])) args[0] = [copy, ...args[0].slice(1)]; else args[0] = copy;
  } else if ((typeof first === 'number' || typeof first === 'string') && typeof args[1] === 'string' && !LOOPBACK.test(args[1])) {
    if (logFile) { try { fs.appendFileSync(logFile, `${args[1]}:${first}\n`); } catch (_) { /* strict: best-effort cleanup; failure is intentionally ignored (reviewed 2026-12-31) */  /* the redirect below still runs */ } }
    args[0] = REFUSED.port; args[1] = REFUSED.host;
  }
  return connect.apply(this, args);
};
