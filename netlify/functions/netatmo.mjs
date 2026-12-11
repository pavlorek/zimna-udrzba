// /api/netatmo – priemer verejných staníc Netatmo v oblasti okolo areálu (polygón podľa Nora) + pevne zvolené stanice (teplota, vlhkosť, rosný bod, zrážky)
// Prihlasovacie údaje sú LEN v premenných prostredia Netlify (NETATMO_CLIENT_ID, NETATMO_CLIENT_SECRET,
// NETATMO_REFRESH_TOKEN). Netatmo pri obnove vydáva nový refresh token – ukladá sa do Netlify Blobs.
import { getStore } from '@netlify/blobs';

const STATIONS = ['70:ee:50:71:33:6c', '70:ee:50:19:3a:40', '70:ee:50:19:cd:e4', '70:ee:50:a5:99:e2'];  // vždy zahrnúť
const EXCLUDE = ['70:ee:50:19:d0:da', '70:ee:50:71:28:30'];  // Noro vyradil (Mojš pri nádrži, pri Kii – príliš ďaleko)
// oblasť vyznačená Norom na mape (Kia – Nededza – Gbeľany – R583 pri Varíne – Mojš – breh nádrže), [lon, lat]
const AREA = [[18.7979,49.2259],[18.8022,49.2264],[18.8066,49.2264],[18.811,49.2255],[18.8153,49.2238],[18.8197,49.223],[18.8254,49.2226],[18.8306,49.2247],[18.8342,49.2246],[18.8408,49.2228],[18.8473,49.2206],[18.852,49.2183],[18.8546,49.2152],[18.8566,49.2119],[18.8557,49.2081],[18.8542,49.2043],[18.851,49.2014],[18.8459,49.199],[18.8386,49.1971],[18.8313,49.1955],[18.8241,49.1946],[18.819,49.1943],[18.8132,49.1948],[18.8102,49.1959],[18.8081,49.1981],[18.8059,49.2005],[18.8022,49.2038],[18.7979,49.2066],[18.7921,49.2085],[18.7899,49.21],[18.7897,49.2128],[18.7921,49.2142],[18.7943,49.2149],[18.7957,49.2176],[18.7968,49.2214],[18.7974,49.2242]];
const inArea = (lo, la) => { let c = false; for (let i = 0, j = AREA.length - 1; i < AREA.length; j = i++) { const [xi, yi] = AREA[i], [xj, yj] = AREA[j]; if ((yi > la) !== (yj > la) && lo < (xj - xi) * (la - yi) / (yj - yi) + xi) c = !c; } return c; };
const km = (la, lo) => Math.hypot((la - LAT) * 111.2, (lo - LON) * 111.2 * Math.cos(LAT * Math.PI / 180));
const LAT = 49.2123, LON = 18.8343;
const BOX = { lat_ne: 49.32, lon_ne: 19.00, lat_sw: 49.10, lon_sw: 18.66 };
const json = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
const dew = (t, rh) => { if (t == null || !rh) return null; const a = 17.62, b = 243.12, g = Math.log(rh / 100) + a * t / (b + t); return b * g / (a - g); };

