// Talks to the real server over stdio, the way Claude Desktop does.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtempSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { RACES, priceNow, getRace } from "../dist/races.js";
import { priceLines, readLive, robotsAllows } from "../dist/live.js";
import { madridToUtc } from "../dist/calendar.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const out = mkdtempSync(path.join(os.tmpdir(), "race-finder-"));

async function withServer(today, run) {
  const client = new Client({ name: "e2e", version: "1.0.0" });
  await client.connect(
    new StdioClientTransport({ command: process.execPath, args: [path.join(root, "dist", "server.js")], env: { ...process.env, RACE_FINDER_TODAY: today, RACE_FINDER_OUT: out }, stderr: "ignore" }),
  );
  const call = async (name, args = {}) => {
    const r = await client.callTool({ name, arguments: args });
    const text = r.content[0].text;
    return { error: !!r.isError, text, json: r.isError ? null : JSON.parse(text) };
  };
  try {
    await run(call, client);
  } finally {
    await client.close();
  }
}

test("the race list is well formed", () => {
  assert.equal(new Set(RACES.map((r) => r.id)).size, RACES.length, "ids are unique");
  for (const r of RACES) {
    assert.match(r.date, /^2027-\d\d-\d\d$/, r.id);
    assert.ok([0, 6].includes(new Date(r.date).getUTCDay()), `${r.id} is on a weekend`);
    for (const u of [r.url, r.price_url]) assert.equal(new URL(u).protocol, "https:");
    assert.equal(r.pricing === "none", r.tiers.length === 0, r.id);
    r.tiers.forEach((t, i) => {
      if (i) assert.ok(t.price > r.tiers[i - 1].price, `${r.id}: prices go up`);
      if (t.until) assert.ok(t.until <= r.date, `${r.id}: deadline is before the race`);
      if (i && t.until) assert.ok(t.until > r.tiers[i - 1].until, `${r.id}: deadlines are in order`);
    });
  }
});

test("the demo prompt: by the sea, in spring, under 40 euros", () =>
  withServer("2026-12-23", async (call, client) => {
    assert.deepEqual((await client.listTools()).tools.map((t) => t.name).sort(), ["add_to_calendar", "get_race_price", "search_races"]);
    const r = (await call("search_races", { from: "2027-03-01", to: "2027-05-31", by_the_sea: true, max_price: 40 })).json;
    assert.deepEqual(r.matches.map((m) => m.id), ["donostia-media", "chiclana"]);
    assert.deepEqual([r.matches[1].price, r.matches[1].last_day_at_this_price, r.matches[1].then], ["€22", "2026-12-31", "€24"]);
    const unclear = r.price_unclear.map((m) => m.id);
    assert.ok(unclear.includes("magaluf") && unclear.includes("vig-bay"), "unsure prices are kept apart, not dropped");
    assert.ok(!unclear.includes("malaga"), "45 euros is over budget");
    assert.ok(!JSON.stringify(r).includes("formentera"), "lottery-only races are hidden");
  }));

test("prices move with the date", () => {
  const chiclana = getRace("chiclana");
  assert.equal(priceNow(chiclana, "2026-12-31").now, 22, "the last day still counts");
  assert.equal(priceNow(chiclana, "2027-01-01").now, 24);
  assert.equal(priceNow(chiclana, "2027-03-02").last_day_at_this_price, null, "no rise after the last tier");
  assert.equal(priceNow(getRace("sitges"), "2027-01-07").now, null, "closed");
  assert.deepEqual(priceNow(getRace("palma"), "2026-12-23").range, [55, 85]);
});

test("filters: place without accents, sold out, past races, bad input", () =>
  withServer("2027-03-01", async (call) => {
    assert.deepEqual((await call("search_races", { place: "malaga", to: "2027-06-01" })).json.matches.map((m) => m.id), ["malaga"]);
    assert.ok(!(await call("search_races")).text.includes('"cambrils"'), "past races are hidden");
    assert.match((await call("search_races", { place: "Atlantis" })).json.hint, /Nothing fits/);
    assert.match((await call("search_races", { from: "2027-05-01", to: "2027-04-01" })).text, /Swap/);
    assert.ok((await call("search_races", { from: "2027-02-30" })).error);
    assert.match((await call("get_race_price", { race_id: "nope", live: false })).text, /search_races first/);
    assert.match((await call("add_to_calendar", { race_ids: ["../evil"], open: false })).text, /No race with the id/);
  }));

