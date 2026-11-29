/*
A start time for a test session that none of the given students is busy at.

A student can't hold two bookings whose sessions overlap (409 TIME_CONFLICT).
The scripts book the same seeded students on every run, so a random time can
land on a session one of them already holds. This returns the first whole hour,
at least `daysAhead` days from now, after every session these students hold.
*/

export async function freeStart(api, studentTokens, daysAhead = 30) {
  let earliest = Date.now() + daysAhead * 24 * 3600 * 1000;
  for (const token of studentTokens) {
    const response = await fetch(`${api}/me/bookings`, { headers: { authorization: `Bearer ${token}` } });
    if (response.status !== 200) {
      throw new Error(`GET /me/bookings answered ${response.status}.`);
    }
    for (const booking of (await response.json()).items) {
      if (booking.status === "CONFIRMED") {
        earliest = Math.max(earliest, Date.parse(booking.session.endsAt));
      }
    }
  }
  const start = new Date(earliest);
  start.setUTCHours(start.getUTCHours() + 1, 0, 0, 0);
  return start;
}
