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
