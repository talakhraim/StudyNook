/*
A start time for a one-hour test session that none of the given students is busy at.

A student can't hold two bookings whose sessions overlap (409 TIME_CONFLICT).
The scripts book the same seeded students on every run, so a random time can
land on a session one of them already holds. This returns the first whole hour,
at least `daysAhead` days from now, that overlaps none of their confirmed bookings.
*/

const hourMs = 3600 * 1000;

export async function freeStart(api, studentTokens, daysAhead = 30) {
  const busy = [];
  for (const token of studentTokens) {
    const response = await fetch(`${api}/me/bookings`, { headers: { authorization: `Bearer ${token}` } });
    if (response.status !== 200) {
      throw new Error(`GET /me/bookings answered ${response.status}.`);
    }
    for (const booking of (await response.json()).items) {
      if (booking.status === "CONFIRMED") {
        busy.push({ startsAt: Date.parse(booking.session.startsAt), endsAt: Date.parse(booking.session.endsAt) });
      }
    }
  }
  let start = nextWholeHour(Date.now() + daysAhead * 24 * hourMs);
  // Move past each booking the hour would overlap, until none does. `start` only moves later.
  for (;;) {
    const clash = busy.find((held) => held.startsAt < start + hourMs && held.endsAt > start);
    if (!clash) {
      return new Date(start);
    }
    start = nextWholeHour(clash.endsAt);
  }
}

// The first whole hour at or after `time`.
function nextWholeHour(time) {
  return Math.ceil(time / hourMs) * hourMs;
}
