/** First "Ticket URL: <url>" in an event description (the scraper/EventModal convention). */
export function extractTicketUrl(description: string | null | undefined): string | null {
  if (!description) return null;
  const m = description.match(/Ticket URL:\s*(https?:\/\/[^\s]+)/);
  return m ? m[1] : null;
}

const PLATFORMS: [RegExp, string][] = [
  [/cityline/i, "Cityline"],
  [/urbtix/i, "URBTIX"],
  [/hkticketing/i, "HK Ticketing"],
  [/ticketmaster/i, "Ticketmaster"],
  [/ticketflap/i, "Ticketflap"],
  [/popticket/i, "POPTICKET"],
  [/timable/i, "Timable"],
  [/klook/i, "Klook"],
  [/kktix/i, "KKTIX"],
  [/tixcraft/i, "tixCraft"],
  [/eventbrite/i, "Eventbrite"],
  [/ticketek/i, "Ticketek"],
  [/ticketing\.mfc|mfc/i, "MFC"],
];

/** Ticketing platform named in the description or implied by the Ticket URL host; null when unknown. */
export function extractSalePlatform(description: string | null | undefined): string | null {
  if (!description) return null;
  const url = extractTicketUrl(description);
  let host = "";
  if (url) {
    try {
      host = new URL(url).hostname;
    } catch {
      host = "";
    }
  }
  for (const [re, name] of PLATFORMS) {
    if (re.test(host)) return name;
  }
  for (const [re, name] of PLATFORMS) {
    if (re.test(description)) return name;
  }
  return host ? host.replace(/^www\./, "") : null;
}
