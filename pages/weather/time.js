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

// Hour only, for chart axes where the minutes are always :00. de-DE appends
// " Uhr" to an hour-only format, so the digits are taken out of it.
export function formatHour(date, timezone) {
  const text = date.toLocaleTimeString('de-DE', {
    timeZone: timezone,
    hour: '2-digit',
    hour12: false,
  });
  return text.replace(/\D/g, '').padStart(2, '0').slice(-2);
}
