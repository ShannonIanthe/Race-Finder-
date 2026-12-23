/** The saved race list, and everything that depends on today's date (current price, next price rise). */
import { readFileSync } from "node:fs";

export interface Tier {
  price: number;
  /** Last day this price applies (YYYY-MM-DD), or null when the organiser gives no date. */
  until: string | null;
  label?: string;
  /** Set when the organiser marks this quota tier as the one on sale. */
  current?: boolean;
}

export interface Race {
  id: string;
  name: string;
  city: string;
  province: string;
  region: string;
  date: string;
  /** organiser = read on the organiser's own page. press / unconfirmed = see notes. */
  date_status: "organiser" | "press" | "unconfirmed";
  start_time: string | null;
  /** route = the organiser describes a seaside route. town = seaside town, route not checked. */
  sea: "route" | "town" | "no";
  /** null when the organiser doesn't say. */
  terrain: "flat" | "hilly" | null;
  url: string;
  price_url: string;
  status: "open" | "not_open" | "sold_out" | "lottery" | "unknown";
  /** date = rises on a date. quota = rises as bibs sell. date_or_quota = whichever comes first. */
  pricing: "date" | "quota" | "date_or_quota" | "fixed" | "from" | "unlabelled" | "none";
  tiers: Tier[];
  registration_closes: string | null;
  notes: string[];
}

const file = JSON.parse(readFileSync(new URL("../data/races-2027.json", import.meta.url), "utf8")) as { checked_on: string; races: Race[] };
export const CHECKED_ON = file.checked_on;
export const RACES = file.races;

/** Today in Spain, because that is where the deadlines are. RACE_FINDER_TODAY pins it for tests. */
export function today(): string {
  return process.env.RACE_FINDER_TODAY ?? new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Madrid" }).format(new Date());
}

export function getRace(id: string): Race {
  const race = RACES.find((r) => r.id === id.trim().toLowerCase());
  if (!race) throw new Error(`No race with the id "${id}". Call search_races first and use an id from its results.`);
  return race;
}

export interface PriceNow {
  /** The price today in euros, or null when it can't be worked out. */
  now: number | null;
  /** Lowest and highest published price, when only the range is known. */
  range: [number, number] | null;
  last_day_at_this_price: string | null;
  next_price: number | null;
  explanation: string;
}

export function priceNow(race: Race, on = today()): PriceNow {
  const none = { now: null, range: null, last_day_at_this_price: null, next_price: null };
  const { tiers, pricing } = race;
  if (race.registration_closes && race.registration_closes < on) return { ...none, explanation: "Registration has closed." };
  if (!tiers.length) return { ...none, explanation: "No 2027 price found on the organiser's page." };

  if (pricing === "date" || pricing === "date_or_quota") {
    const i = tiers.findIndex((t) => t.until === null || t.until >= on);
    if (i < 0) return { ...none, explanation: "The last published price has expired." };
    const next = tiers[i + 1]?.price ?? null;
    return {
      now: tiers[i].price,
      range: null,
      // On the last tier the date is when registration ends, not when the price rises.
      last_day_at_this_price: next === null ? null : tiers[i].until,
      next_price: next,
      explanation: pricing === "date" ? "The price goes up on fixed dates." : "The price goes up on a date or when enough bibs sell, whichever is first, so it may already be higher.",
    };
  }
  const current = tiers.find((t) => t.current);
  if (current) return { ...none, now: current.price, explanation: `The tier on sale on ${CHECKED_ON}. ${current.label ?? ""}`.trim() };
  if (pricing === "fixed") return { ...none, now: tiers[0].price, explanation: "One published price." };
  if (pricing === "from") return { ...none, range: [tiers[0].price, Infinity], explanation: "Starting price only. Today's price may be higher." };
  const prices = tiers.map((t) => t.price);
  return {
    ...none,
    range: [Math.min(...prices), Math.max(...prices)],
    explanation: pricing === "quota" ? "The price goes up as bibs sell. The organiser doesn't say which tier is on sale." : "The organiser lists these prices without saying when each applies.",
  };
}

const euro = (n: number) => `€${Number.isInteger(n) ? n : n.toFixed(2)}`;

export function priceLabel(p: PriceNow): string {
  if (p.now !== null) return euro(p.now);
  if (p.range) return p.range[1] === Infinity ? `from ${euro(p.range[0])}` : `${euro(p.range[0])} to ${euro(p.range[1])}`;
  return "unknown";
}

export interface Filters {
  from?: string;
  to?: string;
  place?: string;
  max_price?: number;
  by_the_sea?: boolean;
  flat?: boolean;
  include_unavailable?: boolean;
}

const plain = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** `matches` surely fit the budget. `price_unclear` fit everything else, but the price isn't certain. */
export function search(f: Filters, on = today()) {
  const from = f.from && f.from > on ? f.from : on;
  const matches: Race[] = [];
  const price_unclear: Race[] = [];
  for (const r of RACES) {
    if (r.date < from || (f.to && r.date > f.to)) continue;
    if (f.place && !plain(`${r.name} ${r.city} ${r.province} ${r.region}`).includes(plain(f.place.trim()))) continue;
    if (f.by_the_sea && r.sea === "no") continue;
    if (f.flat && r.terrain !== "flat") continue;
    const closed = r.registration_closes !== null && r.registration_closes < on;
    if (!f.include_unavailable && (closed || r.status === "sold_out" || r.status === "lottery")) continue;
    if (f.max_price === undefined) {
      matches.push(r);
      continue;
    }
    const p = priceNow(r, on);
    if (p.now !== null) {
      if (p.now <= f.max_price) matches.push(r);
    } else if (!p.range || p.range[0] <= f.max_price) {
      (p.range && p.range[1] <= f.max_price ? matches : price_unclear).push(r);
    }
  }
  return { matches, price_unclear };
}
