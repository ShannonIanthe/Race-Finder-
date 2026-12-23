/**
 * Reads a race's own page and pulls out the lines that mention a price or availability.
 *
 * Every organiser lays out prices differently, so there is no parser per site. Code finds the
 * relevant lines, and Claude reads them. Only pages in our race list are ever opened, and only
 * when the site's robots.txt allows it.
 */
import * as cheerio from "cheerio";

const AGENT = "race-finder-mcp";
const TIMEOUT_MS = 10_000;
const MAX_BYTES = 3_000_000;
const MAX_LINES = 25;
const CACHE_MS = 15 * 60_000;

export type LiveResult = { ok: true; url: string; checked_at: string; lines: string[] } | { ok: false; url: string; reason: string };

const cache = new Map<string, { at: number; result: LiveResult }>();

async function get(url: string): Promise<{ status: number; body: string; url: string }> {
  const res = await fetch(url, { headers: { "user-agent": `${AGENT}/1.0`, "accept-language": "es,en;q=0.8" }, signal: AbortSignal.timeout(TIMEOUT_MS) });
  const chunks: Uint8Array[] = [];
  let size = 0;
  if (res.body) {
    for await (const chunk of res.body) {
      size += chunk.length;
      if (size > MAX_BYTES) break;
      chunks.push(chunk);
    }
  }
  const charset = /charset=["']?([\w-]+)/i.exec(res.headers.get("content-type") ?? "")?.[1] ?? "utf-8";
  let decoder: TextDecoder;
  try {
    decoder = new TextDecoder(charset);
  } catch {
    decoder = new TextDecoder();
  }
  return { status: res.status, body: decoder.decode(Buffer.concat(chunks)), url: res.url };
}

/** The robots.txt rules that matter here: our own group if there is one, else `*`. The longest match wins. */
export function robotsAllows(robots: string, pathname: string): boolean {
  const groups: { agents: string[]; rules: { allow: boolean; path: string }[] }[] = [];
  let inAgents = false;
  for (const raw of robots.split(/\r?\n/)) {
    const m = /^\s*([\w-]+)\s*:\s*(.*?)\s*$/.exec(raw.replace(/#.*/, ""));
    if (!m) continue;
    const key = m[1].toLowerCase();
    if (key === "user-agent") {
      if (!inAgents) groups.push({ agents: [], rules: [] });
      groups.at(-1)!.agents.push(m[2].toLowerCase());
      inAgents = true;
    } else if (key === "allow" || key === "disallow") {
      inAgents = false;
      if (m[2]) groups.at(-1)?.rules.push({ allow: key === "allow", path: m[2] });
    }
  }
  const mine = groups.filter((g) => g.agents.includes(AGENT));
  const rules = (mine.length ? mine : groups.filter((g) => g.agents.includes("*"))).flatMap((g) => g.rules);
  const hits = (rule: string) => {
    const end = rule.endsWith("$");
    const pattern = (end ? rule.slice(0, -1) : rule).split("*").map((s) => s.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*");
    return new RegExp(`^${pattern}${end ? "$" : ""}`).test(pathname);
  };
  const best = rules.filter((r) => hits(r.path)).sort((a, b) => b.path.length - a.path.length || Number(b.allow) - Number(a.allow))[0];
  return best?.allow ?? true;
}

async function checkRobots(url: string): Promise<string | null> {
  const u = new URL(url);
  const robots = await get(`${u.origin}/robots.txt`);
  if (robots.status >= 500) return "The site's robots.txt couldn't be read, so the page was not opened.";
  if (robots.status < 400 && !robotsAllows(robots.body, u.pathname + u.search)) return "The site asks automated tools not to read this page, so it was not opened.";
  return null;
}

const INTERESTING = /(\d\s*(€|euros?\b|eur\b)|€\s*\d|agotad|esgotad|sold out|lista de espera|inscripci[oó]n(es)? (abierta|cerrada)|inscripcions (obertes|tancades))/i;

/** Lines about prices, each with the line before and after it, because tiers often put the date on its own line. */
export function priceLines(html: string): string[] {
  const $ = cheerio.load(html);
  $("script, style, noscript, svg, template, iframe").remove();
  $("br").replaceWith("\n");
  $("p, div, li, tr, h1, h2, h3, h4, h5, h6, section, article, dt, dd, option, button").each((_, el) => {
    $(el).append("\n");
  });
  $("td, th").each((_, el) => {
    $(el).append(" ");
  });
  const lines = $("body").text().split("\n").map((l) => l.replace(/\s+/g, " ").trim()).filter(Boolean);
  const keep = new Set<number>();
  lines.forEach((l, i) => {
    if (INTERESTING.test(l)) for (const j of [i - 1, i, i + 1]) if (j >= 0 && j < lines.length) keep.add(j);
  });
  const picked = [...keep].sort((a, b) => a - b).map((i) => lines[i].slice(0, 240));
  return [...new Set(picked)].slice(0, MAX_LINES);
}

export async function readLive(url: string): Promise<LiveResult> {
  const hit = cache.get(url);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.result;
  let result: LiveResult;
  try {
    const refused = await checkRobots(url);
    if (refused) {
      result = { ok: false, url, reason: refused };
    } else {
      const page = await get(url);
      if (page.status >= 400) {
        result = { ok: false, url, reason: `The site answered with error ${page.status}.` };
      } else {
        const lines = priceLines(page.body);
        result = lines.length
          ? { ok: true, url: page.url, checked_at: new Date().toISOString(), lines }
          : { ok: false, url, reason: "The page opened, but it shows no prices in its text. They may be in an image or load later." };
      }
    }
  } catch (e) {
    const timedOut = e instanceof Error && e.name === "TimeoutError";
    return { ok: false, url, reason: timedOut ? "The site took too long to answer." : "The site couldn't be reached." };
  }
  cache.set(url, { at: Date.now(), result });
  return result;
}
