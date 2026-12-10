// /api/metar – aktuálne pozorovanie počasia z letiska Žilina (LZZI, ~8 km od areálu):
// oblačnosť, hmla, dážď, sneh. Slúži na animované pozadie (aby sedelo so skutočnosťou).
const json = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { 'content-type': 'application/json', 'cache-control': 'public, max-age=300' } });
const ID = 'LZZI';

async function awc() {
  const r = await fetch(`https://aviationweather.gov/api/data/metar?ids=${ID}&format=json&hours=3`, { headers: { 'user-agent': 'zimna-udrzba/1.0' } });
  if (!r.ok) throw new Error('AWC ' + r.status);
  const a = await r.json(); if (!Array.isArray(a) || !a.length) throw new Error('AWC prázdne');
  a.sort((x, y) => (y.obsTime || 0) - (x.obsTime || 0));
  return { raw: a[0].rawOb, time: (a[0].obsTime || 0) * 1000 };
}
async function noaa() {
  const r = await fetch(`https://tgftp.nws.noaa.gov/data/observations/metar/stations/${ID}.TXT`);
  if (!r.ok) throw new Error('NOAA ' + r.status);
  const [d, raw] = (await r.text()).trim().split('\n');
  return { raw: (raw || '').trim(), time: Date.parse(d.trim().replace(/\//g, '-').replace(' ', 'T') + ':00Z') };
}

export default async () => {
  for (const f of [awc, noaa]) {
    try { const m = await f(); if (m.raw) return json({ ok: true, id: ID, ...m }); } catch (e) { }
  }
  return json({ ok: false });
};

export const config = { path: '/api/metar' };
