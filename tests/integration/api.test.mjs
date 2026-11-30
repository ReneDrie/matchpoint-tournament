import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";

const project = "matchpoint-integration";
const composeFile = "docker-compose.integration.yml";
const apiUrl = "http://127.0.0.1:18080";
const adminCredentials = {
  email: "integration-admin@matchpoint.test",
  password: "IntegrationAdmin2027!",
};

function compose(...args) {
  return execFileSync("docker", ["compose", "-p", project, "-f", composeFile, ...args], {
    cwd: new URL("../..", import.meta.url),
    encoding: "utf8",
    stdio: args.includes("up") ? "inherit" : "pipe",
  });
}

function sql(query) {
  return execFileSync(
    "docker",
    [
      "compose",
      "-p",
      project,
      "-f",
      composeFile,
      "exec",
      "-T",
      "database-test",
      "mysql",
      "-umatchpoint_test",
      "-pmatchpoint_test",
      "matchpoint_test",
      "-N",
      "-B",
      "-e",
      query,
    ],
    { cwd: new URL("../..", import.meta.url), encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
  ).trim();
}

function sqlRoot(query) {
  return execFileSync(
    "docker",
    [
      "compose",
      "-p",
      project,
      "-f",
      composeFile,
      "exec",
      "-T",
      "database-test",
      "mysql",
      "-uroot",
      "-pintegration-root-only",
      "-N",
      "-B",
      "-e",
      query,
    ],
    { cwd: new URL("../..", import.meta.url), encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
  ).trim();
}

function php(...args) {
  try {
    return { status: 0, output: compose("exec", "-T", ...args) };
  } catch (error) {
    return { status: error.status, output: `${error.stdout ?? ""}${error.stderr ?? ""}` };
  }
}

function applySqlFile(path) {
  execFileSync(
    "docker",
    [
      "compose",
      "-p",
      project,
      "-f",
      composeFile,
      "exec",
      "-T",
      "database-test",
      "mysql",
      "-umatchpoint_test",
      "-pmatchpoint_test",
      "matchpoint_test",
    ],
    {
      cwd: new URL("../..", import.meta.url),
      input: readFileSync(new URL(`../../${path}`, import.meta.url)),
      stdio: ["pipe", "pipe", "ignore"],
    },
  );
}

function outbox() {
  return compose("exec", "-T", "api-test", "cat", "/tmp/matchpoint-mail-outbox.jsonl")
    .trim()
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}

function lastMail(messageType, recipient) {
  const mail = outbox().findLast((entry) => entry.message_type === messageType && entry.recipient === recipient);
  assert.ok(mail, `Geen ${messageType}-mail voor ${recipient} in de test-outbox.`);
  return mail;
}

function linkToken(mail, parameter = "token") {
  const href = mail.html.match(/href="([^"]+)"/)?.[1]?.replaceAll("&amp;", "&");
  assert.ok(href, "Mail bevat geen link.");
  return new URL(href).searchParams.get(parameter);
}

// ---------- registration and payment helpers (edition 1) ----------
function setFakeMollie(control) {
  execFileSync(
    "docker",
    [
      "compose",
      "-p",
      project,
      "-f",
      composeFile,
      "exec",
      "-T",
      "api-test",
      "sh",
      "-c",
      "cat > /tmp/matchpoint-fake-mollie.json",
    ],
    { cwd: new URL("../..", import.meta.url), input: JSON.stringify(control), stdio: ["pipe", "ignore", "ignore"] },
  );
}

function fakeMollieCalls() {
  let output = "";
  try {
    output = compose("exec", "-T", "api-test", "cat", "/tmp/matchpoint-fake-mollie.jsonl");
  } catch {
    return [];
  }
  return output
    .trim()
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}

function registrationBody(email, overrides = {}) {
  return {
    name: "Checkout Player",
    email,
    phone: "+31612345678",
    date_of_birth: "1990-01-01",
    knltb_number: "12345678",
    entrance_song_query: "Queen - We Will Rock You",
    accept_privacy: true,
    accept_terms: true,
    ...overrides,
  };
}

function register(email, overrides) {
  return request("/api/registrations", { method: "POST", json: registrationBody(email, overrides) });
}

function checkoutParts(checkoutUrl) {
  const url = new URL(checkoutUrl);
  return {
    paymentId: url.searchParams.get("payment_id"),
    statusToken: new URL(url.searchParams.get("redirect_url")).searchParams.get("token"),
  };
}

/** Fills edition 1 with confirmed players until exactly `leaveFree` public seats remain. */
async function fillEditionOne(leaveFree) {
  const { payload } = await request("/api/public/tournament");
  const toAdd = payload.tournament.public_spots_available - leaveFree;
  assert.ok(toAdd >= 0, `nog maar ${payload.tournament.public_spots_available} plekken vrij`);
  if (toAdd > 0) {
    sql(`INSERT INTO players (tournament_id, name, email, phone, date_of_birth, age_verified_at, knltb_number, entrance_song_query, registration_status, privacy_version, privacy_accepted_at, terms_version, terms_accepted_at)
      WITH RECURSIVE seq (n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM seq WHERE n < ${toAdd})
      SELECT 1, CONCAT('Seat Filler ', n), CONCAT('seat-filler', n, '@matchpoint.test'), '+31600000000', '1990-01-01', NOW(), '12345678', 'x', 'confirmed', 'v', NOW(), 'v', NOW() FROM seq`);
  }
  const after = await request("/api/public/tournament");
  assert.equal(after.payload.tournament.public_spots_available, leaveFree);
}

function emptyEditionOne() {
  sql("DELETE FROM players WHERE email LIKE 'seat-filler%@matchpoint.test'");
}

// ---------- bracket helpers (edition 2, isolated from the registration tests on edition 1) ----------
const BRACKET = 2;

function setUpBracketEdition() {
  sql(`INSERT INTO tournaments (id, name, slug, status, starts_at, registration_deadline_at, venue_name, venue_address, capacity)
    VALUES (${BRACKET}, 'Bracket Test Open', 'bracket-test-open', 'live', '2027-09-01 10:00:00', '2027-08-25 10:00:00', 'TVA Arkel', 'Hoefpad 5', 32)`);
  sql(`INSERT INTO players (tournament_id, name, email, phone, date_of_birth, age_verified_at, knltb_number, entrance_song_query, registration_status, privacy_version, privacy_accepted_at, terms_version, terms_accepted_at)
    WITH RECURSIVE seq (n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM seq WHERE n < 20)
    SELECT ${BRACKET}, CONCAT('Bracket ', LPAD(n, 2, '0')), CONCAT('bracket', n, '@matchpoint.test'), '+31600000000', '1990-01-01', NOW(), '12345678', 'x', 'confirmed', 'v', NOW(), 'v', NOW() FROM seq`);
  return sql(`SELECT id FROM players WHERE tournament_id = ${BRACKET} ORDER BY name`).split("\n").map(Number);
}

// 20 players in 32 positions: matches 1-4 are player vs player, matches 5-16 player vs bye.
function bracketSlots(playerIds) {
  const slots = [];
  for (let position = 1; position <= 32; position++) {
    let playerId = null;
    if (position <= 8) playerId = playerIds[position - 1];
    else if (position % 2 === 1) playerId = playerIds[8 + (position - 9) / 2];
    slots.push({ position, player_id: playerId, is_bye: playerId === null });
  }
  return slots;
}

function matchAt(payload, round, position) {
  const match = payload.matches.find((entry) => entry.round_number === round && entry.bracket_position === position);
  assert.ok(match, `R${round} W${position} ontbreekt`);
  return match;
}

async function createHost(admin, email) {
  const invitation = await request("/api/auth/invitations", {
    method: "POST",
    cookie: admin.cookie,
    csrf: admin.csrf,
    json: { name: "Bracket Host", email, role: "host" },
  });
  assert.equal(invitation.response.status, 201, JSON.stringify(invitation.payload));
  const token = new URL(invitation.payload.accept_url).searchParams.get("token");
  const accepted = await request("/api/auth/invitations/accept", {
    method: "POST",
    json: { token, password: "BracketHost2027!" },
  });
  assert.equal(accepted.response.status, 201);
  return login({ email, password: "BracketHost2027!" });
}

async function tournamentSettings(admin, overrides) {
  const { payload } = await request(`/api/admin/tournaments/${BRACKET}`, { cookie: admin.cookie });
  const t = payload.tournament;
  return {
    name: t.name,
    status: t.status,
    timezone: t.timezone,
    starts_at: t.starts_at,
    registration_deadline_at: t.registration_deadline_at,
    venue_name: t.venue_name,
    venue_address: t.venue_address,
    capacity: t.capacity,
    registration_price_cents: t.registration_price_cents,
    default_match_minutes: t.default_match_minutes,
    final_round_match_minutes: t.final_round_match_minutes,
    break_every_minutes: t.break_every_minutes,
    break_duration_minutes: t.break_duration_minutes,
    default_slide_seconds: t.default_slide_seconds,
    upcoming_match_count: t.upcoming_match_count,
    daily_summary_email: t.daily_summary_email ?? "",
    daily_summary_time: t.daily_summary_time,
    ...overrides,
  };
}

async function waitForApi() {
  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${apiUrl}/api/health`);
      if (response.ok) return;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error("De integration API werd niet binnen 90 seconden beschikbaar.");
}

async function request(path, { method = "GET", cookie, csrf, json, form } = {}) {
  const headers = {};
  if (cookie) headers.Cookie = cookie;
  if (csrf) headers["X-CSRF-Token"] = csrf;
  let body;
  if (json !== undefined) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(json);
  } else if (form !== undefined) {
    headers["Content-Type"] = "application/x-www-form-urlencoded";
    body = new URLSearchParams(form);
  }
  const response = await fetch(`${apiUrl}${path}`, { method, headers, body, redirect: "manual" });
  const payload = await response.json();
  return { response, payload };
}

function sessionCookie(response) {
  const header = response.headers.get("set-cookie") ?? "";
  const match = header.match(/mpt_session=[^;]+/);
  assert.ok(match, "Login response bevat geen sessiecookie.");
  return match[0];
}

async function login(credentials) {
  const result = await request("/api/auth/login", { method: "POST", json: credentials });
  assert.equal(result.response.status, 200);
  return {
    cookie: sessionCookie(result.response),
    csrf: result.payload.user.csrf_token,
    user: result.payload.user,
  };
}

test("critical payment and authorization flows", { timeout: 180_000 }, async (t) => {
  compose("down", "--volumes", "--remove-orphans");
  // Teardown is a hook, not try/finally: newer Node versions do not wait for `await t.test()`.
  t.after(() => compose("down", "--volumes", "--remove-orphans"));
  {
    compose("up", "--build", "-d");
    await waitForApi();
    compose(
      "exec",
      "-T",
      "api-test",
      "php",
      "bin/create-admin.php",
      adminCredentials.email,
      "Integration Administrator",
      adminCredentials.password,
    );

    await t.test("requires authentication and enforces administrator-only endpoints", async () => {
      const anonymous = await request("/api/admin/staff");
      assert.equal(anonymous.response.status, 401);

      const admin = await login(adminCredentials);
      const noCsrf = await request("/api/auth/invitations", {
        method: "POST",
        cookie: admin.cookie,
        json: { name: "Integration Host", email: "integration-host@matchpoint.test", role: "host" },
      });
      assert.equal(noCsrf.response.status, 403, JSON.stringify(noCsrf.payload));

      const invitation = await request("/api/auth/invitations", {
        method: "POST",
        cookie: admin.cookie,
        csrf: admin.csrf,
        json: { name: "Integration Host", email: "integration-host@matchpoint.test", role: "host" },
      });
      assert.equal(invitation.response.status, 201);
      const token = new URL(invitation.payload.accept_url).searchParams.get("token");
      assert.equal(token?.length, 64);

      const accepted = await request("/api/auth/invitations/accept", {
        method: "POST",
        json: { token, password: "IntegrationHost2027!" },
      });
      assert.equal(accepted.response.status, 201);

      const host = await login({
        email: "integration-host@matchpoint.test",
        password: "IntegrationHost2027!",
      });
      assert.equal((await request("/api/admin/players", { cookie: host.cookie })).response.status, 200);
      assert.equal((await request("/api/admin/staff", { cookie: host.cookie })).response.status, 403);

      const staff = await request("/api/admin/staff", { cookie: admin.cookie });
      const hostAccount = staff.payload.users.find((user) => user.email === "integration-host@matchpoint.test");
      assert.ok(hostAccount);
      const deactivated = await request(`/api/admin/staff/${hostAccount.id}`, {
        method: "PATCH",
        cookie: admin.cookie,
        csrf: admin.csrf,
        json: { is_active: false },
      });
      assert.equal(deactivated.response.status, 200);
      assert.equal((await request("/api/auth/me", { cookie: host.cookie })).response.status, 401);
    });

    await t.test("reserves capacity and reconciles a paid Mollie webhook idempotently", async () => {
      const before = await request("/api/public/tournament");
      assert.equal(before.response.status, 200);
      const spotsBefore = before.payload.tournament.public_spots_available;

      const registration = await request("/api/registrations", {
        method: "POST",
        json: {
          name: "Integration Player",
          email: "integration-player@matchpoint.test",
          phone: "+31612345678",
          date_of_birth: "1990-01-01",
          knltb_number: "12345678",
          entrance_song_query: "Daft Punk - One More Time",
          accept_privacy: true,
          accept_terms: true,
        },
      });
      assert.equal(registration.response.status, 201);
      const checkout = new URL(registration.payload.checkout_url);
      const paymentId = checkout.searchParams.get("payment_id");
      assert.match(paymentId ?? "", /^tr_test_[a-f0-9]{16}$/);

      const afterReservation = await request("/api/public/tournament");
      assert.equal(afterReservation.payload.tournament.public_spots_available, spotsBefore - 1);

      for (let attempt = 0; attempt < 2; attempt++) {
        const webhook = await request("/api/payments/mollie-webhook", {
          method: "POST",
          form: { id: paymentId },
        });
        assert.equal(webhook.response.status, 200);
        assert.equal(webhook.payload.received, true);
      }

      const admin = await login(adminCredentials);
      const players = await request("/api/admin/players", { cookie: admin.cookie });
      const player = players.payload.players.find((entry) => entry.email === "integration-player@matchpoint.test");
      assert.equal(player.registration_status, "confirmed");

      const emails = await request("/api/admin/emails", { cookie: admin.cookie });
      const confirmations = emails.payload.messages.filter(
        (message) =>
          message.message_type === "payment_confirmation" &&
          message.recipient_email === "integration-player@matchpoint.test",
      );
      assert.equal(confirmations.length, 1);

      const audit = await request("/api/admin/audit-log?action=payment.paid&tournament_id=1", {
        cookie: admin.cookie,
      });
      assert.equal(audit.payload.pagination.total, 1);
    });

    await t.test("issues player links without revealing known emails or logging secrets", async () => {
      const email = "integration-player@matchpoint.test";
      const unknown = await request("/api/players/access-link", {
        method: "POST",
        json: { email: "nobody@matchpoint.test" },
      });
      assert.equal(unknown.response.status, 202);
      assert.equal(sql("SELECT COUNT(*) FROM email_messages WHERE recipient_email = 'nobody@matchpoint.test'"), "0");

      const known = await request("/api/players/access-link", { method: "POST", json: { email } });
      assert.equal(known.response.status, 202, JSON.stringify(known.payload));
      assert.deepEqual(known.payload, unknown.payload);
      assert.deepEqual(known.payload, { sent: true });
      assert.equal(
        sql(
          `SELECT COUNT(*) FROM email_messages WHERE recipient_email = '${email}' AND message_type = 'player_access_link'`,
        ),
        "1",
      );

      const token = linkToken(lastMail("player_access_link", email));
      assert.equal(token?.length, 64);
      const me = await request(`/api/players/me?token=${token}`);
      assert.equal(me.response.status, 200);
      assert.equal(me.payload.player.email, email);
      const saved = await request("/api/players/me", {
        method: "PATCH",
        json: {
          token,
          name: "Integration Player",
          phone: "+31687654321",
          date_of_birth: "1990-01-01",
          knltb_number: "12345678",
          entrance_song_query: "Queen - Don't Stop Me Now",
        },
      });
      assert.equal(saved.response.status, 200, JSON.stringify(saved.payload));
      assert.equal(
        sql(`SELECT phone FROM players WHERE email = '${email}' AND registration_status = 'confirmed'`),
        "+31687654321",
      );
      assert.equal((await request(`/api/players/me?token=${token}`)).response.status, 410);

      // A newer lapsed checkout for the same email (now stored as expired; a second pending row is
      // impossible) must not win over the confirmed registration.
      sql(`INSERT INTO players (tournament_id, name, email, phone, date_of_birth, age_verified_at, knltb_number, entrance_song_query, registration_status, privacy_version, privacy_accepted_at, terms_version, terms_accepted_at)
        SELECT tournament_id, 'Abandoned Checkout', email, phone, date_of_birth, NOW(), knltb_number, entrance_song_query, 'expired', privacy_version, NOW(), terms_version, NOW()
        FROM players WHERE email = '${email}' AND registration_status = 'confirmed'`);
      const duplicate = await request("/api/players/access-link", { method: "POST", json: { email } });
      assert.equal(duplicate.response.status, 202);
      const duplicateToken = linkToken(lastMail("player_access_link", email));
      assert.notEqual(duplicateToken, token);
      const opened = await request(`/api/players/me?token=${duplicateToken}`);
      assert.equal(opened.payload.player.registration_status, "confirmed");
      assert.equal(opened.payload.player.name, "Integration Player");

      const admin = await login(adminCredentials);
      const invitation = await request("/api/auth/invitations", {
        method: "POST",
        cookie: admin.cookie,
        csrf: admin.csrf,
        json: { name: "Second Administrator", email: "second-admin@matchpoint.test", role: "administrator" },
      });
      assert.equal(invitation.response.status, 201, JSON.stringify(invitation.payload));
      const invitationMail = lastMail("staff_invitation", "second-admin@matchpoint.test");
      assert.match(invitationMail.html, /Administrator-account/);
      assert.doesNotMatch(invitationMail.html, /Host-account/);
      const accepted = await request("/api/auth/invitations/accept", {
        method: "POST",
        json: { token: linkToken(invitationMail), password: "SecondAdmin2027!" },
      });
      assert.equal(accepted.response.status, 201);
      const secondAdmin = await login({ email: "second-admin@matchpoint.test", password: "SecondAdmin2027!" });
      assert.equal(secondAdmin.user.role, "administrator");

      const hostInvitation = await request("/api/auth/invitations", {
        method: "POST",
        cookie: admin.cookie,
        csrf: admin.csrf,
        json: { name: "Second Host", email: "second-host@matchpoint.test", role: "host" },
      });
      const hostMail = lastMail("staff_invitation", "second-host@matchpoint.test");
      assert.match(hostMail.html, /Host-account/);
      await request("/api/auth/invitations/accept", {
        method: "POST",
        json: { token: linkToken(hostMail), password: "SecondHost2027!" },
      });
      const host = await login({ email: "second-host@matchpoint.test", password: "SecondHost2027!" });
      const denied = await request("/api/auth/invitations", {
        method: "POST",
        cookie: host.cookie,
        csrf: host.csrf,
        json: { name: "Nope", email: "nope@matchpoint.test", role: "administrator" },
      });
      assert.equal(denied.response.status, 403);

      assert.equal(
        sql(
          `SELECT JSON_EXTRACT(metadata_json, '$.invitation_id') FROM email_messages WHERE recipient_email = 'second-host@matchpoint.test'`,
        ),
        String(hostInvitation.payload.invitation_id),
      );
      assert.equal(
        sql(
          `SELECT COUNT(*) FROM email_messages WHERE metadata_json LIKE '%token%' OR metadata_json LIKE '%http%' OR metadata_json LIKE '%\\_url%'`,
        ),
        "0",
      );
    });

    await t.test("answers waitlist joins identically for new and existing entries", async () => {
      const capacity = sql("SELECT capacity FROM tournaments WHERE id = 1");
      // Fill the smallest allowed edition (32) with confirmed players so no public seat is free.
      sql("UPDATE tournaments SET capacity = 32 WHERE id = 1");
      sql(`INSERT INTO players (tournament_id, name, email, phone, date_of_birth, age_verified_at, entrance_song_query, registration_status, privacy_version, privacy_accepted_at, terms_version, terms_accepted_at)
        WITH RECURSIVE seq (n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM seq WHERE n < 32)
        SELECT 1, CONCAT('Filler ', n), CONCAT('filler', n, '@matchpoint.test'), '+31600000000', '1990-01-01', NOW(), 'x', 'confirmed', 'v', NOW(), 'v', NOW() FROM seq`);
      try {
        const json = { name: "Waiting Player", email: "waiting@matchpoint.test" };
        const first = await request("/api/waitlist", { method: "POST", json });
        assert.equal(first.response.status, 202, JSON.stringify(first.payload));
        assert.deepEqual(first.payload, { joined: true });
        const before = sql(
          "SELECT CONCAT(id, ':', position, ':', status) FROM waitlist_entries WHERE email = 'waiting@matchpoint.test'",
        );
        const second = await request("/api/waitlist", { method: "POST", json });
        assert.equal(second.response.status, 202);
        assert.deepEqual(second.payload, first.payload);
        assert.equal(
          sql(
            "SELECT CONCAT(id, ':', position, ':', status) FROM waitlist_entries WHERE email = 'waiting@matchpoint.test'",
          ),
          before,
        );
        assert.equal(sql("SELECT COUNT(*) FROM waitlist_entries WHERE email = 'waiting@matchpoint.test'"), "1");
      } finally {
        sql("DELETE FROM players WHERE email LIKE 'filler%@matchpoint.test'");
        sql(`UPDATE tournaments SET capacity = ${Number(capacity)} WHERE id = 1`);
      }
    });

    await t.test("migration scrubs links that were logged before", async () => {
      sql(`INSERT INTO email_messages (message_type, recipient_email, subject, metadata_json)
        VALUES ('staff_invitation', 'legacy@matchpoint.test', 'Legacy', '{"invitation_id": 7, "accept_url": "http://localhost:3000/beheer/uitnodiging?token=abc"}')`);
      applySqlFile("backend/database/migrations/011_email_log_hardening.sql");
      assert.equal(
        sql("SELECT metadata_json FROM email_messages WHERE recipient_email = 'legacy@matchpoint.test'"),
        '{"invitation_id": 7}',
      );
      assert.equal(
        sql(
          "SELECT COLUMN_TYPE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = 'matchpoint_test' AND TABLE_NAME = 'email_messages' AND COLUMN_NAME = 'message_type'",
        ),
        "varchar(40)",
      );
    });

    await t.test("serves only the front controller, with security headers and configured URLs", async () => {
      const health = await fetch(`${apiUrl}/api/health`);
      assert.equal(health.status, 200);
      assert.match(health.headers.get("strict-transport-security") ?? "", /max-age=31536000/);
      assert.equal(health.headers.get("x-content-type-options"), "nosniff");
      assert.equal(health.headers.get("referrer-policy"), "strict-origin-when-cross-origin");
      assert.match(health.headers.get("content-security-policy") ?? "", /frame-ancestors 'none'/);
      assert.equal(health.headers.get("access-control-allow-origin"), "http://localhost:3000");

      for (const path of [
        "/vendor/autoload.php",
        "/database/schema.sql",
        "/bin/migrate.php",
        "/.env",
        "/src/Auth.php",
        "/bootstrap.php",
      ]) {
        const probe = await fetch(`${apiUrl}${path}`);
        assert.equal(probe.status, 404, path);
        assert.deepEqual(await probe.json(), { error: "Route niet gevonden" }, path);
      }
      for (const path of ["/uploads/sponsors/evil.php", "/app-root.example.php", "/.user.ini", "/.htaccess"]) {
        assert.equal((await fetch(`${apiUrl}${path}`)).status, 403, path);
      }

      const upload = await fetch(`${apiUrl}/uploads/.gitkeep`);
      assert.equal(upload.headers.get("x-content-type-options"), "nosniff");
      assert.match(upload.headers.get("content-security-policy") ?? "", /frame-ancestors 'none'/);

      const registration = await request("/api/registrations", {
        method: "POST",
        json: {
          name: "Url Player",
          email: "url-player@matchpoint.test",
          phone: "+31612345678",
          date_of_birth: "1990-01-01",
          knltb_number: "12345678",
          entrance_song_query: "x",
          accept_privacy: true,
          accept_terms: true,
        },
      });
      assert.equal(registration.response.status, 201, JSON.stringify(registration.payload));
      assert.match(
        new URL(registration.payload.checkout_url).searchParams.get("redirect_url") ?? "",
        /^http:\/\/localhost:3000\/tournament\/inschrijven\/bevestiging\?token=[a-f0-9]{64}$/,
      );
    });

    await t.test("keeps a 30-minute link valid for exactly 30 minutes when MySQL is not on UTC", async () => {
      assert.equal(sql("SELECT @@session.time_zone"), "+05:00");
      const email = "integration-player@matchpoint.test";
      sql("DELETE FROM rate_limits");
      await request("/api/players/access-link", { method: "POST", json: { email } });
      const token = linkToken(lastMail("player_access_link", email));
      const minutes = Number(
        sql(
          "SELECT TIMESTAMPDIFF(SECOND, UTC_TIMESTAMP(), expires_at) / 60 FROM player_access_tokens ORDER BY id DESC LIMIT 1",
        ),
      );
      assert.ok(minutes > 29.5 && minutes <= 30, `link verloopt over ${minutes} minuten`);

      sql("UPDATE player_access_tokens SET expires_at = expires_at - INTERVAL 29 MINUTE ORDER BY id DESC LIMIT 1");
      assert.equal((await request(`/api/players/me?token=${token}`)).response.status, 200);
      sql("UPDATE player_access_tokens SET expires_at = expires_at - INTERVAL 2 MINUTE ORDER BY id DESC LIMIT 1");
      assert.equal((await request(`/api/players/me?token=${token}`)).response.status, 410);
    });

    await t.test("builds the same schema from migrations as from schema.sql", async () => {
      sqlRoot(
        "CREATE DATABASE matchpoint_migrated CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci; GRANT ALL ON matchpoint_migrated.* TO 'matchpoint_test'@'%'",
      );
      const migrated = ["-e", "DB_DATABASE=matchpoint_migrated", "api-test", "php"];
      const first = php(...migrated, "bin/migrate.php");
      assert.equal(first.status, 0, first.output);
      assert.match(first.output, /toegepast\s+001_baseline/);
      assert.match(first.output, /geregistreerd\s+010_staff_password_resets/);
      assert.match(first.output, /toegepast\s+011_email_log_hardening/);

      const second = php(...migrated, "bin/migrate.php");
      assert.equal(second.status, 0, second.output);
      assert.match(second.output, /Niets toe te passen/);

      const diff = php("api-test", "php", "bin/schema-diff.php", "matchpoint_test", "matchpoint_migrated");
      assert.equal(diff.status, 0, diff.output);
      assert.match(diff.output, /Geen verschillen/);

      // A database created from schema.sql has every migration recorded already.
      const fromSchema = php("api-test", "php", "bin/migrate.php");
      assert.equal(fromSchema.status, 0, fromSchema.output);
      assert.match(fromSchema.output, /Niets toe te passen/);

      // A database with tables but without bookkeeping is refused until it is baselined.
      sqlRoot("DROP TABLE matchpoint_migrated.schema_migrations");
      const refused = php(...migrated, "bin/migrate.php");
      assert.equal(refused.status, 1);
      assert.match(refused.output, /--baseline=NNN/);
      const latest = readdirSync(new URL("../../backend/database/migrations/", import.meta.url))
        .filter((file) => /^\d{3}_.*\.sql$/.test(file))
        .sort()
        .at(-1)
        .slice(0, 3);
      const baselined = php(...migrated, "bin/migrate.php", `--baseline=${latest}`);
      assert.equal(baselined.status, 0, baselined.output);
      assert.equal(php("api-test", "php", "bin/schema-diff.php", "matchpoint_test", "matchpoint_migrated").status, 0);
    });

    await t.test("checkout: the deadline is enforced and a confirmed email cannot register twice", async () => {
      sql("DELETE FROM rate_limits");
      setFakeMollie({});
      const deadline = sql("SELECT registration_deadline_at FROM tournaments WHERE id = 1");
      sql("UPDATE tournaments SET registration_deadline_at = UTC_TIMESTAMP() - INTERVAL 1 MINUTE WHERE id = 1");
      try {
        const late = await register("too-late@matchpoint.test");
        assert.equal(late.response.status, 409, JSON.stringify(late.payload));
        assert.equal(sql("SELECT COUNT(*) FROM players WHERE email = 'too-late@matchpoint.test'"), "0");
      } finally {
        sql(`UPDATE tournaments SET registration_deadline_at = '${deadline}' WHERE id = 1`);
      }
      const again = await register("integration-player@matchpoint.test");
      assert.equal(again.response.status, 409);
      assert.equal(again.payload.already_registered, true);
    });

    await t.test("checkout: a repeat submit returns the same checkout and creates one payment", async () => {
      sql("DELETE FROM rate_limits");
      const email = "double-submit@matchpoint.test";
      const first = await register(email);
      assert.equal(first.response.status, 201, JSON.stringify(first.payload));
      const second = await register(email);
      assert.equal(second.response.status, 200, JSON.stringify(second.payload));
      assert.equal(second.payload.checkout_url, first.payload.checkout_url);
      assert.equal(sql(`SELECT COUNT(*) FROM players WHERE email = '${email}'`), "1");
      assert.equal(
        sql(`SELECT COUNT(*) FROM payments py JOIN players p ON p.id = py.player_id WHERE p.email = '${email}'`),
        "1",
      );

      const create = fakeMollieCalls().filter(
        (call) =>
          call.operation === "create" &&
          call.parameters.metadata.player_id === Number(sql(`SELECT id FROM players WHERE email = '${email}'`)),
      );
      assert.equal(create.length, 1);
      assert.equal(create[0].parameters.method, "ideal");
      assert.match(create[0].idempotency_key, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);

      // Two submits at the same moment: still one player and one payment, and never a 500.
      sql("DELETE FROM rate_limits");
      const parallel = await Promise.all([register("parallel@matchpoint.test"), register("parallel@matchpoint.test")]);
      for (const result of parallel)
        assert.ok([200, 201, 409].includes(result.response.status), JSON.stringify(result.payload));
      assert.equal(sql("SELECT COUNT(*) FROM players WHERE email = 'parallel@matchpoint.test'"), "1");
    });

    await t.test("checkout: five requests for the last seat give exactly one checkout", async () => {
      sql("DELETE FROM rate_limits");
      await fillEditionOne(1);
      try {
        const results = await Promise.all([1, 2, 3, 4, 5].map((n) => register(`last-seat-${n}@matchpoint.test`)));
        const statuses = results.map((result) => result.response.status).sort();
        assert.deepEqual(statuses, [201, 409, 409, 409, 409], JSON.stringify(results.map((result) => result.payload)));
        assert.equal(
          sql(
            "SELECT COUNT(*) FROM players WHERE email LIKE 'last-seat-%' AND registration_status = 'payment_pending'",
          ),
          "1",
        );
      } finally {
        sql("UPDATE players SET registration_status = 'expired' WHERE email LIKE 'last-seat-%'");
        emptyEditionOne();
      }
    });

    await t.test("checkout: a Mollie failure releases the seat with a 502", async () => {
      sql("DELETE FROM rate_limits");
      const before = (await request("/api/public/tournament")).payload.tournament.public_spots_available;
      setFakeMollie({ fail_create: true });
      try {
        const failed = await register("mollie-down@matchpoint.test");
        assert.equal(failed.response.status, 502, JSON.stringify(failed.payload));
      } finally {
        setFakeMollie({});
      }
      assert.equal(
        sql("SELECT registration_status FROM players WHERE email = 'mollie-down@matchpoint.test'"),
        "expired",
      );
      assert.equal((await request("/api/public/tournament")).payload.tournament.public_spots_available, before);
      const retry = await register("mollie-down@matchpoint.test");
      assert.equal(retry.response.status, 201, JSON.stringify(retry.payload));
    });

    await t.test("checkout: a webhook and a status poll confirm a payment exactly once", async () => {
      sql("DELETE FROM rate_limits");
      const email = "race-paid@matchpoint.test";
      const created = await register(email);
      assert.equal(created.response.status, 201);
      const { paymentId, statusToken } = checkoutParts(created.payload.checkout_url);
      setFakeMollie({ get_status: "paid" });
      const [webhook, status] = await Promise.all([
        request("/api/payments/mollie-webhook", { method: "POST", form: { id: paymentId } }),
        request(`/api/payments/status?token=${statusToken}`),
      ]);
      assert.equal(webhook.response.status, 200);
      assert.equal(status.response.status, 200);
      await request("/api/payments/mollie-webhook", { method: "POST", form: { id: paymentId } });

      assert.equal(sql(`SELECT registration_status FROM players WHERE email = '${email}'`), "confirmed");
      assert.equal(
        sql(
          `SELECT COUNT(*) FROM email_messages WHERE recipient_email = '${email}' AND message_type = 'payment_confirmation'`,
        ),
        "1",
      );
      const paymentRow = sql(
        `SELECT py.id FROM payments py JOIN players p ON p.id = py.player_id WHERE p.email = '${email}'`,
      );
      assert.equal(
        sql(`SELECT COUNT(*) FROM audit_log WHERE action = 'payment.paid' AND entity_id = ${paymentRow}`),
        "1",
      );
      const link = linkToken(lastMail("payment_confirmation", email));
      assert.equal((await request(`/api/players/me?token=${link}`)).response.status, 200);
      const final = await request(`/api/payments/status?token=${statusToken}`);
      assert.equal(final.payload.payment.registration_status, "confirmed");
    });

    await t.test("checkout: the status endpoint asks Mollie at most once per 30 seconds", async () => {
      sql("DELETE FROM rate_limits");
      const created = await register("slow-payer@matchpoint.test");
      const { paymentId, statusToken } = checkoutParts(created.payload.checkout_url);
      setFakeMollie({ get_status: "open" });
      const before = fakeMollieCalls().filter((call) => call.operation === "get" && call.id === paymentId).length;
      for (let attempt = 0; attempt < 10; attempt++) {
        const status = await request(`/api/payments/status?token=${statusToken}`);
        assert.equal(status.response.status, 200);
        assert.equal(status.payload.payment.status, "open");
      }
      const after = fakeMollieCalls().filter((call) => call.operation === "get" && call.id === paymentId).length;
      assert.ok(after - before <= 1, `${after - before} Mollie-aanroepen`);

      const unknown = await request("/api/payments/mollie-webhook", {
        method: "POST",
        form: { id: "tr_unknown_payment" },
      });
      assert.equal(unknown.response.status, 200);
      assert.equal(fakeMollieCalls().filter((call) => call.id === "tr_unknown_payment").length, 0);
    });

    await t.test(
      "checkout: abandoned checkouts expire, late payments need a refund when the edition is full",
      async () => {
        sql("DELETE FROM rate_limits");
        const abandoned = await register("abandoned@matchpoint.test");
        const late = await register("late-payer@matchpoint.test");
        const lucky = await register("late-lucky@matchpoint.test");
        sql(
          "UPDATE players SET payment_reservation_expires_at = UTC_TIMESTAMP() - INTERVAL 1 MINUTE WHERE email IN ('abandoned@matchpoint.test','late-payer@matchpoint.test','late-lucky@matchpoint.test')",
        );

        setFakeMollie({ get_status: "expired" });
        await request("/api/payments/mollie-webhook", {
          method: "POST",
          form: { id: checkoutParts(abandoned.payload.checkout_url).paymentId },
        });
        assert.equal(
          sql("SELECT registration_status FROM players WHERE email = 'abandoned@matchpoint.test'"),
          "expired",
        );
        setFakeMollie({});
        assert.equal((await register("abandoned@matchpoint.test")).response.status, 201);

        // A seat is still free: the late payment is confirmed.
        setFakeMollie({ get_status: "paid" });
        await request("/api/payments/mollie-webhook", {
          method: "POST",
          form: { id: checkoutParts(lucky.payload.checkout_url).paymentId },
        });
        assert.equal(
          sql("SELECT registration_status FROM players WHERE email = 'late-lucky@matchpoint.test'"),
          "confirmed",
        );

        // Edition full: the late payment is not confirmed and needs a refund.
        await fillEditionOne(0);
        try {
          await request("/api/payments/mollie-webhook", {
            method: "POST",
            form: { id: checkoutParts(late.payload.checkout_url).paymentId },
          });
          assert.equal(
            sql("SELECT registration_status FROM players WHERE email = 'late-payer@matchpoint.test'"),
            "refund_required",
          );
          assert.equal(
            sql("SELECT COUNT(*) FROM email_messages WHERE message_type = 'refund_required_notice'") !== "0",
            true,
          );
          const admin = await login(adminCredentials);
          const players = await request("/api/admin/players", { cookie: admin.cookie });
          const flagged = players.payload.players.filter((player) => player.registration_status === "refund_required");
          assert.deepEqual(
            flagged.map((player) => player.email),
            ["late-payer@matchpoint.test"],
          );
        } finally {
          emptyEditionOne();
          setFakeMollie({});
        }
      },
    );

    await t.test(
      "checkout: overlong input, a Spotify outage and parallel waitlist joins never cause a 500",
      async () => {
        sql("DELETE FROM rate_limits");
        const song = await register("long-song@matchpoint.test", { entrance_song_query: "x".repeat(2000) });
        assert.equal(song.response.status, 422);
        assert.equal(song.payload.field, "entrance_song_query");
        const longName = await request("/api/waitlist", {
          method: "POST",
          json: { name: "n".repeat(300), email: "w@matchpoint.test" },
        });
        assert.equal(longName.response.status, 422);
        const selfService = await request("/api/players/me", {
          method: "PATCH",
          json: {
            token: "a".repeat(64),
            name: "n".repeat(300),
            phone: "1",
            date_of_birth: "1990-01-01",
            entrance_song_query: "x",
          },
        });
        assert.equal(selfService.response.status, 422);

        const spotify = await request("/api/spotify/search?q=queen");
        assert.equal(spotify.response.status, 503, JSON.stringify(spotify.payload));

        await fillEditionOne(0);
        try {
          const joins = await Promise.all(
            [
              "parallel-wait-1@matchpoint.test",
              "parallel-wait-2@matchpoint.test",
              "parallel-wait-3@matchpoint.test",
            ].map((email) => request("/api/waitlist", { method: "POST", json: { name: "Parallel Wachter", email } })),
          );
          for (const join of joins) assert.equal(join.response.status, 202, JSON.stringify(join.payload));
          const positions = sql(
            "SELECT position FROM waitlist_entries WHERE email LIKE 'parallel-wait-%' ORDER BY position",
          )
            .split("\n")
            .map(Number);
          assert.equal(positions.length, 3);
          assert.equal(positions[2] - positions[0], 2);
        } finally {
          emptyEditionOne();
        }
      },
    );

    await t.test("bracket: publishes, advances byes and winners", async () => {
      sql("DELETE FROM rate_limits");
      const players = setUpBracketEdition();
      const admin = await login(adminCredentials);
      const draw = await request(`/api/admin/tournaments/${BRACKET}/draw`, { cookie: admin.cookie });
      assert.equal(draw.payload.draw.version, 0);
      const saved = await request(`/api/admin/tournaments/${BRACKET}/draw`, {
        method: "PUT",
        cookie: admin.cookie,
        csrf: admin.csrf,
        json: { version: 0, slots: bracketSlots(players) },
      });
      assert.equal(saved.response.status, 200, JSON.stringify(saved.payload));
      assert.equal(saved.payload.draw.version, 1);

      const published = await request(`/api/admin/tournaments/${BRACKET}/draw/publish`, {
        method: "POST",
        cookie: admin.cookie,
        csrf: admin.csrf,
      });
      assert.equal(published.response.status, 200, JSON.stringify(published.payload));
      assert.equal(published.payload.matches_created, 31);

      const { payload } = await request(`/api/admin/matches?tournament_id=${BRACKET}`, { cookie: admin.cookie });
      assert.equal(payload.matches.length, 31);
      assert.equal(payload.round_count, 5);
      assert.equal(payload.results_open, true);
      for (const match of payload.matches.filter((entry) => entry.round_number < 5)) {
        const next = payload.matches.find((entry) => entry.id === match.next_match_id);
        assert.equal(next.round_number, match.round_number + 1);
        assert.equal(next.bracket_position, Math.ceil(match.bracket_position / 2));
        assert.equal(match.next_match_slot, match.bracket_position % 2 === 1 ? "player_one" : "player_two");
      }
      assert.equal(matchAt(payload, 5, 1).next_match_id, null);

      // Matches 5-16 are decided by a bye; their players are already in round 2.
      const byeMatch = matchAt(payload, 1, 5);
      assert.equal(byeMatch.status, "complete");
      assert.equal(byeMatch.result_type, "bye");
      assert.equal(byeMatch.winner_id, players[8]);
      assert.equal(matchAt(payload, 2, 3).player_one_id, players[8]);
      assert.equal(matchAt(payload, 1, 1).status, "draft");

      const first = matchAt(payload, 1, 1);
      const won = await request(`/api/admin/matches/${first.id}/winner`, {
        method: "POST",
        cookie: admin.cookie,
        csrf: admin.csrf,
        json: { winner_id: first.player_one_id, expected_winner_id: null },
      });
      assert.equal(won.response.status, 200, JSON.stringify(won.payload));
      assert.equal(matchAt(won.payload, 1, 1).result_type, "played");
      assert.equal(matchAt(won.payload, 2, 1).player_one_id, first.player_one_id);
    });

    await t.test("bracket: a published draw is locked against re-publish, edits and capacity changes", async () => {
      const admin = await login(adminCredentials);
      const before = sql(`SELECT COUNT(*), SUM(winner_id IS NOT NULL) FROM matches WHERE tournament_id = ${BRACKET}`);
      const draw = await request(`/api/admin/tournaments/${BRACKET}/draw`, { cookie: admin.cookie });
      const republish = await request(`/api/admin/tournaments/${BRACKET}/draw/publish`, {
        method: "POST",
        cookie: admin.cookie,
        csrf: admin.csrf,
      });
      assert.equal(republish.response.status, 409);
      const edit = await request(`/api/admin/tournaments/${BRACKET}/draw`, {
        method: "PUT",
        cookie: admin.cookie,
        csrf: admin.csrf,
        json: { version: draw.payload.draw.version, slots: draw.payload.slots },
      });
      assert.equal(edit.response.status, 409);
      const capacity = await request(`/api/admin/tournaments/${BRACKET}`, {
        method: "PATCH",
        cookie: admin.cookie,
        csrf: admin.csrf,
        json: await tournamentSettings(admin, { capacity: 64 }),
      });
      assert.equal(capacity.response.status, 409, JSON.stringify(capacity.payload));
      assert.equal(
        sql(`SELECT COUNT(*), SUM(winner_id IS NOT NULL) FROM matches WHERE tournament_id = ${BRACKET}`),
        before,
      );
      assert.equal(sql(`SELECT capacity FROM tournaments WHERE id = ${BRACKET}`), "32");

      const lateDeadline = await request(`/api/admin/tournaments/${BRACKET}`, {
        method: "PATCH",
        cookie: admin.cookie,
        csrf: admin.csrf,
        json: await tournamentSettings(admin, { registration_deadline_at: "2027-09-02 10:00:00" }),
      });
      assert.equal(lateDeadline.response.status, 422);
    });

    await t.test("bracket: a stale tap is refused, a repeated tap is a no-op", async () => {
      const admin = await login(adminCredentials);
      const host = await createHost(admin, "bracket-host@matchpoint.test");
      const { payload } = await request(`/api/admin/matches?tournament_id=${BRACKET}`, { cookie: host.cookie });
      const match = matchAt(payload, 1, 2);
      const tap = (session, winnerId, expected) =>
        request(`/api/admin/matches/${match.id}/winner`, {
          method: "POST",
          cookie: session.cookie,
          csrf: session.csrf,
          json: { winner_id: winnerId, expected_winner_id: expected },
        });
      const auditCount = () =>
        sql(`SELECT COUNT(*) FROM audit_log WHERE entity_type = 'match' AND entity_id = ${match.id}`);

      assert.equal((await tap(admin, match.player_one_id, null)).response.status, 200);
      const stale = await tap(host, match.player_two_id, null);
      assert.equal(stale.response.status, 409);
      assert.equal(stale.payload.conflict, true);
      assert.equal(matchAt(stale.payload, 1, 2).winner_id, match.player_one_id);
      assert.equal(sql(`SELECT winner_id FROM matches WHERE id = ${match.id}`), String(match.player_one_id));

      const audits = auditCount();
      const repeat = await tap(host, match.player_one_id, null);
      assert.equal(repeat.response.status, 200);
      assert.equal(auditCount(), audits);

      const missing = await request(`/api/admin/matches/${match.id}/winner`, {
        method: "POST",
        cookie: host.cookie,
        csrf: host.csrf,
        json: { winner_id: match.player_two_id },
      });
      assert.equal(missing.response.status, 422);
    });

    await t.test("bracket: a correction previews and clears exactly the dependent results", async () => {
      const admin = await login(adminCredentials);
      const win = async (round, position, side = "one") => {
        const { payload } = await request(`/api/admin/matches?tournament_id=${BRACKET}`, { cookie: admin.cookie });
        const match = matchAt(payload, round, position);
        const result = await request(`/api/admin/matches/${match.id}/winner`, {
          method: "POST",
          cookie: admin.cookie,
          csrf: admin.csrf,
          json: {
            winner_id: side === "one" ? match.player_one_id : match.player_two_id,
            expected_winner_id: match.winner_id,
          },
        });
        assert.equal(result.response.status, 200, JSON.stringify(result.payload));
        return result.payload;
      };
      for (const position of [3, 4]) await win(1, position);
      await win(2, 1);
      await win(2, 2);
      let payload = await win(3, 1);
      const roundTwo = matchAt(payload, 2, 1);
      const roundThree = matchAt(payload, 3, 1);
      assert.equal(roundThree.winner_id, roundTwo.winner_id);

      const impact = await request(`/api/admin/matches/${roundTwo.id}/correction-impact`, { cookie: admin.cookie });
      assert.equal(impact.response.status, 200);
      assert.deepEqual(
        impact.payload.impact.map((entry) => [entry.round_number, entry.bracket_position, entry.clears_result]),
        [
          [3, 1, true],
          [4, 1, false],
        ],
      );

      const corrected = await request(`/api/admin/matches/${roundTwo.id}/winner`, {
        method: "POST",
        cookie: admin.cookie,
        csrf: admin.csrf,
        json: { winner_id: roundTwo.player_two_id, expected_winner_id: roundTwo.winner_id },
      });
      assert.equal(corrected.response.status, 200, JSON.stringify(corrected.payload));
      payload = corrected.payload;
      assert.equal(matchAt(payload, 2, 1).winner_id, roundTwo.player_two_id);
      assert.equal(matchAt(payload, 3, 1).winner_id, null);
      assert.equal(matchAt(payload, 3, 1).player_one_id, roundTwo.player_two_id);
      assert.equal(matchAt(payload, 4, 1).player_one_id, null);
      assert.equal(
        sql(
          `SELECT JSON_LENGTH(payload_json, '$.cleared_match_ids') FROM audit_log WHERE action = 'match.winner_corrected' AND entity_id = ${roundTwo.id}`,
        ),
        "2",
      );
    });

    await t.test("bracket: clear a result, refuse clearing a bye, record a walkover", async () => {
      const admin = await login(adminCredentials);
      let { payload } = await request(`/api/admin/matches?tournament_id=${BRACKET}`, { cookie: admin.cookie });
      const match = matchAt(payload, 1, 3);
      const cleared = await request(`/api/admin/matches/${match.id}/clear`, {
        method: "POST",
        cookie: admin.cookie,
        csrf: admin.csrf,
        json: { expected_winner_id: match.winner_id },
      });
      assert.equal(cleared.response.status, 200, JSON.stringify(cleared.payload));
      payload = cleared.payload;
      assert.equal(matchAt(payload, 1, 3).winner_id, null);
      assert.notEqual(matchAt(payload, 1, 3).status, "complete");
      assert.equal(matchAt(payload, 2, 2).player_one_id, null);
      assert.equal(matchAt(payload, 2, 2).winner_id, null);

      const bye = matchAt(payload, 1, 6);
      const byeClear = await request(`/api/admin/matches/${bye.id}/clear`, {
        method: "POST",
        cookie: admin.cookie,
        csrf: admin.csrf,
        json: { expected_winner_id: bye.winner_id },
      });
      assert.equal(byeClear.response.status, 409);

      const walkover = await request(`/api/admin/matches/${match.id}/winner`, {
        method: "POST",
        cookie: admin.cookie,
        csrf: admin.csrf,
        json: { winner_id: match.player_two_id, expected_winner_id: null, result_type: "walkover" },
      });
      assert.equal(walkover.response.status, 200, JSON.stringify(walkover.payload));
      assert.equal(matchAt(walkover.payload, 1, 3).result_type, "walkover");
      assert.equal(matchAt(walkover.payload, 2, 2).player_one_id, match.player_two_id);

      const publicPage = await request("/api/public/tournament-page");
      const publicMatch = publicPage.payload.matches.find((entry) => entry.id === match.id);
      assert.equal(publicMatch.result_type, "walkover");
      assert.equal(publicMatch.winner_side, "two");
    });

    await t.test("bracket: a player withdrawn after publish is flagged for a walkover", async () => {
      const admin = await login(adminCredentials);
      let { payload } = await request(`/api/admin/matches?tournament_id=${BRACKET}`, { cookie: admin.cookie });
      // Round 2 match 2: the walkover winner from position 6 against the winner of round 1 match 4.
      const match = matchAt(payload, 2, 2);
      const playerId = match.player_one_id;
      assert.equal(match.winner_id, null);
      const detail = await request(`/api/admin/players/${playerId}`, { cookie: admin.cookie });
      const player = detail.payload.player;
      const cancelled = await request(`/api/admin/players/${playerId}`, {
        method: "PATCH",
        cookie: admin.cookie,
        csrf: admin.csrf,
        json: { ...player, sponsor_id: null, registration_status: "cancelled" },
      });
      assert.equal(cancelled.response.status, 200, JSON.stringify(cancelled.payload));
      assert.equal(cancelled.payload.walkover_match_id, match.id);
      ({ payload } = await request(`/api/admin/matches?tournament_id=${BRACKET}`, { cookie: admin.cookie }));
      assert.equal(matchAt(payload, 2, 2).player_one_id, playerId);
      assert.equal(matchAt(payload, 2, 2).player_one_withdrawn, true);
      assert.equal(matchAt(payload, 2, 2).needs_walkover, true);
      assert.equal(matchAt(payload, 2, 3).needs_walkover, false);
    });

    await t.test("bracket: reset needs the edition name, keeps the placements and is Administrator-only", async () => {
      const admin = await login(adminCredentials);
      const host = await login({ email: "bracket-host@matchpoint.test", password: "BracketHost2027!" });
      sql(`INSERT INTO schedule_items (tournament_id, item_type, title, starts_at, duration_minutes, is_tournament_wide, is_automatic)
        VALUES (${BRACKET}, 'break', 'Automatische pauze', '2027-09-01 11:00:00', 5, 1, 1),
               (${BRACKET}, 'ceremony', 'Prijsuitreiking', '2027-09-01 18:00:00', 15, 1, 0)`);
      const results = Number(
        sql(
          `SELECT COUNT(*) FROM matches WHERE tournament_id = ${BRACKET} AND winner_id IS NOT NULL AND result_type <> 'bye'`,
        ),
      );
      const before = await request(`/api/admin/tournaments/${BRACKET}/draw`, { cookie: admin.cookie });
      assert.equal(before.payload.draw.results_count, results);
      assert.equal(before.payload.draw.tournament_name, "Bracket Test Open");

      const reset = (session, confirm) =>
        request(`/api/admin/tournaments/${BRACKET}/draw/reset`, {
          method: "POST",
          cookie: session.cookie,
          csrf: session.csrf,
          json: { confirm },
        });
      assert.equal((await reset(host, "Bracket Test Open")).response.status, 403);
      assert.equal((await reset(admin, "bracket test open")).response.status, 422);
      assert.equal(sql(`SELECT COUNT(*) FROM matches WHERE tournament_id = ${BRACKET}`), "31");

      const done = await reset(admin, "Bracket Test Open");
      assert.equal(done.response.status, 200, JSON.stringify(done.payload));
      assert.equal(done.payload.results_lost, results);
      assert.equal(done.payload.draw.status, "draft");
      assert.equal(done.payload.draw.version, before.payload.draw.version + 1);
      assert.equal(sql(`SELECT COUNT(*) FROM matches WHERE tournament_id = ${BRACKET}`), "0");
      assert.equal(
        sql(`SELECT GROUP_CONCAT(title) FROM schedule_items WHERE tournament_id = ${BRACKET}`),
        "Prijsuitreiking",
      );
      // The player who withdrew after publish (position 6) loses the position; everyone else stays.
      assert.deepEqual(done.payload.freed_positions, [6]);
      assert.equal(done.payload.slots[5].player_id, null);
      assert.equal(done.payload.slots.filter((slot) => slot.player_id !== null).length, 19);
      assert.equal(
        sql(
          `SELECT JSON_EXTRACT(payload_json, '$.results_lost') FROM audit_log WHERE action = 'draw.reset' ORDER BY id DESC LIMIT 1`,
        ),
        String(results),
      );
    });

    await t.test("bracket: concurrent draft saves conflict and a cancelled player frees the position", async () => {
      const editorA = await login(adminCredentials);
      const editorB = await login(adminCredentials);
      const loaded = await request(`/api/admin/tournaments/${BRACKET}/draw`, { cookie: editorA.cookie });
      const version = loaded.payload.draw.version;
      const slots = loaded.payload.slots.map(({ position, player_id, is_bye }) => ({ position, player_id, is_bye }));

      // A swaps positions 1 and 2; B saves from the same version and must not overwrite A.
      const swapped = slots.map((slot) =>
        slot.position === 1 ? { ...slots[1], position: 1 } : slot.position === 2 ? { ...slots[0], position: 2 } : slot,
      );
      const saveA = await request(`/api/admin/tournaments/${BRACKET}/draw`, {
        method: "PUT",
        cookie: editorA.cookie,
        csrf: editorA.csrf,
        json: { version, slots: swapped },
      });
      assert.equal(saveA.response.status, 200, JSON.stringify(saveA.payload));
      const saveB = await request(`/api/admin/tournaments/${BRACKET}/draw`, {
        method: "PUT",
        cookie: editorB.cookie,
        csrf: editorB.csrf,
        json: { version, slots },
      });
      assert.equal(saveB.response.status, 409);
      assert.equal(saveB.payload.conflict, true);
      assert.equal(saveB.payload.slots[0].player_id, slots[1].player_id);

      // Cancelling the player on position 1 frees it, and the draft can still be saved and published.
      const playerId = saveB.payload.slots[0].player_id;
      const detail = await request(`/api/admin/players/${playerId}`, { cookie: editorA.cookie });
      const cancelled = await request(`/api/admin/players/${playerId}`, {
        method: "PATCH",
        cookie: editorA.cookie,
        csrf: editorA.csrf,
        json: { ...detail.payload.player, sponsor_id: null, registration_status: "cancelled" },
      });
      assert.equal(cancelled.response.status, 200, JSON.stringify(cancelled.payload));
      assert.equal(cancelled.payload.freed_draw_position, 1);
      const fresh = await request(`/api/admin/tournaments/${BRACKET}/draw`, { cookie: editorA.cookie });
      assert.equal(fresh.payload.slots[0].player_id, null);
      assert.equal(fresh.payload.slots[0].is_bye, false);

      // Freed positions 1 and 6 both face a placed player, so a bye is valid there.
      const repaired = fresh.payload.slots.map(({ position, player_id, is_bye }) => ({
        position,
        player_id,
        is_bye: is_bye || player_id === null,
      }));
      const resaved = await request(`/api/admin/tournaments/${BRACKET}/draw`, {
        method: "PUT",
        cookie: editorA.cookie,
        csrf: editorA.csrf,
        json: { version: fresh.payload.draw.version, slots: repaired },
      });
      assert.equal(resaved.response.status, 200, JSON.stringify(resaved.payload));
      const republished = await request(`/api/admin/tournaments/${BRACKET}/draw/publish`, {
        method: "POST",
        cookie: editorA.cookie,
        csrf: editorA.csrf,
      });
      assert.equal(republished.response.status, 200, JSON.stringify(republished.payload));
    });

    await t.test("bracket: capacity cannot drop below confirmed players, results close with the edition", async () => {
      const admin = await login(adminCredentials);
      const { payload } = await request(`/api/admin/matches?tournament_id=${BRACKET}`, { cookie: admin.cookie });
      const open = payload.matches.find((match) => match.round_number === 1 && match.status !== "complete");

      sql(`UPDATE tournaments SET status = 'archived' WHERE id = ${BRACKET}`);
      const archived = await request(`/api/admin/matches/${open.id}/winner`, {
        method: "POST",
        cookie: admin.cookie,
        csrf: admin.csrf,
        json: { winner_id: open.player_one_id, expected_winner_id: null },
      });
      assert.equal(archived.response.status, 409);
      assert.equal(archived.payload.results_open, false);
      assert.equal(sql(`SELECT winner_id IS NULL FROM matches WHERE id = ${open.id}`), "1");
      sql(`UPDATE tournaments SET status = 'live' WHERE id = ${BRACKET}`);

      // Back to a draft draw with 33 confirmed players: 32 is too small.
      await request(`/api/admin/tournaments/${BRACKET}/draw/reset`, {
        method: "POST",
        cookie: admin.cookie,
        csrf: admin.csrf,
        json: { confirm: "Bracket Test Open" },
      });
      sql(`INSERT INTO players (tournament_id, name, email, phone, date_of_birth, age_verified_at, entrance_song_query, registration_status, privacy_version, privacy_accepted_at, terms_version, terms_accepted_at)
        WITH RECURSIVE seq (n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM seq WHERE n < 15)
        SELECT ${BRACKET}, CONCAT('Extra ', n), CONCAT('extra', n, '@matchpoint.test'), '+31600000000', '1990-01-01', NOW(), 'x', 'confirmed', 'v', NOW(), 'v', NOW() FROM seq`);
      const confirmed = Number(
        sql(`SELECT COUNT(*) FROM players WHERE tournament_id = ${BRACKET} AND registration_status = 'confirmed'`),
      );
      assert.ok(confirmed > 32);
      const grow = await request(`/api/admin/tournaments/${BRACKET}`, {
        method: "PATCH",
        cookie: admin.cookie,
        csrf: admin.csrf,
        json: await tournamentSettings(admin, { capacity: 64 }),
      });
      assert.equal(grow.response.status, 200, JSON.stringify(grow.payload));
      const shrink = await request(`/api/admin/tournaments/${BRACKET}`, {
        method: "PATCH",
        cookie: admin.cookie,
        csrf: admin.csrf,
        json: await tournamentSettings(admin, { capacity: 32 }),
      });
      assert.equal(shrink.response.status, 422);
      assert.equal(sql(`SELECT capacity FROM tournaments WHERE id = ${BRACKET}`), "64");
    });

    await t.test("requires CSRF for logout and revokes the session", async () => {
      const admin = await login(adminCredentials);
      const noCsrf = await request("/api/auth/logout", { method: "POST", cookie: admin.cookie });
      assert.equal(noCsrf.response.status, 403, JSON.stringify(noCsrf.payload));
      assert.equal(
        (await request("/api/auth/logout", { method: "POST", cookie: admin.cookie, csrf: admin.csrf })).response.status,
        200,
      );
      assert.equal((await request("/api/auth/me", { cookie: admin.cookie })).response.status, 401);
    });
  }
});
