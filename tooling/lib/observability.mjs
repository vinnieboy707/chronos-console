// PURPOSE: 4/5: Observability pack — OTel-style spans for scan→shadow→live→payout + Prometheus /metrics endpoint.
// 4/5: Observability pack — OTel-style spans for scan→shadow→live→payout + Prometheus /metrics endpoint.
// No external deps, strict, redacts secrets. Use from engine or standalone.
import crypto from 'node:crypto';
import http from 'node:http';

const SECRET_PAT = /(0x[0-9a-fA-F]{64}|0x[0-9a-fA-F]{40}|sk-[A-Za-z0-9-_]{10,}|Bearer\s+\S+|api[_-]?key\s*[:=]\s*\S+)/gi;
export const redact = (s) => String(s ?? '').replace(SECRET_PAT, '[REDACTED]').slice(0, 2000);

export function newTrace() { return crypto.randomBytes(16).toString('hex'); }
export function span(name, parent = null) {
  const s = { trace_id: parent?.trace_id || newTrace(), span_id: crypto.randomBytes(8).toString('hex'), parent_id: parent?.span_id || null, name, t0: Date.now(), attrs: {} };
  return {
    state: s,
    set(k, v) { s.attrs[k] = typeof v === 'string' ? redact(v) : v; return this; },
    end(extra = {}) { s.dur_ms = Date.now() - s.t0; Object.assign(s.attrs, extra); return s; },
  };
}

// In-memory metrics (Prometheus text exposition)
const counters = new Map(); // name -> {help, labels: Map key->count}
const gauges = new Map();
const histograms = new Map(); // name -> {help, buckets, counts[], sum, n}
export function inc(name, help, labels = {}) {
  if (!counters.has(name)) counters.set(name, { help, m: new Map() });
  const c = counters.get(name); const k = JSON.stringify(labels);
  c.m.set(k, (c.m.get(k)||0)+1);
}
export function gaugeSet(name, help, value, labels = {}) {
  if (!gauges.has(name)) gauges.set(name, { help, m: new Map() });
  gauges.get(name).m.set(JSON.stringify(labels), value);
}
export function observe(name, help, value, buckets = [50,200,1000,5000]) {
  if (!histograms.has(name)) histograms.set(name, { help, buckets, counts: buckets.map(()=>0), sum: 0, n: 0 });
  const h = histograms.get(name);
  h.buckets.forEach((b,i)=>{ if (value <= b) h.counts[i]++; });
  h.sum += value; h.n++;
}
export function metricsText() {
  let out = '';
  for (const [n,{help,m}] of counters) { out += `# HELP ${n} ${help}\n# TYPE ${n} counter\n`; for (const [k,v] of m) out += `${n}${k==='{}'?'':`{labels=${k}}`} ${v}\n`; }
  for (const [n,{help,m}] of gauges) { out += `# HELP ${n} ${help}\n# TYPE ${n} gauge\n`; for (const [_k,v] of m) out += `${n} ${v}\n`; }
  for (const [n,h] of histograms) { out += `# HELP ${n} ${h.help}\n# TYPE ${n} histogram\n`; h.buckets.forEach((b,i)=>{ out += `${n}_bucket{le="${b}"} ${h.counts[i]}\n`; }); out += `${n}_sum ${h.sum}\n${n}_count ${h.n}\n`; }
  return out;
}
export function serveMetrics(port = 0) {
  const srv = http.createServer((req,res) => {
    if (req.url === '/metrics') { res.writeHead(200,{'content-type':'text/plain; version=0.0.4'}); res.end(metricsText()); }
    else if (req.url === '/healthz') { res.writeHead(200,{'content-type':'application/json'}); res.end(JSON.stringify({ok:true})); }
    else { res.writeHead(404); res.end('not found'); }
  });
  return new Promise((resolve)=>srv.listen(port,()=>resolve(srv)));
}
