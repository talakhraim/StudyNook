# AI collaboration log

Running log of notable interactions with our AI assistant (Claude). The final
report needs 3–5 representative examples; we pick the best ones from here.

Each entry records what we asked, what the AI produced, what we verified or
changed, and why. Prompts are paraphrased.

---

## 1. Replacing Mailpit with our own mock email service (Sept 2026, proposal stage)

**What we asked:** Review our revised proposal and fix whatever needed fixing.

**What the AI produced:** It flagged that our planned foreign service, Mailpit,
does not honour idempotency keys. So our claim that a retried email is "never
sent twice" could not actually be guaranteed with it.

**What we verified / changed:** We checked the handout, template and rubric
wording to confirm a mock provider we run separately is allowed. We decided to
build our own mock email service, Postbox, which honours an idempotency key on
every send.

**Why:** The spec requires the foreign call to be safe to retry. A provider
that can't recognise a repeated request makes that impossible to prove.

---

## 2. Idempotency key on `POST /sessions` (Oct 13, 2026, contract)

**What we asked:** Write the OpenAPI contract from our proposal's sketch.

**What the AI produced:** The contract, plus a flag that our proposal only put an
`Idempotency-Key` on booking. Creating a session is also a state change: a tutor
whose request times out and retries would publish the session twice.

**What we verified / changed:** We checked the spec (Section 2, "Idempotent,
evolvable operations": state-changing operations a client may safely retry must
use idempotency keys). We added a required `Idempotency-Key` to `POST /sessions`.

**Why:** It is required by the spec, and it reuses the mechanism we are building
for bookings anyway, so it costs almost nothing.

---

## 3. Two identical requests at the same moment (Oct 13, 2026, data model)

**Where it came from:** A peer reviewer of our proposal wrote that we should
explicitly test the simultaneous same-key idempotency edge case.

**What we asked:** Design the database tables for StudyNook.

**What the AI produced:** An explanation that a naive implementation ("check if
the key exists, then book, then save the key") has a race: two copies of one
request can both see "key not found" and both book. It proposed inserting the
key row inside the same transaction as the booking, so the primary key on
(`user_id`, `key`) makes the second request wait and then fail with a
duplicate, after which it replays the stored response.

**What we verified / changed:** Adopted, documented in `docs/data-model.md`.
**Still to verify:** a test that fires two requests with the same key at once
and asserts exactly one booking exists. We will not trust the reasoning until
that test passes.

**Why:** It moves the guarantee into the database instead of relying on timing.

---

## 4. The AI's wrong claim about locking on cancel (Oct 13, 2026, data model)

**What we asked:** Explain the full contract, then design the transactions.

**What the AI produced:** While explaining the contract, it claimed cancelling a
booking must lock the session row, or a cancel racing with a booking could
miscount seats. While writing out the transaction steps later, it worked through
the cases and corrected itself: cancelling only ever lowers the seat count, so a
concurrent booking either sees the seat as taken (and may say `SESSION_FULL` a
moment early) or sees it freed. Neither case can overbook.

**What we verified / changed:** Cancel now locks only the booking row itself,
which still makes two simultaneous cancels of the same booking harmless.

**Why:** Plausible-sounding concurrency advice was wrong. One less lock means
less waiting and less deadlock risk. This is exactly the kind of AI output the
course warns us to check rather than trust.

---

## 5. Reviewing the overnight code before building on it (Nov 12, 2026, milestone)

**What we asked:** Check the repository against the milestone issues before building
the booking.

**What the AI produced:** A status per issue, and three findings. The important one:
the server **crashed** when Postgres went down, because the routers started async
handlers with `void handler(...)`, so a rejected promise had nowhere to go. The
outline says the service must return a correct error and never crash. It also
flagged that unknown paths returned Express's HTML error page.

**What we verified / changed:** We reproduced the crash by stopping Postgres during a
request. The fix: handlers return their promise (Express 5 forwards rejections),
plus a final handler that logs the error and answers `500 INTERNAL_ERROR` without a
stack trace, and a JSON `404`. With Postgres stopped again, the server answered 500
and kept running.

The AI also claimed our data-model document and issue #4 disagreed on lock order.
When it went to update the document, it found the document already said "session
row, then student row", the same as the issue. The claim came from reading only
the heading line, not the sentence under it.

**Why:** The crash was invisible in normal use and would have been easy to miss
until the TA asked what happens when the database fails.

---

## 6. Proving the race script can actually fail (Nov 12, 2026, issue #4)

**What we asked:** Lock the session row, then the student row, and write the
30-request script from issue #4.

**What the AI produced:** `reserveSeat` (one transaction: lock session, lock student,
load bookings, `Session.book()`, insert) and `scripts/race.mjs`, which runs two
rounds of 30 simultaneous bookings on a fresh 8-seat session.

**What we verified:** With the locks: 8 confirmed and 22 `SESSION_FULL` in every round,
`seatsRemaining: 0`. Then, to check that the script is not passing by luck, we removed
the two `FOR UPDATE` calls from the built code and ran it again: **10 confirmed for 8
seats, `seatsRemaining: -2`**, and the script reported FAIL. With the locks restored
it passed again.

**Why:** A test that can never fail proves nothing. Seeing it fail without the lock
is what shows the lock is doing the work.

