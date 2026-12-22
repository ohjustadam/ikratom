#!/usr/bin/env node
/**
 * Build us-governments.json: every active US city, town and county with its
 * center point, for lib/hot-places.mjs ("which towns are next door?").
 * Source: Census TIGERweb (public domain, no key). Rerun every few years.
 *
 *   node scripts/lib/geo/build-governments.mjs
 *
 * Shape: { "WA": { "Everson": [48.92, -122.34], "Whatcom County": [48.84, -121.72] } }
 */
import { writeFileSync } from "node:fs";
import { STATE_BY_FIPS } from "../hot-places.mjs";

const BASE = "https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/";
const json = async (u) => (await fetch(u, { headers: { "User-Agent": "iKratom Civic Data (contact@ikratom.org)" }, signal: AbortSignal.timeout(60_000) })).json();
const page = async (service, layer, where, offset) => (await json(`${BASE}${service}/MapServer/${layer}/query?where=${encodeURIComponent(where)}&outFields=BASENAME,NAME,STATE,CENTLAT,CENTLON&returnGeometry=false&orderByFields=GEOID&resultOffset=${offset}&resultRecordCount=5000&f=json`)).features.map((f) => f.attributes);
const layerId = async (service, rx) => (await json(`${BASE}${service}/MapServer?f=json`)).layers.find((l) => rx.test(l.name)).id;

const PLACES = "Places_CouSub_ConCity_SubMCD";
const [incorporated, subdivisions, counties] = await Promise.all([layerId(PLACES, /Incorporated Places/i), layerId(PLACES, /County Subdivisions/i), layerId("State_County", /Counties/i)]);
const many = async (service, layer, where, pages) => (await Promise.all(Array.from({ length: pages }, (_, i) => page(service, layer, where, i * 5000)))).flat();
// Townships run local government in the Northeast; elsewhere they rarely write ordinances.
const [cities, towns, county] = await Promise.all([
  many(PLACES, incorporated, "FUNCSTAT='A'", 5),
  many(PLACES, subdivisions, "STATE IN ('09','23','25','33','34','36','42','44','50') AND FUNCSTAT='A'", 2),
  many("State_County", counties, "1=1", 1),
]);
const out = {};
let n = 0;
const add = (a, name) => {
  const st = STATE_BY_FIPS[a.STATE];
  if (!st) return;
  out[st] ??= {};
  if (!out[st][name]) { out[st][name] = [Number(Number(a.CENTLAT).toFixed(2)), Number(Number(a.CENTLON).toFixed(2))]; n++; }
};
cities.forEach((a) => add(a, a.BASENAME));
towns.forEach((a) => add(a, a.BASENAME));
county.forEach((a) => add(a, a.NAME));
writeFileSync(new URL("./us-governments.json", import.meta.url), `{\n${Object.keys(out).sort().map((s) => `${JSON.stringify(s)}:${JSON.stringify(Object.fromEntries(Object.entries(out[s]).sort(([a], [b]) => a.localeCompare(b))))}`).join(",\n")}\n}\n`);
console.log(`${n} governments in ${Object.keys(out).length} states`);