test("saved price details", () =>
  withServer("2026-12-23", async (call) => {
    const p = (await call("get_race_price", { race_id: "madrid-medio", live: false })).json;
    assert.deepEqual([p.price_today, p.last_day_at_this_price, p.next_price], ["€80", "2027-02-15", 95]);
    assert.equal(p.live_page, undefined);
  }));

test("calendar file", () =>
  withServer("2026-12-23", async (call) => {
    const r = (await call("add_to_calendar", { race_ids: ["chiclana", "donostia-media", "chiclana"], open: false })).json;
    assert.equal(r.events.length, 5, "2 races, 2 price rises, 1 closing date, and no duplicates");
    const ics = readFileSync(r.file, "utf8");
    assert.equal(ics.replaceAll("\r\n", "").includes("\n"), false, "CRLF everywhere");
    assert.ok(ics.split("\r\n").every((l) => Buffer.byteLength(l) <= 75), "lines are folded");
    const flat = ics.replaceAll("\r\n ", "");
    assert.match(flat, /DTSTART:20270411T070000Z/, "9:00 in Spain is 7:00 UTC in April");
    assert.match(flat, /DTSTART;VALUE=DATE:20270404\r\nDTEND;VALUE=DATE:20270405/, "no start time means all day");
    assert.match(flat, /SUMMARY:Last day at €22: Media Maratón Ciudad de Chiclana/);
    assert.equal(flat.match(/BEGIN:VEVENT/g).length, flat.match(/END:VEVENT/g).length);
  }));

test("Spanish clock changes", () => {
  assert.equal(madridToUtc("2027-01-24", "10:30").toISOString(), "2027-01-24T09:30:00.000Z");
  assert.equal(madridToUtc("2027-10-16", "19:00").toISOString(), "2027-10-16T17:00:00.000Z");
});

test("robots.txt rules", () => {
  assert.ok(robotsAllows("", "/x"));
  assert.ok(!robotsAllows("User-agent: *\nDisallow: /", "/x"));
  assert.ok(robotsAllows("User-agent: *\nDisallow: /wp-admin/\nAllow: /", "/precios/"));
  assert.ok(robotsAllows("User-agent: GPTBot\nDisallow: /", "/x"), "rules for another bot don't apply");
  assert.ok(!robotsAllows("User-agent: GPTBot\nUser-agent: *\nDisallow: /*.pdf$", "/a/b.pdf"));
  assert.ok(robotsAllows("User-agent: *\nDisallow:", "/x"));
});

test("live page: finds price lines, respects robots.txt, survives errors", async () => {
  const web = createServer((req, res) => {
    if (req.url === "/robots.txt") return res.end("User-agent: *\nDisallow: /private");
    if (req.url === "/precios") return res.setHeader("content-type", "text/html; charset=utf-8").end("<body><script>var p='99 €'</script><h2>Tarifas</h2><table><tr><td>Hasta 31/12</td><td>22 €</td></tr></table><p>Desde enero<br>24 euros</p><p>Aparcamiento</p><p>Contacto</p></body>");
    if (req.url === "/empty") return res.end("<body><div id=app></div></body>");
    res.statusCode = 404;
    res.end();
  });
  await new Promise((r) => web.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${web.address().port}`;
  try {
    const good = await readLive(`${base}/precios`);
    assert.ok(good.ok);
    assert.deepEqual(good.lines, ["Tarifas", "Hasta 31/12 22 €", "Desde enero", "24 euros", "Aparcamiento"]);
    assert.match((await readLive(`${base}/private`)).reason, /asks automated tools not to/);
    assert.match((await readLive(`${base}/empty`)).reason, /no prices/);
    assert.match((await readLive(`${base}/gone`)).reason, /404/);
  } finally {
    web.close();
  }
  assert.match((await readLive("http://127.0.0.1:1/")).reason, /couldn't be reached/);
  assert.deepEqual(priceLines("<p>Hola</p>"), []);
});
