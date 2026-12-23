/** Builds a standard .ics file, which Apple Calendar, Google Calendar and Outlook all open. */
import { priceNow, today, type Race } from "./races.js";

const compact = (iso: string) => iso.replaceAll("-", "");
const esc = (s: string) => s.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");

export function addDays(iso: string, n: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Spanish local time to UTC, so the event is right in any time zone. No race here is in the Canary Islands. */
export function madridToUtc(date: string, time: string): Date {
  const guess = new Date(`${date}T${time}:00Z`);
  const hour = Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Madrid", hour: "2-digit", hourCycle: "h23" }).format(guess));
  const offset = (hour - guess.getUTCHours() + 24) % 24;
  return new Date(guess.getTime() - offset * 3_600_000);
}

const stamp = (d: Date) => d.toISOString().replace(/[-:]|\.\d{3}/g, "");

/** Calendar lines may be 75 bytes at most. Longer ones continue on the next line after a space. */
function fold(line: string): string {
  const out: string[] = [];
  let cur = "";
  for (const ch of line) {
    if (Buffer.byteLength(cur + ch) > 74) {
      out.push(cur);
      cur = " ";
    }
    cur += ch;
  }
  return [...out, cur].join("\r\n");
}

export interface CalendarEvent {
  kind: "race" | "price_rise" | "registration_closes";
  date: string;
  title: string;
  description: string;
  race: Race;
}

export function eventsFor(race: Race, on = today()): CalendarEvent[] {
  const events: CalendarEvent[] = [
    {
      kind: "race",
      date: race.date,
      title: `${race.name} (half marathon)`,
      description: [race.date_status === "organiser" ? "" : "Check the date with the organiser before you book travel.", ...race.notes, race.url].filter(Boolean).join("\n"),
      race,
    },
  ];
  if (race.status === "sold_out" || race.status === "lottery") return events;
  const p = priceNow(race, on);
  if (p.now !== null && p.last_day_at_this_price && p.next_price !== null) {
    events.push({ kind: "price_rise", date: p.last_day_at_this_price, title: `Last day at €${p.now}: ${race.name}`, description: `Goes up to €${p.next_price} tomorrow.\n${p.explanation}\n${race.price_url}`, race });
  }
  if (race.registration_closes && race.registration_closes >= on) {
    events.push({ kind: "registration_closes", date: race.registration_closes, title: `Registration closes: ${race.name}`, description: `It can close earlier if it sells out.\n${race.price_url}`, race });
  }
  return events;
}

export function toIcs(events: CalendarEvent[], now = new Date()): string {
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//race-finder-mcp//EN", "CALSCALE:GREGORIAN", "METHOD:PUBLISH"];
  for (const e of events) {
    // A stable UID means opening a newer file updates the event instead of adding a second one.
    lines.push("BEGIN:VEVENT", `UID:${e.race.id}-${e.kind}-2027@race-finder-mcp`, `DTSTAMP:${stamp(now)}`);
    if (e.kind === "race" && e.race.start_time) {
      const start = madridToUtc(e.date, e.race.start_time);
      lines.push(`DTSTART:${stamp(start)}`, `DTEND:${stamp(new Date(start.getTime() + 3 * 3_600_000))}`);
    } else {
      lines.push(`DTSTART;VALUE=DATE:${compact(e.date)}`, `DTEND;VALUE=DATE:${compact(addDays(e.date, 1))}`);
    }
    lines.push(`SUMMARY:${esc(e.title)}`, `DESCRIPTION:${esc(e.description)}`, `URL:${e.kind === "race" ? e.race.url : e.race.price_url}`);
    if (e.kind === "race") lines.push(`LOCATION:${esc(`${e.race.city}, Spain`)}`);
    // Deadlines are all-day events, so 14 hours before midnight is 10:00 the day before.
    else lines.push("TRANSP:TRANSPARENT", "BEGIN:VALARM", "ACTION:DISPLAY", `DESCRIPTION:${esc(e.title)}`, "TRIGGER:-PT14H", "END:VALARM");
    lines.push("END:VEVENT");
  }
  lines.push("END:VCALENDAR");
  return lines.map(fold).join("\r\n") + "\r\n";
}
