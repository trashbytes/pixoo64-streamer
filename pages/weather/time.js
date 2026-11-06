// The one time formatter for the weather page's render strings. The container
// usually runs UTC, so the zone always comes from the page settings and never
// from the process.

export function formatTime(date, timezone) {
  return date.toLocaleTimeString('de-DE', {
    timeZone: timezone,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}
