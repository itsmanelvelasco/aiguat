// Run: node --test tests/local.test.mjs
// Loads local.js with a made-up area and a minimal stand-in for the page and the map.
import test from 'node:test';
import assert from 'node:assert/strict';

const els = {};
const el = () => ({ innerHTML: '', textContent: '', value: '', dataset: {}, classList: { toggle() {} }, scrollIntoView() {} });
const tabs = ['ca', 'es', 'en'].map((l) => {
  const b = { dataset: { l }, on: l === 'ca' };
  b.classList = { toggle: (_, v) => { b.on = v; } };
  return b;
});
globalThis.document = {
  createElement: el,
  getElementById: (id) => (els[id] ??= el()),
  querySelectorAll: (q) => (q === '#langTabs button' ? tabs : []),
  querySelector: (q) => (q === '#langTabs button.on' ? tabs.find((b) => b.on) : null),
};
globalThis.fetch = () => new Promise(() => {}); // no network
const point = { lon: 0.72, lat: 40.72 };
let found = { ...point, name: 'Carrer Major 1, Deltebre' };
const map = new Proxy({}, { get: () => () => map });
globalThis.maplibregl = { Marker: class { setLngLat() { return this; } addTo() { return this; } remove() {} } };

const { initLocal, showAddress, draft } = await import('../local.js');
const area = (lon, lat, z = 13, NT = 4) => {
  const n = 2 ** z, r = (lat * Math.PI) / 180, W = NT * 256;
  const x0 = Math.round(((lon + 180) / 360) * n - NT / 2);
  const y0 = Math.round(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n - NT / 2);
  return { z, x0, y0, W, H: W, sea: new Uint8Array(W * W) };
};
const st = { stage: 2, surge: 0 };
const flood = (a, d) => { st.area = a; st.depth = new Float32Array(a.W * a.H).fill(d); };
flood(area(point.lon, point.lat), 2);
initLocal(map, st, { runArea: async () => {} });
const tab = (l) => tabs.find((b) => b.dataset.l === l).onclick();

// Put the address in the page the way a person does: type it and press Check.
globalThis.fetch = async () => ({ json: async () => ({ features: [{ geometry: { coordinates: [found.lon, found.lat] }, properties: { etiqueta: found.name } }] }) });
els.addr.value = found.name;
await els.addrGo.onclick();
const card = () => { showAddress(); return els.addrRes.innerHTML; };

const UNKNOWN = { ca: /risc en aquest punt no es coneix/, es: /no se conoce el riesgo/, en: /risk at this point is not known/ };
const assertUnknown = () => {
  const seen = new Set();
  for (const l of ['ca', 'es', 'en']) {
    tab(l); // the tab itself must refresh the card
    const h = els.addrRes.innerHTML;
    assert.match(h, UNKNOWN[l]);
    assert.doesNotMatch(h, /NO RISK|SENSE RISC|SIN RIESGO|\d m<|<button/);
    seen.add(h);
  }
  assert.equal(seen.size, 3);
};

test('an address inside the area keeps its level and its button', () => {
  flood(area(point.lon, point.lat), 2);
  assert.match(card(), /RED/); assert.match(card(), /2\.00 m/); assert.match(card(), /draftAddr/);
  flood(area(point.lon, point.lat), 0);
  assert.match(card(), /NO RISK/); assert.match(card(), /0\.00 m/);
});

test('an address outside the analysed area is never "no risk"', () => {
  flood(area(2.82, 41.98), 2); // Girona
  card(); assertUnknown();
});

test('an address on a cell the model reads as sea is never "no risk"', () => {
  const a = area(point.lon, point.lat); a.sea.fill(1); flood(a, 0);
  card(); assertUnknown();
});

const texts = (d, l) => {
  tab(l); draft(d);
  const h = els.draftBox.innerHTML, sms = h.match(/SMS \((\d+)\/160\): (.*?)<\/div>/);
  return { n: +sms[1], sms: sms[2], push: h.match(/Push: (.*?)<\/div>/)[1] };
};

test('SMS and push follow the chosen language', () => {
  const d = { target: 'Carrer Major', level: 3, depth: 2, scope: 'street' };
  const word = { ca: 'VERMELL', es: 'ROJO', en: 'RED' };
  const all = ['ca', 'es', 'en'].map((l) => {
    const t = texts(d, l);
    assert.match(t.sms, new RegExp(`\\[${word[l]}\\]`)); assert.match(t.push, new RegExp(word[l]));
    return t;
  });
  assert.equal(new Set(all.map((t) => t.sms)).size, 3);
  assert.equal(new Set(all.map((t) => t.push)).size, 3);
});

test('every SMS fits in 160 characters and still ends with 112', () => {
  for (const l of ['ca', 'es', 'en']) for (const level of [0, 1, 2, 3]) {
    const t = texts({ target: 'x'.repeat(80), level, depth: 12.3, scope: 'street' }, l);
    assert.ok(t.n <= 160, `${l} ${level}: ${t.n}`);
    assert.match(t.sms, /\. 112$/, `${l} ${level}: ${t.sms}`);
  }
});