async function token(st) {
  const id = process.env.NETATMO_CLIENT_ID, sec = process.env.NETATMO_CLIENT_SECRET, envRt = process.env.NETATMO_REFRESH_TOKEN;
  if (!id || !sec || !envRt) return null;
  let t = (await st.get('tok', { type: 'json' })) || {};
  if (t.seed !== envRt) t = { seed: envRt, refresh: envRt };          // nový token zadaný v Netlify → začni od neho
  if (t.access && t.exp > Date.now() + 120e3) return t.access;
  const r = await fetch('https://api.netatmo.com/oauth2/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: t.refresh, client_id: id, client_secret: sec }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.access_token) throw new Error('Netatmo prihlásenie zlyhalo (' + (j.error || r.status) + ')');
  t = { seed: t.seed, refresh: j.refresh_token || t.refresh, access: j.access_token, exp: Date.now() + (j.expires_in || 10800) * 1000 };
  await st.setJSON('tok', t);
  return t.access;
}

export default async (req) => {
  const diag = req && new URL(req.url).searchParams.has('diag'), log = [];
  const st = getStore({ name: 'zu-netatmo', consistency: 'strong' });
  let c = null;
  try {
    c = await st.get('data', { type: 'json' });
    if (c && Date.now() - c.fetched < 5 * 60e3 && !diag) return json(c);
    // po chybe Netatmo nevolaj znova skôr ako o 3 min (šetrí limity, Netatmo sa medzitým zotaví)
    const e0 = await st.get('err', { type: 'json' }).catch(() => null);
    if (e0 && Date.now() - e0.at < 3 * 60e3 && !diag) throw new Error(e0.msg);
    const tok = await token(st);
    if (!tok) return json({ configured: false });
    // okno = obdĺžnik okolo vyznačenej oblasti; väčšie okno len ak chýba niektorá pevne zvolená stanica
    const locs = (await st.get('locs', { type: 'json' }).catch(() => null)) || [];
    const box = (la0, la1, lo0, lo1) => ({ lat_sw: +la0.toFixed(4), lat_ne: +la1.toFixed(4), lon_sw: +lo0.toFixed(4), lon_ne: +lo1.toFixed(4) });
    const aLo = AREA.map(p => p[0]), aLa = AREA.map(p => p[1]);
    const near = box(Math.min(...aLa) - .002, Math.max(...aLa) + .002, Math.min(...aLo) - .002, Math.max(...aLo) + .002);
    const far = locs.length ? box(Math.min(near.lat_sw, ...locs.map(l => l[1])) - .01, Math.max(near.lat_ne, ...locs.map(l => l[1])) + .01, Math.min(near.lon_sw, ...locs.map(l => l[0])) - .01, Math.max(near.lon_ne, ...locs.map(l => l[0])) + .01)
      : box(LAT - .12, LAT + .12, LON - .17, LON + .17);
    const t0 = Date.now(), body = new Map(); let lastErr = '';
    const keep = s => { const id = String(s._id).toLowerCase(), l = s.place && s.place.location; if (EXCLUDE.includes(id)) return false; return STATIONS.includes(id) || (l && inArea(l[0], l[1])); };
    // varianty dotazu: iný server (app.netatmo.net) a required_data – pri výpadku jednej cesty skús ďalšiu
    const tries = [];
    for (const b of [near, far]) for (const v of [['api.netatmo.com', {}], ['app.netatmo.net', {}], ['api.netatmo.com', { required_data: 'temperature' }]]) tries.push([v[0], { ...b, ...v[1] }, b === far]);
    let nearOk = false;
    for (const [host, b, isFar] of tries) {
      if (Date.now() - t0 > 8000) break;    // Netlify funkcia má limit 10 s
      if (!isFar && nearOk) continue;
      if (isFar && nearOk && STATIONS.every(id => body.has(id))) break;
      try {
        const r = await fetch(`https://${host}/api/getpublicdata?` + new URLSearchParams({ ...b, filter: 'false' }), { headers: { authorization: 'Bearer ' + tok }, signal: AbortSignal.timeout(2500) });
        const j = await r.json().catch(() => ({}));
        log.push({ host, w: +(b.lon_ne - b.lon_sw).toFixed(2), rd: b.required_data || '', st: r.status, n: (j.body || []).length, err: j.error && j.error.message });
        if (!r.ok) { lastErr = 'Netatmo ' + (j.error && j.error.message || r.status); continue; }
        for (const s of j.body || []) if (keep(s)) body.set(String(s._id).toLowerCase(), s);
        if (!isFar) nearOk = true; else break;
      } catch (e) { lastErr = 'Netatmo ' + (e.name === 'TimeoutError' ? 'neodpovedá' : e.message); log.push({ host, err: lastErr }); }
    }
    if (!body.size && diag) return json({ diag: log });
    if (!body.size) { const msg = lastErr || 'Netatmo: stanice sa nenašli'; await st.setJSON('err', { at: Date.now(), msg }).catch(() => {}); throw new Error(msg); }
    const nl = [...body.values()].filter(s => STATIONS.includes(String(s._id).toLowerCase())).map(s => s.place && s.place.location).filter(Boolean);
    if (nl.length) await st.setJSON('locs', nl).catch(() => {});
    const j = { body: [...body.values()] };
    const now = Date.now() / 1000, list = [];
    for (const s of j.body || []) {
      const l = s.place && s.place.location;
      const o = { id: s._id, alt: s.place && s.place.altitude, km: l ? Math.round(km(l[1], l[0]) * 10) / 10 : null, lat: l ? l[1] : null, lon: l ? l[0] : null, pin: STATIONS.includes(String(s._id).toLowerCase()), t: null, rh: null, ts: null, p: null, rain1h: null, rain24h: null, wind: null, gust: null };
      for (const m of Object.values(s.measures || {})) {
        if (m.type && m.res) { const ti = m.type.indexOf('temperature'), hi = m.type.indexOf('humidity'), pi = m.type.indexOf('pressure');
          for (const [ts, v] of Object.entries(m.res)) { if (ti >= 0 && v[ti] != null) { o.t = v[ti]; o.ts = +ts; } if (hi >= 0 && v[hi] != null) o.rh = v[hi]; if (pi >= 0 && v[pi] != null) o.p = v[pi]; } }
        if (m.rain_60min != null) { o.rain1h = m.rain_60min; o.rain24h = m.rain_24h; }
        if (m.wind_strength != null) { o.wind = m.wind_strength; o.gust = m.gust_strength ?? null; }
      }
      o.age = o.ts ? Math.round((now - o.ts) / 60) : null;
      list.push(o);
    }
    list.sort((a, b) => (a.km ?? 99) - (b.km ?? 99));
    // filtre: staré dáta (> 60 min), nezmyselné hodnoty, odľahlá stanica (> 2 °C od mediánu, napr. na slnku)
    let ok = list.filter(o => o.t != null && o.age != null && o.age <= 60 && o.t > -40 && o.t < 45);
    if (ok.length >= 3) { const med = ok.map(o => o.t).sort((a, b) => a - b)[Math.floor(ok.length / 2)]; ok = ok.filter(o => Math.abs(o.t - med) <= 2); }
    for (const o of list) o.used = ok.includes(o);
    const avg = a => a.length ? Math.round(a.reduce((x, y) => x + y, 0) / a.length * 10) / 10 : null;
    const t = avg(ok.map(o => o.t)), rhs = ok.filter(o => o.rh != null).map(o => o.rh), rh = rhs.length ? Math.round(avg(rhs)) : null;
    const rain = list.filter(o => o.rain1h != null && (o.age == null || o.age <= 60) && o.rain1h >= 0 && o.rain1h < 80);
    const pick = f => avg(ok.length ? ok.filter(o => o[f] != null).map(o => o[f]) : []);
    const out = { configured: true, fetched: Date.now(), n: ok.length, t, rh, td: t != null && rh ? Math.round(dew(t, rh) * 10) / 10 : null,
      rain1h: rain.length ? avg(rain.map(o => o.rain1h)) : null, rain24h: rain.length ? avg(rain.filter(o => o.rain24h != null).map(o => o.rain24h)) : null, nRain: rain.length,
      p: pick('p'), wind: avg(list.filter(o => o.wind != null).map(o => o.wind)), gust: avg(list.filter(o => o.gust != null).map(o => o.gust)), stations: list, found: list.length };
    if (diag) out.diag = log;
    await st.setJSON('data', out);
    return json(out);
  } catch (e) {
    // pri chybe (napr. dočasný výpadok Netatmo) vráť posledné platné údaje, ak nie sú staršie ako 60 min
    if (c && c.n && Date.now() - c.fetched < 90 * 60e3) return json({ ...c, stale: true, error2: String(e.message || e) });
    return json({ configured: true, error: String(e.message || e) }, 200);
  }
};

export const config = { path: '/api/netatmo' };
