/*
StudyNook test front end (issue #16). One page that calls the API like any other client.

  Student: list sessions, book a seat, see your bookings and cancel one.
  Tutor:   publish a session, see who booked it and how each email is doing.

The page only decides which buttons to show. Every rule (roles, ownership,
seats, overlaps) is checked by the API, and its answer is shown at the bottom.
It uses React.createElement (h) instead of JSX, so it runs without a build step.
*/

const { useState, useEffect } = React;
const h = React.createElement;

// --- Calling the API ---------------------------------------------------------

// Sends one request and keeps the parts the page shows: status, body, and headers.
async function callApi(token, method, path, body, idempotencyKey) {
  const headers = {};
  if (token) headers.authorization = `Bearer ${token}`;
  if (body !== undefined) headers["content-type"] = "application/json";
  if (idempotencyKey) headers["idempotency-key"] = idempotencyKey;
  const response = await fetch(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await response.text();
  let parsed = text;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    // Not JSON. Show the text as it came.
  }
  return {
    request: { method, path, body, idempotencyKey },
    status: response.status,
    body: parsed,
    requestId: response.headers.get("x-request-id"),
    replayed: response.headers.get("idempotency-replayed") === "true",
  };
}

// A random UUID for the Idempotency-Key header. crypto.randomUUID() only exists on
// https or localhost, so this builds one from random bytes instead.
function newKey() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40; // version 4
  bytes[8] = (bytes[8] & 0x3f) | 0x80; // variant
  const hex = [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

// Reads the user id and role from the token, only to choose which buttons to show.
// It is not a security check: the API verifies the token on every request.
function readToken(token) {
  const payload = JSON.parse(atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
  return { id: Number(payload.sub), role: payload.role };
}

function when(iso) {
  return iso ? new Date(iso).toLocaleString() : "";
}

// A datetime-local value (local time, no zone) as the ISO time the API expects.
function toIso(value) {
  return value ? new Date(value).toISOString() : value;
}

function email(status) {
  return h("span", { className: `stamp ${status}` }, status);
}

function fieldLabel(name, control, className) {
  return h("label", className ? { className } : null, h("span", { className: "field-name" }, name), control);
}

// --- Page --------------------------------------------------------------------

function App() {
  const [token, setToken] = useState(null);
  const [user, setUser] = useState(null); // { id, role, email }
  const [last, setLast] = useState(null); // the last answer, shown at the bottom
  const [changes, setChanges] = useState(0); // bumped after a change, so the lists reload
  const [rosterId, setRosterId] = useState("");

  // Calls the API as the logged-in user. A quiet call (a list reload) only shows
  // its answer when it fails, so it doesn't hide the answer to what you just did.
  async function api(method, path, body, idempotencyKey, quiet = false) {
    const answer = await callApi(token, method, path, body, idempotencyKey);
    if (!quiet || answer.status >= 300) setLast(answer);
    if (answer.status === 401 && token) logout();
    return answer;
  }

  async function login(email, password) {
    const answer = await callApi(null, "POST", "/auth/token", { email, password });
    setLast(answer);
    if (answer.status === 200) {
      setToken(answer.body.accessToken);
      setUser({ ...readToken(answer.body.accessToken), email });
    }
  }

  function logout() {
    setToken(null);
    setUser(null);
    setRosterId("");
  }

  // Sends the last request again with the same Idempotency-Key. The API answers
  // with the stored result and Idempotency-Replayed: true, and does no new work.
  async function retry() {
    const { method, path, body, idempotencyKey } = last.request;
    await api(method, path, body, idempotencyKey);
    setChanges((count) => count + 1);
  }

  const changed = () => setChanges((count) => count + 1);
  const shared = { api, user, changes, changed };

  return h(
    "div",
    { className: "page" },
    h(
      "header",
      { className: "mast" },
      h("p", { className: "kicker" }, "Nook Inc.  ·  Tutoring desk"),
      h("h1", null, "StudyNook"),
      h(
        "p",
        { className: "lede" },
        "Seats for university tutoring sessions. The service is the API; this desk only calls it. Contract: ",
        h("a", { href: "/docs" }, "openapi"),
        ".",
      ),
    ),
    !user
      ? h(Login, { onLogin: login })
      : h(
          "div",
          { className: "who" },
          h(
            "p",
            null,
            h("strong", null, user.email),
            h("span", { className: "who-role" }, user.role),
            h("span", { className: "meta" }, `  ·  user ${user.id}`),
          ),
          h("button", { className: "quiet", onClick: logout }, "Log out"),
        ),
    user?.role === "TUTOR" && h(PublishSession, { ...shared, onPublished: (id) => setRosterId(String(id)) }),
    user && h(Sessions, { ...shared, onRoster: (id) => setRosterId(String(id)) }),
    user?.role === "STUDENT" && h(MyBookings, shared),
    user?.role === "TUTOR" && h(Roster, { ...shared, sessionId: rosterId, setSessionId: setRosterId }),
    h(LastAnswer, { last, onRetry: retry }),
  );
}

// --- Login -------------------------------------------------------------------

function Login({ onLogin }) {
  const [email, setEmail] = useState("student01@studynook.test");
  const [password, setPassword] = useState("studynook");
  return h(
    "section",
    { className: "login-layout" },
    h("div", { className: "panel-head" }, h("h2", { className: "section-label" }, "Sign the desk book")),
    h(
      "div",
      { className: "login-copy" },
      h(
        "p",
        { className: "desk-note" },
        "Tutors publish a session. Students take a seat. The same password opens every demo account: studynook.",
      ),
      h(
        "p",
        { className: "desk-note" },
        "Tutor: tutor@studynook.test. Students: student01@studynook.test through student30@studynook.test.",
      ),
    ),
    h(
      "form",
      {
        className: "stack",
        onSubmit: (event) => {
          event.preventDefault();
          onLogin(email, password);
        },
      },
      fieldLabel("Email", h("input", { value: email, onChange: (event) => setEmail(event.target.value), autoComplete: "username" })),
      fieldLabel("Password", h("input", { type: "password", value: password, onChange: (event) => setPassword(event.target.value), autoComplete: "current-password" })),
      h("button", { type: "submit" }, "Log in"),
    ),
  );
}

// --- Sessions (everyone) -----------------------------------------------------

function Sessions({ api, user, changes, changed, onRoster }) {
  const [course, setCourse] = useState("");
  const [openOnly, setOpenOnly] = useState(false);
  const [note, setNote] = useState("");
  const [items, setItems] = useState([]);

  async function load() {
    const query = new URLSearchParams();
    if (course) query.set("course", course);
    if (openOnly) query.set("open", "true");
    const answer = await api("GET", `/sessions?${query}`, undefined, undefined, true);
    if (answer.status === 200) setItems(answer.body.items);
  }

  useEffect(() => {
    load();
  }, [changes]);

  async function book(sessionId) {
    await api("POST", `/sessions/${sessionId}/bookings`, note ? { note } : {}, newKey());
    changed();
  }

  return h(
    "section",
    { className: "panel" },
    h("div", { className: "panel-head" }, h("h2", { className: "section-label" }, "Upcoming sessions")),
    h(
      "form",
      {
        className: "search",
        onSubmit: (event) => {
          event.preventDefault();
          load();
        },
      },
      fieldLabel("Course", h("input", { value: course, onChange: (event) => setCourse(event.target.value), placeholder: "COMP248" }), "course"),
      h("label", { className: "check" }, h("input", { type: "checkbox", checked: openOnly, onChange: (event) => setOpenOnly(event.target.checked) }), "Seats left only"),
      h("button", { type: "submit" }, "Search"),
    ),
    user.role === "STUDENT" &&
      h(
        "form",
        { className: "note", onSubmit: (event) => event.preventDefault() },
        fieldLabel("Note for the tutor, optional", h("input", { value: note, onChange: (event) => setNote(event.target.value), size: 40 })),
      ),
    items.length === 0
      ? h("p", { className: "empty" }, "No upcoming sessions.")
      : h(
          "div",
          { className: "table-wrap" },
          h(
            "table",
            null,
            h("thead", null, h("tr", null, ["#", "Course", "Topic", "Tutor", "Starts", "Ends", "Seats left", "Link", ""].map((title) => h("th", { key: title || "action" }, title)))),
            h(
              "tbody",
              null,
              items.map((session) =>
                h(
                  "tr",
                  { key: session.id },
                  h("td", null, session.id),
                  h("td", null, session.course),
                  h("td", null, session.topic),
                  h("td", null, session.tutor.name),
                  h("td", null, when(session.startsAt)),
                  h("td", null, when(session.endsAt)),
                  h("td", null, `${session.seatsRemaining} / ${session.capacity}`),
                  h("td", null, session.meetingUrl ? h("a", { href: session.meetingUrl, target: "_blank", rel: "noreferrer" }, "Join") : ""),
                  h(
                    "td",
                    null,
                    user.role === "STUDENT" && h("button", { className: "quiet", onClick: () => book(session.id) }, "Book"),
                    user.role === "TUTOR" && session.tutor.id === user.id && h("button", { className: "quiet", onClick: () => onRoster(session.id) }, "Roster"),
                  ),
                ),
              ),
            ),
          ),
        ),
  );
}

// --- My bookings (students) --------------------------------------------------

function MyBookings({ api, changes, changed }) {
  const [items, setItems] = useState([]);
  const [bookingId, setBookingId] = useState("");

  async function load() {
    const answer = await api("GET", "/me/bookings", undefined, undefined, true);
    if (answer.status === 200) setItems(answer.body.items);
  }

  useEffect(() => {
    load();
  }, [changes]);

  async function cancel(id) {
    await api("DELETE", `/bookings/${id}`);
    changed();
  }

  return h(
    "section",
    { className: "panel" },
    h(
      "div",
      { className: "panel-head" },
      h("h2", { className: "section-label" }, "My bookings"),
      h("button", { className: "linkish", onClick: load }, "Refresh"),
    ),
    h("p", { className: "hint" }, "The worker sends email after the booking. Refresh to see the status change."),
    items.length === 0
      ? h("p", { className: "empty" }, "No bookings yet.")
      : h(
          "div",
          { className: "table-wrap" },
          h(
          "table",
          null,
          h("thead", null, h("tr", null, ["#", "Session", "Starts", "Status", "Confirmation email", "Reminder email", ""].map((title) => h("th", { key: title }, title)))),
          h(
            "tbody",
            null,
            items.map((booking) =>
              h(
                "tr",
                { key: booking.id },
                h("td", null, booking.id),
                h("td", null, `#${booking.session.id} ${booking.session.course}: ${booking.session.topic}`),
                h("td", null, when(booking.session.startsAt)),
                h("td", null, h("span", { className: `stamp ${booking.status}` }, booking.status)),
                h("td", null, email(booking.confirmationEmail)),
                h("td", null, email(booking.reminderEmail)),
                h("td", null, booking.status === "CONFIRMED" && h("button", { className: "quiet", onClick: () => cancel(booking.id) }, "Cancel")),
              ),
            ),
          ),
          ),
        ),
    h(
      "form",
      {
        className: "cancel",
        onSubmit: (event) => {
          event.preventDefault();
          cancel(bookingId);
        },
      },
      fieldLabel("Cancel a booking by id", h("input", { value: bookingId, onChange: (event) => setBookingId(event.target.value), size: 8 })),
      h("button", { type: "submit", className: "quiet" }, "Cancel"),
      h("span", { className: "hint" }, "Someone else's booking answers 404, the same as one that doesn't exist."),
    ),
  );
}

// --- Publish a session (tutors) ----------------------------------------------

function PublishSession({ api, changed, onPublished }) {
  const [form, setForm] = useState({ course: "COMP248", topic: "", startsAt: "", endsAt: "", capacity: "4", meetingUrl: "" });
  const field = (name) => (event) => setForm({ ...form, [name]: event.target.value });

  async function publish(event) {
    event.preventDefault();
    const body = {
      course: form.course,
      topic: form.topic,
      startsAt: toIso(form.startsAt),
      endsAt: toIso(form.endsAt),
      capacity: Number(form.capacity),
    };
    // Optional since contract v1.1. Leaving it out is what a v1.0 client does.
    if (form.meetingUrl) body.meetingUrl = form.meetingUrl;
    const answer = await api("POST", "/sessions", body, newKey());
    if (answer.status === 201) onPublished(answer.body.id);
    changed();
  }

  return h(
    "section",
    { className: "panel" },
    h("div", { className: "panel-head" }, h("h2", { className: "section-label" }, "Publish a session")),
    h(
      "form",
      { className: "publish", onSubmit: publish },
      fieldLabel("Course", h("input", { value: form.course, onChange: field("course") })),
      fieldLabel("Seats", h("input", { type: "number", min: "1", max: "8", value: form.capacity, onChange: field("capacity") })),
      fieldLabel("Topic", h("input", { value: form.topic, onChange: field("topic") }), "span"),
      fieldLabel("Starts", h("input", { type: "datetime-local", value: form.startsAt, onChange: field("startsAt") })),
      fieldLabel("Ends", h("input", { type: "datetime-local", value: form.endsAt, onChange: field("endsAt") })),
      h("div", { className: "span" }, fieldLabel("Meeting link, optional", h("input", { value: form.meetingUrl, onChange: field("meetingUrl"), placeholder: "https://" }))),
      h("button", { type: "submit" }, "Publish"),
    ),
  );
}

// --- Roster (tutors) ---------------------------------------------------------

function Roster({ api, changes, sessionId, setSessionId }) {
  const [roster, setRoster] = useState(null);
  const [typed, setTyped] = useState(sessionId);

  async function load(id) {
    if (!id) return;
    const answer = await api("GET", `/sessions/${id}/roster`, undefined, undefined, true);
    setRoster(answer.status === 200 ? answer.body : null);
  }

  useEffect(() => {
    setTyped(sessionId);
    load(sessionId);
  }, [sessionId, changes]);

  return h(
    "section",
    { className: "panel" },
    h("div", { className: "panel-head" }, h("h2", { className: "section-label" }, "Roster")),
    h(
      "form",
      {
        className: "inline",
        onSubmit: (event) => {
          event.preventDefault();
          setSessionId(typed);
          load(typed);
        },
      },
      fieldLabel("Session number", h("input", { value: typed, onChange: (event) => setTyped(event.target.value), size: 8 })),
      h("button", { type: "submit" }, "Show"),
    ),
    h("p", { className: "hint" }, "Only your own sessions. Another tutor's answers 404."),
    roster &&
      h(
        "div",
        null,
        h(
          "p",
          null,
          `#${roster.session.id} ${roster.session.course}: ${roster.session.topic}, ${when(roster.session.startsAt)}. `,
          `Seats left: ${roster.session.seatsRemaining} / ${roster.session.capacity}.`,
        ),
        roster.attendees.length === 0
          ? h("p", { className: "empty" }, "Nobody has booked yet.")
          : h(
              "div",
              { className: "table-wrap" },
              h(
              "table",
              null,
              h("thead", null, h("tr", null, ["Booking #", "Student", "Email", "Booked at", "Note", "Confirmation email", "Reminder email"].map((title) => h("th", { key: title }, title)))),
              h(
                "tbody",
                null,
                roster.attendees.map((attendee) =>
                  h(
                    "tr",
                    { key: attendee.bookingId },
                    h("td", null, attendee.bookingId),
                    h("td", null, attendee.student.name),
                    h("td", null, attendee.student.email),
                    h("td", null, when(attendee.bookedAt)),
                    h("td", null, attendee.note ?? ""),
                    h("td", null, email(attendee.confirmationEmail)),
                    h("td", null, email(attendee.reminderEmail)),
                  ),
                ),
              ),
              ),
            ),
        h("p", { className: "hint" }, "FAILED means every retry failed. Contact that student yourself."),
      ),
  );
}

// --- The last answer ---------------------------------------------------------

function LastAnswer({ last, onRetry }) {
  if (!last) return null;
  const { request } = last;
  return h(
    "section",
    { className: "slip" },
    h("div", { className: "panel-head" }, h("h2", { className: "section-label" }, "Last API answer")),
    h(
      "p",
      null,
      h("strong", null, `${request.method} ${request.path} → `),
      h("strong", { className: last.status >= 400 ? "error" : "" }, String(last.status)),
      last.replayed && "  ·  replayed, nothing was done again",
    ),
    h("p", { className: "meta" }, `X-Request-ID: ${last.requestId ?? "none"}`, request.idempotencyKey ? `    Idempotency-Key: ${request.idempotencyKey}` : ""),
    request.idempotencyKey && h("button", { className: "quiet", onClick: onRetry }, "Send again with the same key"),
    h("pre", null, typeof last.body === "string" ? last.body : JSON.stringify(last.body, null, 2)),
  );
}

ReactDOM.createRoot(document.getElementById("root")).render(h(App));
