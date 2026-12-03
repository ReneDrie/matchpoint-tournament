import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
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

/** Runs the mail worker once, as cron would; it prints one summary line. */
function sendMail(...args) {
  return php("api-test", "php", "bin/send-mail.php", ...args);
}

/** Every email the worker sent. Requests only queue mail, so this first runs the worker. */
function outbox() {
  sendMail();
  return compose("exec", "-T", "api-test", "sh", "-c", "cat /tmp/matchpoint-mail-outbox.jsonl 2>/dev/null || true")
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
  const token = linkToken(lastMail("staff_invitation", email));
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

async function request(path, { method = "GET", cookie, csrf, json, form, headers: extraHeaders = {} } = {}) {
  const headers = { ...extraHeaders };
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
  const response = await fetchWithReconnect(`${apiUrl}${path}`, { method, headers, body, redirect: "manual" });
  const payload = await response.json();
  return { response, payload };
}

/**
 * fetch, retried once when a kept-alive connection was closed by Apache at the moment it was
 * reused ("other side closed"). The request never reached the API in that case, so a retry is
 * safe; it happens after tests that spend seconds outside HTTP (docker exec).
 */
async function fetchWithReconnect(url, options) {
  try {
    return await fetch(url, options);
  } catch (error) {
    if (error?.cause?.code !== "UND_ERR_SOCKET") throw error;
    return fetch(url, options);
  }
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
      assert.equal(invitation.payload.email_status, "queued");
      assert.equal(invitation.payload.accept_url, undefined);
      const token = linkToken(lastMail("staff_invitation", "integration-host@matchpoint.test"));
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

    await t.test("waitlist: an invitation reserves the freed seat for the invitee until they register", async () => {
      sql("DELETE FROM rate_limits");
      const admin = await login(adminCredentials);
      const email = "invitee@matchpoint.test";
      await fillEditionOne(0);
      try {
        const joined = await request("/api/waitlist", { method: "POST", json: { name: "Invited Player", email } });
        assert.equal(joined.response.status, 202);
        const entryId = sql(`SELECT id FROM waitlist_entries WHERE email = '${email}'`);
        const invite = () =>
          request(`/api/admin/waitlist/${entryId}/invite`, { method: "POST", cookie: admin.cookie, csrf: admin.csrf });

        // No free seat yet: nothing to reserve.
        assert.equal((await invite()).response.status, 409);

        emptyEditionOne();
        await fillEditionOne(1);
        const invited = await invite();
        assert.equal(invited.response.status, 200, JSON.stringify(invited.payload));
        const token = linkToken(lastMail("waitlist_invitation", email), "uitnodiging");
        assert.equal(token?.length, 64);

        // The freed seat is held for the invitee: the public cannot take it.
        assert.equal((await request("/api/public/tournament")).payload.tournament.public_spots_available, 0);
        const stranger = await register("stranger@matchpoint.test");
        assert.notEqual(stranger.response.status, 201, JSON.stringify(stranger.payload));

        const check = await request(`/api/waitlist/invitation?token=${token}`);
        assert.equal(check.response.status, 200);
        assert.equal(check.payload.invitation.email, email);
        const wrongEmail = await register("someone-else@matchpoint.test", { invitation_token: token });
        assert.equal(wrongEmail.response.status, 410);

        const registered = await register(email, { name: "Invited Player", invitation_token: token });
        assert.equal(registered.response.status, 201, JSON.stringify(registered.payload));
        assert.match(registered.payload.checkout_url, /payment_id=/);
        assert.equal(sql(`SELECT status FROM waitlist_entries WHERE id = ${entryId}`), "registered");
        assert.equal((await request(`/api/waitlist/invitation?token=${token}`)).response.status, 410);
      } finally {
        sql(
          `DELETE FROM payments WHERE player_id IN (SELECT id FROM players WHERE email IN ('${email}', 'stranger@matchpoint.test'))`,
        );
        sql(`DELETE FROM players WHERE email IN ('${email}', 'stranger@matchpoint.test')`);
        sql(`DELETE FROM waitlist_entries WHERE email = '${email}'`);
        emptyEditionOne();
      }
    });

    // ---------- CRM consistency (edition 1, before the bracket edition becomes the public one) ----------
    const staffPlayer = (email, overrides = {}) => ({
      name: "Staff Added",
      email,
      phone: "+31611111111",
      date_of_birth: "1990-01-01",
      entrance_song_query: "Queen - Don't Stop Me Now",
      knltb_number: "12345678",
      ...overrides,
    });
    const asAdmin = async () => {
      sql("DELETE FROM rate_limits");
      const admin = await login(adminCredentials);
      return (path, method, json) => request(path, { method, cookie: admin.cookie, csrf: admin.csrf, json });
    };
    const playerId = (email) => Number(sql(`SELECT id FROM players WHERE email = '${email}' ORDER BY id DESC LIMIT 1`));

    await t.test(
      "crm: manual add and reactivation use the public seat rule; staff-added players accept nothing",
      async () => {
        const admin = await asAdmin();
        await fillEditionOne(1);
        try {
          // The last seat is held by a live checkout: a regular staff add is refused.
          const holder = await register("seat-holder@matchpoint.test");
          assert.equal(holder.response.status, 201);
          const refused = await admin("/api/admin/players", "POST", staffPlayer("manual-one@matchpoint.test"));
          assert.equal(refused.response.status, 409, JSON.stringify(refused.payload));

          // The checkout lapses: the seat is free for the staff add.
          sql(
            "UPDATE players SET payment_reservation_expires_at = UTC_TIMESTAMP() - INTERVAL 1 MINUTE WHERE email = 'seat-holder@matchpoint.test'",
          );
          const added = await admin("/api/admin/players", "POST", staffPlayer("manual-one@matchpoint.test"));
          assert.equal(added.response.status, 201, JSON.stringify(added.payload));
          assert.equal(
            sql(
              "SELECT CONCAT(COALESCE(privacy_accepted_at, 'none'), '|', COALESCE(terms_accepted_at, 'none'), '|', added_by_staff_at IS NOT NULL, '|', added_by_user_id IS NOT NULL) FROM players WHERE email = 'manual-one@matchpoint.test'",
            ),
            "none|none|1|1",
          );
          const notice = lastMail("staff_added_notice", "manual-one@matchpoint.test");
          assert.match(notice.html, /privacyverklaring/);
          assert.match(notice.html, /toernooivoorwaarden/);
          assert.ok(linkToken(notice), "manage link in the notice");
          const detail = await admin(`/api/admin/players/${playerId("manual-one@matchpoint.test")}`, "GET");
          assert.equal(detail.payload.player.privacy_accepted_at, null);
          assert.ok(detail.payload.player.added_by_staff_at);

          // Cancel, let someone else take the seat, then reactivation is refused until a seat frees up.
          const id = playerId("manual-one@matchpoint.test");
          const body = (status) => ({ ...staffPlayer("manual-one@matchpoint.test"), registration_status: status });
          assert.equal((await admin(`/api/admin/players/${id}`, "PATCH", body("cancelled"))).response.status, 200);
          assert.equal((await register("seat-taker@matchpoint.test")).response.status, 201);
          const reactivate = await admin(`/api/admin/players/${id}`, "PATCH", body("confirmed"));
          assert.equal(reactivate.response.status, 409, JSON.stringify(reactivate.payload));
          assert.equal(sql(`SELECT registration_status FROM players WHERE id = ${id}`), "cancelled");
          sql(
            "UPDATE players SET payment_reservation_expires_at = UTC_TIMESTAMP() - INTERVAL 1 MINUTE WHERE email = 'seat-taker@matchpoint.test'",
          );
          assert.equal((await admin(`/api/admin/players/${id}`, "PATCH", body("confirmed"))).response.status, 200);
        } finally {
          sql(
            "DELETE FROM payments WHERE player_id IN (SELECT id FROM players WHERE email IN ('seat-holder@matchpoint.test', 'seat-taker@matchpoint.test'))",
          );
          sql(
            "DELETE FROM players WHERE email IN ('seat-holder@matchpoint.test', 'seat-taker@matchpoint.test', 'manual-one@matchpoint.test')",
          );
          emptyEditionOne();
        }
      },
    );

    await t.test("crm: sponsor limits only on (re)linking, allowances cannot drop below assigned players", async () => {
      const admin = await asAdmin();
      sql(
        "INSERT INTO sponsor_tiers (tournament_id, name, cost_cents, included_players) VALUES (1, 'CRM Package', 50000, 2)",
      );
      const tierId = Number(sql("SELECT id FROM sponsor_tiers WHERE name = 'CRM Package'"));
      const created = await admin("/api/admin/sponsors", "POST", {
        tournament_id: 1,
        name: "CRM Sponsor",
        tier_id: tierId,
        invoice_amount_cents: 40000,
        website_url: "https://crm.example.nl",
      });
      assert.equal(created.response.status, 201, JSON.stringify(created.payload));
      const sponsorId = created.payload.sponsor_id;
      try {
        for (const email of ["sponsored-a@matchpoint.test", "sponsored-b@matchpoint.test"]) {
          const added = await admin("/api/admin/players", "POST", staffPlayer(email, { sponsor_id: sponsorId }));
          assert.equal(added.response.status, 201, JSON.stringify(added.payload));
        }
        // Package full: a third sponsor player is refused.
        assert.equal(
          (
            await admin(
              "/api/admin/players",
              "POST",
              staffPlayer("sponsored-c@matchpoint.test", { sponsor_id: sponsorId }),
            )
          ).response.status,
          409,
        );

        // Invoice amount per sponsor, package price unchanged.
        const list = await admin("/api/admin/sponsors?tournament_id=1", "GET");
        const listed = list.payload.sponsors.find((entry) => entry.id === sponsorId);
        assert.equal(Number(listed.invoice_cents), 40000);
        assert.equal(Number(listed.package_cost_cents), 50000);

        // Lowering the package or the override below 2 assigned players is a 409 naming the sponsor.
        const lowerPackage = await admin(`/api/admin/sponsor-tiers/${tierId}`, "PATCH", {
          name: "CRM Package",
          cost_cents: 50000,
          included_players: 1,
        });
        assert.equal(lowerPackage.response.status, 409);
        assert.deepEqual(lowerPackage.payload.sponsors, ["CRM Sponsor"]);
        const sponsorBody = { name: "CRM Sponsor", tier_id: tierId, website_url: "https://crm.example.nl" };
        const lowerOverride = await admin(`/api/admin/sponsors/${sponsorId}`, "PATCH", {
          ...sponsorBody,
          player_limit_override: 1,
        });
        assert.equal(lowerOverride.response.status, 409);
        assert.match(lowerOverride.payload.error, /CRM Sponsor/);

        // Website must be http(s).
        const script = await admin(`/api/admin/sponsors/${sponsorId}`, "PATCH", {
          ...sponsorBody,
          website_url: "javascript:alert(1)",
        });
        assert.equal(script.response.status, 422);

        // A deactivated sponsor's players can still be edited and cancelled.
        assert.equal(
          (await admin(`/api/admin/sponsors/${sponsorId}`, "PATCH", { ...sponsorBody, is_active: false })).response
            .status,
          200,
        );
        const a = playerId("sponsored-a@matchpoint.test");
        const edit = await admin(`/api/admin/players/${a}`, "PATCH", {
          ...staffPlayer("sponsored-a@matchpoint.test", { phone: "+31699999999" }),
          sponsor_id: sponsorId,
          registration_status: "confirmed",
        });
        assert.equal(edit.response.status, 200, JSON.stringify(edit.payload));
        const cancel = await admin(`/api/admin/players/${a}`, "PATCH", {
          ...staffPlayer("sponsored-a@matchpoint.test"),
          sponsor_id: sponsorId,
          registration_status: "cancelled",
        });
        assert.equal(cancel.response.status, 200, JSON.stringify(cancel.payload));

        // Delete: refused while players are linked.
        assert.equal((await admin(`/api/admin/sponsors/${sponsorId}`, "DELETE")).response.status, 409);
      } finally {
        sql("DELETE FROM players WHERE email LIKE 'sponsored-%@matchpoint.test'");
      }
      // Without players: delete removes the sponsor, its slides and its logo.
      sql(
        `INSERT INTO presentation_slides (tournament_id, type, title, sponsor_id, duration_seconds, sort_order, is_active) VALUES (1, 'sponsor', 'CRM slide', ${sponsorId}, 10, 50, 1)`,
      );
      sql(`UPDATE sponsors SET logo_path = '/uploads/sponsors/crm-logo.svg' WHERE id = ${sponsorId}`);
      compose("exec", "-T", "api-test", "sh", "-c", "printf x > public/uploads/sponsors/crm-logo.svg");
      const deleted = await admin(`/api/admin/sponsors/${sponsorId}`, "DELETE");
      assert.equal(deleted.response.status, 200, JSON.stringify(deleted.payload));
      assert.equal(deleted.payload.slides_removed, 1);
      assert.equal(sql(`SELECT COUNT(*) FROM sponsors WHERE id = ${sponsorId}`), "0");
      assert.equal(sql("SELECT COUNT(*) FROM presentation_slides WHERE title = 'CRM slide'"), "0");
      assert.doesNotMatch(compose("exec", "-T", "api-test", "ls", "public/uploads/sponsors"), /crm-logo/);
      sql(`DELETE FROM sponsor_tiers WHERE id = ${tierId}`);
    });

    await t.test("crm: only confirmed players check in, and the entry carries its edition", async () => {
      const admin = await asAdmin();
      assert.equal(
        (await admin("/api/admin/players", "POST", staffPlayer("checkin@matchpoint.test"))).response.status,
        201,
      );
      const id = playerId("checkin@matchpoint.test");
      try {
        const checkedIn = await admin(`/api/admin/players/${id}/check-in`, "PATCH", { checked_in: true });
        assert.equal(checkedIn.response.status, 200);
        const audit = await admin("/api/admin/audit-log?action=player.checked_in&tournament_id=1", "GET");
        assert.ok(audit.payload.entries.some((entry) => entry.entity_id === id));
        assert.equal(
          (await admin(`/api/admin/players/${id}/check-in`, "PATCH", { checked_in: false })).response.status,
          200,
        );

        sql(`UPDATE players SET registration_status = 'cancelled' WHERE id = ${id}`);
        const refused = await admin(`/api/admin/players/${id}/check-in`, "PATCH", { checked_in: true });
        assert.equal(refused.response.status, 409);
        assert.equal(sql(`SELECT COALESCE(checked_in_at, 'none') FROM players WHERE id = ${id}`), "none");
      } finally {
        sql(`DELETE FROM players WHERE id = ${id}`);
      }
    });

    await t.test("crm: a broadcast reaches exactly the previewed, still active players", async () => {
      const admin = await asAdmin();
      for (const email of ["mail-active@matchpoint.test", "mail-cancelled@matchpoint.test"]) {
        assert.equal((await admin("/api/admin/players", "POST", staffPlayer(email))).response.status, 201);
      }
      sql("UPDATE players SET registration_status = 'cancelled' WHERE email = 'mail-cancelled@matchpoint.test'");
      const ids = [playerId("mail-active@matchpoint.test"), playerId("mail-cancelled@matchpoint.test")];
      const message = {
        tournament_id: 1,
        subject: "Selectietest",
        body: "Hallo {naam}",
        filter: "confirmed",
        player_ids: ids,
      };
      try {
        const preview = await admin("/api/admin/emails/broadcast", "POST", { ...message, preview: true });
        assert.equal(preview.response.status, 200);
        assert.deepEqual(preview.payload, { recipients: 1, preview: true });
        const sent = await admin("/api/admin/emails/broadcast", "POST", message);
        assert.equal(sent.payload.recipients, 1);
        const mails = outbox().filter((mail) => mail.message_type === "broadcast" && mail.subject === "Selectietest");
        assert.deepEqual(
          mails.map((mail) => mail.recipient),
          ["mail-active@matchpoint.test"],
        );
      } finally {
        sql("DELETE FROM players WHERE email IN ('mail-active@matchpoint.test', 'mail-cancelled@matchpoint.test')");
      }
    });

    await t.test(
      "crm: the no-membership declaration is stored and honoured in every edit path; new song text clears the link",
      async () => {
        const admin = await asAdmin();
        // Registration: only one strength is not enough; the declaration is.
        const half = await register("half-rating@matchpoint.test", {
          knltb_number: "",
          singles_rating: "7",
          doubles_rating: "",
        });
        assert.equal(half.response.status, 422);
        const member = await register("no-member@matchpoint.test", {
          knltb_number: "",
          no_tennis_association_membership: true,
        });
        assert.equal(member.response.status, 201, JSON.stringify(member.payload));
        assert.equal(
          sql("SELECT no_association_membership FROM players WHERE email = 'no-member@matchpoint.test'"),
          "1",
        );
        const id = playerId("no-member@matchpoint.test");
        try {
          // Staff change the phone number without knowing a KNLTB number or strengths.
          const edit = await admin(`/api/admin/players/${id}`, "PATCH", {
            ...staffPlayer("no-member@matchpoint.test", { knltb_number: "", phone: "+31688888888" }),
            registration_status: "payment_pending",
          });
          assert.equal(edit.response.status, 200, JSON.stringify(edit.payload));

          // Staff add with the declaration; then self-service via the link in the notice.
          const added = await admin(
            "/api/admin/players",
            "POST",
            staffPlayer("self-service-song@matchpoint.test", {
              knltb_number: "",
              no_tennis_association_membership: true,
            }),
          );
          assert.equal(added.response.status, 201, JSON.stringify(added.payload));
          sql(
            "UPDATE players SET entrance_song_url = 'https://open.spotify.com/track/0123456789abcdefghijkl' WHERE email = 'self-service-song@matchpoint.test'",
          );
          const token = linkToken(lastMail("staff_added_notice", "self-service-song@matchpoint.test"));
          const me = await request(`/api/players/me?token=${token}`);
          assert.equal(me.payload.player.no_tennis_association_membership, true);
          const saved = await request("/api/players/me", {
            method: "PATCH",
            json: {
              token,
              name: "Staff Added",
              phone: "+31611111111",
              date_of_birth: "1990-01-01",
              knltb_number: "",
              singles_rating: "",
              doubles_rating: "",
              entrance_song_query: "A completely different song",
            },
          });
          assert.equal(saved.response.status, 200, JSON.stringify(saved.payload));
          assert.equal(
            sql(
              "SELECT CONCAT(entrance_song_query, '|', COALESCE(entrance_song_url, 'none')) FROM players WHERE email = 'self-service-song@matchpoint.test'",
            ),
            "A completely different song|none",
          );
        } finally {
          sql(
            "DELETE FROM payments WHERE player_id IN (SELECT id FROM players WHERE email IN ('no-member@matchpoint.test', 'half-rating@matchpoint.test'))",
          );
          sql(
            "DELETE FROM players WHERE email IN ('no-member@matchpoint.test', 'half-rating@matchpoint.test', 'self-service-song@matchpoint.test')",
          );
        }
      },
    );

    await t.test(
      "crm: the overview shows real progress, upcoming matches and the latest registrations, names only",
      async () => {
        const admin = await asAdmin();
        assert.equal(
          (await admin("/api/admin/players", "POST", staffPlayer("overview-old@matchpoint.test"))).response.status,
          201,
        );
        assert.equal(
          (
            await admin(
              "/api/admin/players",
              "POST",
              staffPlayer("overview-new@matchpoint.test", { name: "Newest Player" }),
            )
          ).response.status,
          201,
        );
        sql(
          "UPDATE players SET created_at = created_at - INTERVAL 1 HOUR WHERE email = 'overview-old@matchpoint.test'",
        );
        sql(`INSERT INTO matches (tournament_id, round_number, bracket_position, status, scheduled_at, result_type) VALUES
        (1, 1, 1, 'complete', '2027-06-26 09:00:00', 'played'),
        (1, 1, 2, 'complete', '2027-06-26 09:00:00', 'bye'),
        (1, 1, 3, 'scheduled', '2027-06-26 09:30:00', NULL),
        (1, 2, 1, 'draft', NULL, NULL)`);
        try {
          const host = await createHost(await login(adminCredentials), "overview-host@matchpoint.test");
          const overview = await request("/api/admin/overview?tournament_id=1", { cookie: host.cookie });
          assert.equal(overview.response.status, 200);
          // The bye is not a played match: 1 of 3 real matches, current round 1 of 2.
          assert.deepEqual(overview.payload.matches, { total: 3, completed: 1, round_count: 2, current_round: 1 });
          assert.equal(overview.payload.upcoming.length, 1);
          assert.equal(overview.payload.upcoming[0].bracket_position, 3);
          assert.equal(overview.payload.latest_registrations[0].name, "Newest Player");
          for (const entry of overview.payload.latest_registrations) {
            assert.deepEqual(Object.keys(entry).sort(), [
              "created_at",
              "id",
              "name",
              "player_number",
              "registration_status",
            ]);
          }
        } finally {
          sql("DELETE FROM matches WHERE tournament_id = 1");
          sql("DELETE FROM players WHERE email IN ('overview-old@matchpoint.test', 'overview-new@matchpoint.test')");
        }
      },
    );

    await t.test("crm: migration 014 backfills the declaration and corrects staff-added consent", async () => {
      sqlRoot(
        "CREATE DATABASE matchpoint_backfill CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci; GRANT ALL ON matchpoint_backfill.* TO 'matchpoint_test'@'%'",
      );
      const db = ["-e", "DB_DATABASE=matchpoint_backfill", "api-test", "php"];
      assert.equal(php(...db, "bin/migrate.php").status, 0);
      // Back to the state before 014, with data from that time.
      sqlRoot(`USE matchpoint_backfill;
        DELETE FROM schema_migrations WHERE version = '014_crm_consistency';
        ALTER TABLE players DROP FOREIGN KEY players_added_by_fk;
        ALTER TABLE players DROP COLUMN added_by_user_id, DROP COLUMN added_by_staff_at, DROP COLUMN no_association_membership;
        ALTER TABLE sponsors DROP COLUMN invoice_amount_cents;
        INSERT INTO users (id, name, email, password_hash, role) VALUES (90, 'Old Admin', 'old-admin@matchpoint.test', 'x', 'administrator');
        INSERT INTO players (id, tournament_id, name, email, phone, date_of_birth, age_verified_at, knltb_number, singles_rating, doubles_rating, entrance_song_query, registration_status, privacy_version, privacy_accepted_at, terms_version, terms_accepted_at) VALUES
          (901, 1, 'Non Member', 'nm@matchpoint.test', '+31600000000', '1990-01-01', NOW(), NULL, NULL, NULL, 'x', 'confirmed', 'v', NOW(), 'v', NOW()),
          (902, 1, 'Member', 'm@matchpoint.test', '+31600000000', '1990-01-01', NOW(), '12345678', NULL, NULL, 'x', 'confirmed', 'v', NOW(), 'v', NOW()),
          (903, 1, 'Staff Added', 'sa@matchpoint.test', '+31600000000', '1990-01-01', NOW(), NULL, '7', '7', 'x', 'confirmed', 'v', NOW(), 'v', NOW());
        INSERT INTO audit_log (tournament_id, user_id, action, entity_type, entity_id, created_at) VALUES (1, 90, 'player.created_manually', 'player', 903, '2026-11-01 10:00:00');`);
      const applied = php(...db, "bin/migrate.php");
      assert.equal(applied.status, 0, applied.output);
      assert.match(applied.output, /toegepast\s+014_crm_consistency/);
      const rows =
        sqlRoot(`SELECT CONCAT(id, ':', no_association_membership, ':', COALESCE(privacy_accepted_at, 'none'), ':', COALESCE(added_by_user_id, 'none'), ':', COALESCE(added_by_staff_at, 'none'))
        FROM matchpoint_backfill.players WHERE id IN (901, 902, 903) ORDER BY id`).split("\n");
      assert.match(rows[0], /^901:1:\d{4}-/);
      assert.match(rows[1], /^902:0:\d{4}-/);
      assert.equal(rows[2], "903:0:none:90:2026-11-01 10:00:00");
      sqlRoot("DROP DATABASE matchpoint_backfill");
    });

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

    // ---------- event-day displays (edition 4, the newest live edition while these tests run) ----------
    const DISPLAY = 4;
    const PERSONAL_KEYS = ["email", "phone", "date_of_birth", "knltb_number", "recipient_email", "contact_email"];
    const personalKeys = (value, path = "") =>
      value && typeof value === "object"
        ? Object.entries(value).flatMap(([key, child]) => [
            ...(PERSONAL_KEYS.includes(key) ? [`${path}${key}`] : []),
            ...personalKeys(child, `${path}${key}.`),
          ])
        : [];

    await t.test("public feeds: one edition rule, ETag/304 and no personal data", async () => {
      // A live 2028 edition with a published draw, a completed 2026 edition and the editions above.
      sql(`INSERT INTO tournaments (id, name, slug, status, starts_at, registration_deadline_at, venue_name, venue_address, capacity)
        VALUES (3, 'Matchpoint 2026', 'matchpoint-2026', 'completed', '2026-06-20 10:00:00', '2026-06-10 10:00:00', 'TVA Arkel', 'Hoefpad 5', 32),
               (${DISPLAY}, 'Display Open 2028', 'display-open-2028', 'live', '2028-06-20 10:00:00', '2028-06-10 10:00:00', 'TVA Arkel', 'Hoefpad 5', 32)`);
      sql(`INSERT INTO players (tournament_id, name, email, phone, date_of_birth, age_verified_at, knltb_number, entrance_song_query, registration_status, privacy_version, privacy_accepted_at, terms_version, terms_accepted_at)
        VALUES (${DISPLAY}, 'Display One', 'display1@matchpoint.test', '+31600000001', '1990-01-01', NOW(), '11111111', 'x', 'confirmed', 'v', NOW(), 'v', NOW()),
               (${DISPLAY}, 'Display Two', 'display2@matchpoint.test', '+31600000002', '1990-01-01', NOW(), '22222222', 'x', 'confirmed', 'v', NOW(), 'v', NOW())`);
      sql(
        `INSERT INTO draws (tournament_id, status, bracket_size, published_at) VALUES (${DISPLAY}, 'published', 32, NOW())`,
      );
      sql(`INSERT INTO matches (tournament_id, round_number, bracket_position, player_one_id, player_two_id, status, scheduled_at)
        SELECT ${DISPLAY}, 1, 1, MIN(id), MAX(id), 'scheduled', '2028-06-20 10:00:00' FROM players WHERE tournament_id = ${DISPLAY}`);
      const expected = DISPLAY;
      const tournament = await request("/api/public/tournament");
      const live = await request("/api/public/live");
      const page = await request("/api/public/tournament-page");
      assert.equal(tournament.payload.tournament.id, expected);
      assert.equal(live.payload.tournament.id, expected);
      assert.equal(page.payload.tournament.id, expected);

      // Neither feed carries personal data, also with players, matches and a published draw.
      assert.ok(page.payload.matches.length > 0, "edition has matches");
      assert.deepEqual(personalKeys(live.payload), []);
      assert.deepEqual(personalKeys(page.payload), []);
      assert.deepEqual(personalKeys(tournament.payload), []);

      // ETag: unchanged data gives 304 without a body; a change gives new data.
      const sizes = {};
      for (const feed of ["/api/public/live", "/api/public/tournament-page"]) {
        const first = await fetch(`${apiUrl}${feed}`);
        const body = await first.text();
        const etag = first.headers.get("etag");
        assert.match(etag ?? "", /^"[0-9a-f]{32}"$/);
        assert.equal(first.headers.get("cache-control"), "no-cache");
        const again = await fetch(`${apiUrl}${feed}`, { headers: { "If-None-Match": etag } });
        assert.equal(again.status, 304);
        assert.equal((await again.text()).length, 0);
        const otherTag = await fetch(`${apiUrl}${feed}`, { headers: { "If-None-Match": '"stale"' } });
        assert.equal(otherTag.status, 200);
        await otherTag.text();
        sizes[feed] = Buffer.byteLength(body);
      }
      console.log(`public feed sizes (200 vs 304 = 0 bytes): ${JSON.stringify(sizes)}`);

      // Hidden in the feed: nothing changes, so the ETag stays the same; a new slide changes it.
      const before = (await fetch(`${apiUrl}/api/public/live`)).headers.get("etag");
      sql(
        `INSERT INTO presentation_slides (tournament_id, type, title, duration_seconds, sort_order, is_active) VALUES (${expected}, 'custom', 'ETag check', 10, 99, 1)`,
      );
      const after = await fetch(`${apiUrl}/api/public/live`, { headers: { "If-None-Match": before } });
      assert.equal(after.status, 200);
      assert.notEqual(after.headers.get("etag"), before);
      await after.text();
      sql("DELETE FROM presentation_slides WHERE title = 'ETag check'");
      sql("DELETE FROM tournaments WHERE id = 3");
      // Edition ${DISPLAY} stays for the slide tests below and is removed after them.
    });

    await t.test("slides: default duration, partial updates, valid sponsors, inactive sponsors hidden", async () => {
      sql("DELETE FROM rate_limits");
      const admin = await login(adminCredentials);
      const edition = Number((await request("/api/public/live")).payload.tournament.id);
      assert.equal(edition, DISPLAY);
      const otherEdition = 1;
      sql(`UPDATE tournaments SET default_slide_seconds = 15 WHERE id = ${edition}`);
      const slidesUrl = `/api/admin/tournaments/${edition}/slides`;
      const write = (path, method, json) => request(path, { method, cookie: admin.cookie, csrf: admin.csrf, json });

      const created = await write(slidesUrl, "POST", { type: "custom", title: "Welkom" });
      assert.equal(created.response.status, 201);
      const slide = created.payload.slides.find((entry) => entry.title === "Welkom");
      assert.equal(slide.duration_seconds, 15);
      assert.equal(slide.is_active, true);

      const patched = await write(`/api/admin/slides/${slide.id}`, "PATCH", { duration_seconds: 20 });
      assert.equal(patched.response.status, 200);
      const afterPatch = patched.payload.slides.find((entry) => entry.id === slide.id);
      assert.equal(afterPatch.duration_seconds, 20);
      assert.equal(afterPatch.title, "Welkom");
      assert.equal(afterPatch.is_active, true);
      const toggled = await write(`/api/admin/slides/${slide.id}`, "PATCH", { is_active: false });
      const afterToggle = toggled.payload.slides.find((entry) => entry.id === slide.id);
      assert.equal(afterToggle.is_active, false);
      assert.equal(afterToggle.duration_seconds, 20);

      // Sponsor slides: only an active sponsor of the same edition.
      sql(
        `INSERT INTO sponsors (tournament_id, tier_id, name) SELECT ${otherEdition}, MIN(id), 'Other Edition Sponsor' FROM sponsor_tiers WHERE tournament_id = 1`,
      );
      sql(`INSERT INTO sponsor_tiers (tournament_id, name) VALUES (${edition}, 'Slide Tier')`);
      sql(
        `INSERT INTO sponsors (tournament_id, tier_id, name) SELECT ${edition}, id, 'Slide Sponsor' FROM sponsor_tiers WHERE tournament_id = ${edition} AND name = 'Slide Tier'`,
      );
      const otherSponsor = sql("SELECT id FROM sponsors WHERE name = 'Other Edition Sponsor'");
      const ownSponsor = sql("SELECT id FROM sponsors WHERE name = 'Slide Sponsor'");
      const wrong = await write(slidesUrl, "POST", { type: "sponsor", sponsor_id: Number(otherSponsor) });
      assert.equal(wrong.response.status, 422);
      const sponsorSlide = await write(slidesUrl, "POST", {
        type: "sponsor",
        sponsor_id: Number(ownSponsor),
        title: "Dank aan",
      });
      assert.equal(sponsorSlide.response.status, 201);
      const sponsorSlideId = sponsorSlide.payload.slides.find((entry) => entry.type === "sponsor").id;
      const wrongPatch = await write(`/api/admin/slides/${sponsorSlideId}`, "PATCH", {
        sponsor_id: Number(otherSponsor),
      });
      assert.equal(wrongPatch.response.status, 422);

      const liveIds = async () => (await request("/api/public/live")).payload.slides.map((entry) => entry.id);
      assert.ok((await liveIds()).includes(sponsorSlideId));
      sql(`UPDATE sponsors SET is_active = 0 WHERE id = ${ownSponsor}`);
      assert.equal((await liveIds()).includes(sponsorSlideId), false);

      // A Host cannot change slides.
      const host = await login({ email: "lifecycle-host@matchpoint.test", password: "BracketHost2027!" }).catch(
        () => null,
      );
      if (host) {
        const denied = await request(`/api/admin/slides/${slide.id}`, {
          method: "PATCH",
          cookie: host.cookie,
          csrf: host.csrf,
          json: { duration_seconds: 5 },
        });
        assert.equal(denied.response.status, 403);
      }

      sql(`DELETE FROM presentation_slides WHERE tournament_id = ${edition}`);
      sql("DELETE FROM sponsors WHERE name IN ('Other Edition Sponsor', 'Slide Sponsor')");
      sql("DELETE FROM sponsor_tiers WHERE name = 'Slide Tier'");
    });

    await t.test("slide images: 8 MB is accepted, 12 MB is refused with 413 naming the 10 MB limit", async () => {
      sql("DELETE FROM rate_limits");
      const admin = await login(adminCredentials);
      const edition = Number((await request("/api/public/live")).payload.tournament.id);
      // A 1x1 JPEG padded after its end marker: still a valid image for finfo and getimagesize.
      const jpeg = Buffer.from(
        "/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=",
        "base64",
      );
      const upload = (megabytes) => {
        const form = new FormData();
        const padded = Buffer.concat([jpeg, Buffer.alloc(megabytes * 1024 * 1024 - jpeg.length)]);
        form.append("image", new Blob([padded], { type: "image/jpeg" }), `photo-${megabytes}mb.jpg`);
        form.append("title", `Foto ${megabytes} MB`);
        return fetch(`${apiUrl}/api/admin/tournaments/${edition}/slides/upload`, {
          method: "POST",
          headers: { Cookie: admin.cookie, "X-CSRF-Token": admin.csrf },
          body: form,
        });
      };
      const eight = await upload(8);
      const eightBody = await eight.json();
      assert.equal(eight.status, 201, JSON.stringify(eightBody));
      const twelve = await upload(12);
      assert.equal(twelve.status, 413);
      assert.match((await twelve.json()).error, /10 MB/);
      const stored = eightBody.slides.find((entry) => entry.title === "Foto 8 MB");
      compose("exec", "-T", "api-test", "rm", "-f", `public${stored.image_path}`);
      sql(`DELETE FROM presentation_slides WHERE tournament_id = ${edition}`);
      sql(`DELETE FROM matches WHERE tournament_id = ${DISPLAY}`);
      sql(`DELETE FROM tournaments WHERE id = ${DISPLAY}`);
    });

    // ---------- schedule planning (edition 5: 40 players in a 64 draw) ----------
    const PLANNING = 5;

    await t.test(
      "planning: Plan nu skips byes, continues after the previous round and carries the break cadence",
      async () => {
        sql("DELETE FROM rate_limits");
        const admin = await login(adminCredentials);
        const write = (path, method, json) => request(path, { method, cookie: admin.cookie, csrf: admin.csrf, json });
        sql(`INSERT INTO tournaments (id, name, slug, status, starts_at, registration_deadline_at, venue_name, venue_address, capacity, break_every_minutes, break_duration_minutes)
        VALUES (${PLANNING}, 'Planning Open', 'planning-open', 'draft', '2028-05-01 10:00:00', '2028-04-20 10:00:00', 'TVA Arkel', 'Hoefpad 5', 64, 30, 5)`);
        sql(
          `INSERT INTO courts (tournament_id, name, is_active, sort_order) VALUES (${PLANNING}, 'Baan A', 1, 1), (${PLANNING}, 'Baan B', 1, 2)`,
        );
        sql(`INSERT INTO players (tournament_id, name, email, phone, date_of_birth, age_verified_at, knltb_number, entrance_song_query, registration_status, privacy_version, privacy_accepted_at, terms_version, terms_accepted_at)
        WITH RECURSIVE seq (n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM seq WHERE n < 40)
        SELECT ${PLANNING}, CONCAT('Planner ', LPAD(n, 2, '0')), CONCAT('planner', n, '@matchpoint.test'), '+31600000000', '1990-01-01', NOW(), '1', 'x', 'confirmed', 'v', NOW(), 'v', NOW() FROM seq`);
        const players = sql(`SELECT id FROM players WHERE tournament_id = ${PLANNING} ORDER BY name`)
          .split("\n")
          .map(Number);
        const courts = sql(`SELECT id FROM courts WHERE tournament_id = ${PLANNING} ORDER BY sort_order`)
          .split("\n")
          .map(Number);
        // Positions 1-16: players (8 real matches). Positions 17-64: a player on odd, a bye on even (24 byes).
        const slots = [];
        let next = 0;
        for (let position = 1; position <= 64; position++) {
          const player = position <= 16 || position % 2 === 1 ? players[next++] : null;
          slots.push({ position, player_id: player, is_bye: player === null });
        }
        assert.equal(
          (await write(`/api/admin/tournaments/${PLANNING}/draw`, "PUT", { version: 0, slots })).response.status,
          200,
        );
        const published = await write(`/api/admin/tournaments/${PLANNING}/draw/publish`, "POST");
        assert.equal(published.response.status, 200, JSON.stringify(published.payload));
        sql(`UPDATE matches SET duration_minutes = 10 WHERE tournament_id = ${PLANNING}`);

        // A Host cannot plan.
        const host = await createHost(admin, "planning-host@matchpoint.test");
        const hostPlan = await request(`/api/admin/tournaments/${PLANNING}/schedule/plan`, {
          method: "POST",
          cookie: host.cookie,
          csrf: host.csrf,
          json: {
            round_number: 1,
            starts_at: "2028-05-01T10:00",
            first_court_id: courts[0],
            second_court_id: courts[1],
          },
        });
        assert.equal(hostPlan.response.status, 403);

        // Round 1: only the 8 playable matches get a slot; the 24 byes stay unplanned.
        const round1 = await write(`/api/admin/tournaments/${PLANNING}/schedule/plan`, "POST", {
          round_number: 1,
          starts_at: "2028-05-01T10:00",
          first_court_id: courts[0],
          second_court_id: courts[1],
        });
        assert.equal(round1.response.status, 200, JSON.stringify(round1.payload));
        const r1 = round1.payload.matches.filter((match) => match.round_number === 1);
        const planned1 = r1.filter((match) => match.scheduled_at);
        assert.equal(planned1.length, 8);
        assert.ok(planned1.every((match) => !match.player_one_is_bye && !match.player_two_is_bye));
        assert.equal(r1.filter((match) => match.player_one_is_bye || match.player_two_is_bye).length, 24);
        // 4 waves of 10 minutes: break after the third wave (30 minutes), round 1 ends at 10:45.
        const breaks1 = round1.payload.items
          .filter((item) => item.title === "Pauze · Ronde 1")
          .map((item) => item.starts_at);
        assert.deepEqual(breaks1, ["2028-05-01 10:30:00"]);
        assert.equal(round1.payload.round_default_starts["2"], "2028-05-01 10:45:00");
        assert.equal(round1.payload.round_default_starts["1"], "2028-05-01 10:00:00");

        // Round 2 at the proposed start: 10 minutes since the break already count, so its first
        // break comes after two waves (11:05), not three.
        const round2 = await write(`/api/admin/tournaments/${PLANNING}/schedule/plan`, "POST", {
          round_number: 2,
          starts_at: "2028-05-01T10:45",
          first_court_id: courts[0],
          second_court_id: courts[1],
        });
        assert.equal(round2.response.status, 200, JSON.stringify(round2.payload));
        const breaks2 = round2.payload.items
          .filter((item) => item.title === "Pauze · Ronde 2")
          .map((item) => item.starts_at);
        assert.equal(breaks2[0], "2028-05-01 11:05:00");
        assert.equal(
          round2.payload.matches.filter((match) => match.round_number === 2 && match.scheduled_at).length,
          16,
        );
        assert.deepEqual(round2.payload.conflicts, []);
      },
    );

    await t.test("planning: every conflict type is reported, including all overlaps on one court", async () => {
      sql("DELETE FROM rate_limits");
      const admin = await login(adminCredentials);
      const schedule = async () =>
        (await request(`/api/admin/tournaments/${PLANNING}/schedule`, { cookie: admin.cookie })).payload;
      const matchId = (round, position) =>
        Number(
          sql(
            `SELECT id FROM matches WHERE tournament_id = ${PLANNING} AND round_number = ${round} AND bracket_position = ${position}`,
          ),
        );
      const courtA = Number(sql(`SELECT id FROM courts WHERE tournament_id = ${PLANNING} AND name = 'Baan A'`));
      const courtB = Number(sql(`SELECT id FROM courts WHERE tournament_id = ${PLANNING} AND name = 'Baan B'`));

      // Three matches on court A at 12:00: three overlapping pairs.
      for (const position of [13, 14, 15]) {
        sql(
          `UPDATE matches SET court_id = ${courtA}, scheduled_at = '2028-05-01 12:00:00' WHERE id = ${matchId(2, position)}`,
        );
      }
      // A match during the 10:30 break.
      sql(`UPDATE matches SET court_id = ${courtB}, scheduled_at = '2028-05-01 10:32:00' WHERE id = ${matchId(2, 16)}`);
      // Round 2 W1 (fed by round 1 W1 and W2, 10:00-10:10) starts at 10:05.
      sql(`UPDATE matches SET court_id = ${courtB}, scheduled_at = '2028-05-01 10:05:00' WHERE id = ${matchId(2, 1)}`);
      // The player of the bye at round 1 W9 also plays round 2 W5: schedule both at once, on two courts.
      sql(`UPDATE matches SET court_id = ${courtA}, scheduled_at = '2028-05-01 13:00:00' WHERE id = ${matchId(1, 9)}`);
      sql(`UPDATE matches SET court_id = ${courtB}, scheduled_at = '2028-05-01 13:00:00' WHERE id = ${matchId(2, 5)}`);

      const { conflicts } = await schedule();
      const byType = (type) => conflicts.filter((conflict) => conflict.type === type);
      // Every pair among the three, not only neighbours: W13-W14, W13-W15 and W14-W15.
      const pairs = byType("court")
        .map((conflict) => (conflict.message.match(/Ronde 2 · W1[345]/g) ?? []).sort().join(" + "))
        .filter((pair) => pair.includes("+"));
      assert.deepEqual(pairs.sort(), [
        "Ronde 2 · W13 + Ronde 2 · W14",
        "Ronde 2 · W13 + Ronde 2 · W15",
        "Ronde 2 · W14 + Ronde 2 · W15",
      ]);
      assert.ok(byType("break").some((conflict) => conflict.match_id === matchId(2, 16)));
      assert.ok(byType("feeder").some((conflict) => conflict.match_id === matchId(2, 1)));
      assert.ok(byType("player").length >= 1, JSON.stringify(conflicts));

      sql(`DELETE FROM schedule_items WHERE tournament_id = ${PLANNING}`);
      sql(`DELETE FROM draws WHERE tournament_id = ${PLANNING}`);
      sql(`DELETE FROM matches WHERE tournament_id = ${PLANNING}`);
      sql(`DELETE FROM tournaments WHERE id = ${PLANNING}`);
    });

    // ---------- staff security ----------
    const rateKey = (scope, identifier) => createHash("sha256").update(`${scope}|${identifier}`).digest("hex");

    await t.test(
      "staff login: whitespace variants share a limit, unknown accounts get 401, passwords stay out of the audit log",
      async () => {
        sql("DELETE FROM rate_limits");
        const variants = [
          " admin@x.nl",
          "admin@x.nl ",
          "ADMIN@x.nl",
          "Admin@X.nl",
          " admin@x.nl ",
          "admin@x.nl",
          "\tadmin@x.nl",
          "ADMIN@X.NL",
        ];
        for (const email of variants) {
          const attempt = await request("/api/auth/login", {
            method: "POST",
            json: { email, password: "wrong-password" },
          });
          assert.equal(attempt.response.status, 401, `${JSON.stringify(email)} gaf ${attempt.response.status}`);
        }
        const ninth = await request("/api/auth/login", {
          method: "POST",
          json: { email: "admin@x.nl  ", password: "x" },
        });
        assert.equal(ninth.response.status, 429);

        // A password typed into the email field is not stored; a real address is.
        sql("DELETE FROM rate_limits");
        await request("/api/auth/login", { method: "POST", json: { email: "Hunter2!secret", password: "x" } });
        const payload = sql(
          "SELECT COALESCE(payload_json, 'NULL') FROM audit_log WHERE action = 'auth.login_failed' ORDER BY id DESC LIMIT 1",
        );
        assert.equal(payload, "NULL");
        assert.equal(sql("SELECT COUNT(*) FROM audit_log WHERE payload_json LIKE '%Hunter2%'"), "0");
        assert.match(
          sql(
            "SELECT payload_json FROM audit_log WHERE action = 'auth.login_failed' AND payload_json LIKE '%admin@x.nl%' LIMIT 1",
          ),
          /"email": ?"admin@x\.nl"/,
        );

        // The per-account limit holds across IP addresses (20 per hour).
        sql(
          `INSERT INTO rate_limits (rate_key, attempts, window_started_at) VALUES ('${rateKey("staff-login-account", adminCredentials.email)}', 20, UTC_TIMESTAMP())`,
        );
        const accountLimited = await request("/api/auth/login", { method: "POST", json: adminCredentials });
        assert.equal(accountLimited.response.status, 429);
        sql("DELETE FROM rate_limits");
        // The per-IP limit across accounts (50 per hour).
        sql(
          `INSERT INTO rate_limits (rate_key, attempts, window_started_at) VALUES ('${rateKey("staff-login-ip", sql("SELECT ip_address FROM audit_log WHERE action = 'auth.login_failed' ORDER BY id DESC LIMIT 1"))}', 50, UTC_TIMESTAMP())`,
        );
        const ipLimited = await request("/api/auth/login", {
          method: "POST",
          json: { email: "someone-else@x.nl", password: "x" },
        });
        assert.equal(ipLimited.response.status, 429);
        sql("DELETE FROM rate_limits");
      },
    );

    await t.test("staff login: a parallel burst is counted atomically and a forwarding header is ignored", async () => {
      sql("DELETE FROM rate_limits");
      const burst = await Promise.all(
        Array.from({ length: 20 }, () =>
          request("/api/auth/login", { method: "POST", json: { email: "burst@x.nl", password: "wrong-password" } }),
        ),
      );
      const evaluated = burst.filter((result) => result.response.status === 401).length;
      assert.ok(evaluated <= 8, `${evaluated} pogingen beoordeeld`);
      assert.equal(burst.filter((result) => result.response.status === 429).length, 20 - evaluated);

      sql("DELETE FROM rate_limits");
      const statuses = [];
      for (let attempt = 1; attempt <= 9; attempt++) {
        const result = await request("/api/auth/login", {
          method: "POST",
          headers: { "X-Forwarded-For": `198.51.100.${attempt}` },
          json: { email: "spoof@x.nl", password: "wrong-password" },
        });
        statuses.push(result.response.status);
      }
      assert.deepEqual(statuses, [401, 401, 401, 401, 401, 401, 401, 401, 429]);
      assert.equal(sql("SELECT COUNT(*) FROM audit_log WHERE ip_address LIKE '198.51.100.%'"), "0");
      sql("DELETE FROM rate_limits");
    });

    await t.test(
      "password reset: a spent per-address limit drops mail silently, the owner can reset later and is notified",
      async () => {
        sql("DELETE FROM rate_limits");
        const email = adminCredentials.email;
        const mailsBefore = () =>
          outbox().filter((entry) => entry.message_type === "staff_password_reset" && entry.recipient === email).length;
        const queued = () =>
          Number(sql(`SELECT COUNT(*) FROM email_jobs WHERE type = 'staff_password_reset' AND recipient = '${email}'`));
        const before = mailsBefore();
        const queuedBefore = queued();
        for (let attempt = 1; attempt <= 4; attempt++) {
          const result = await request("/api/auth/password-reset/request", { method: "POST", json: { email } });
          assert.equal(result.response.status, 202);
        }
        assert.equal(queued(), queuedBefore + 3, "de vierde aanvraag zet geen mail klaar");
        // Each request replaces the previous link, so only the newest email is actually sent.
        assert.equal(mailsBefore(), before + 1);

        // After the window the owner gets a new mail.
        sql(
          "UPDATE rate_limits SET window_started_at = UTC_TIMESTAMP() - INTERVAL 31 MINUTE, blocked_until = UTC_TIMESTAMP() - INTERVAL 1 SECOND",
        );
        const later = await request("/api/auth/password-reset/request", { method: "POST", json: { email } });
        assert.equal(later.response.status, 202);
        assert.equal(mailsBefore(), before + 2);

        const token = linkToken(lastMail("staff_password_reset", email));
        const completed = await request("/api/auth/password-reset/complete", {
          method: "POST",
          json: { token, password: adminCredentials.password },
        });
        assert.equal(completed.response.status, 200);
        const notice = lastMail("staff_password_changed", email);
        assert.doesNotMatch(notice.html, /href=|token/i);
        assert.notEqual(
          sql(
            `SELECT COUNT(*) FROM email_messages WHERE message_type = 'staff_password_changed' AND recipient_email = '${email}'`,
          ),
          "0",
        );
        sql("DELETE FROM rate_limits");
      },
    );

    await t.test("token checks are limited to 20 per 15 minutes per IP", async () => {
      sql("DELETE FROM rate_limits");
      const statuses = [];
      for (let attempt = 0; attempt < 21; attempt++) {
        statuses.push((await request(`/api/auth/password-reset?token=${"0".repeat(64)}`)).response.status);
      }
      assert.deepEqual(new Set(statuses.slice(0, 20)), new Set([410]));
      assert.equal(statuses[20], 429);
      const accept = await request("/api/auth/invitations/accept", {
        method: "POST",
        json: { token: "0".repeat(64), password: "x".repeat(12) },
      });
      assert.equal(accept.response.status, 429);
      sql("DELETE FROM rate_limits");
    });

    await t.test(
      "staff lifecycle: explicit is_active, no self or last-admin lockout, session and invitation revocation",
      async () => {
        sql("DELETE FROM rate_limits");
        const admin = await login(adminCredentials);
        const host = await createHost(admin, "lifecycle-host@matchpoint.test");
        const staff = async () => (await request("/api/admin/staff", { cookie: admin.cookie })).payload;
        const hostId = (await staff()).users.find((user) => user.email === "lifecycle-host@matchpoint.test").id;

        const empty = await request(`/api/admin/staff/${hostId}`, {
          method: "PATCH",
          cookie: admin.cookie,
          csrf: admin.csrf,
          json: {},
        });
        assert.equal(empty.response.status, 422);
        const stringly = await request(`/api/admin/staff/${hostId}`, {
          method: "PATCH",
          cookie: admin.cookie,
          csrf: admin.csrf,
          json: { is_active: "false" },
        });
        assert.equal(stringly.response.status, 422);
        assert.equal(sql(`SELECT is_active FROM users WHERE id = ${hostId}`), "1");

        const self = await request(`/api/admin/staff/${admin.user.id}`, {
          method: "PATCH",
          cookie: admin.cookie,
          csrf: admin.csrf,
          json: { is_active: false },
        });
        assert.equal(self.response.status, 409);

        // Administrators can deactivate other Administrators; the last one stays protected.
        // Only the integration Administrator and the one created here are active in this test.
        sql(
          "UPDATE users SET is_active = 0 WHERE role = 'administrator' AND email <> 'integration-admin@matchpoint.test'",
        );
        const invitation = await request("/api/auth/invitations", {
          method: "POST",
          cookie: admin.cookie,
          csrf: admin.csrf,
          json: { name: "Lifecycle Admin", email: "lifecycle-admin@matchpoint.test", role: "administrator" },
        });
        assert.equal(invitation.response.status, 201, JSON.stringify(invitation.payload));
        const secondToken = linkToken(lastMail("staff_invitation", "lifecycle-admin@matchpoint.test"));
        await request("/api/auth/invitations/accept", {
          method: "POST",
          json: { token: secondToken, password: "SecondAdmin2027!" },
        });
        const second = await login({ email: "lifecycle-admin@matchpoint.test", password: "SecondAdmin2027!" });
        const deactivateFirst = await request(`/api/admin/staff/${admin.user.id}`, {
          method: "PATCH",
          cookie: second.cookie,
          csrf: second.csrf,
          json: { is_active: false },
        });
        assert.equal(deactivateFirst.response.status, 200);
        assert.equal((await request("/api/auth/me", { cookie: admin.cookie })).response.status, 401);
        // Now `second` is the only active Administrator: deactivating it is refused.
        const onlyOne = await request(`/api/admin/staff/${second.user.id}`, {
          method: "PATCH",
          cookie: second.cookie,
          csrf: second.csrf,
          json: { is_active: false },
        });
        assert.equal(onlyOne.response.status, 409);
        const reactivate = await request(`/api/admin/staff/${admin.user.id}`, {
          method: "PATCH",
          cookie: second.cookie,
          csrf: second.csrf,
          json: { is_active: true },
        });
        assert.equal(reactivate.response.status, 200);
        sql(`UPDATE users SET is_active = 0 WHERE id = ${second.user.id}`);
        sql(`DELETE FROM user_sessions WHERE user_id = ${second.user.id}`);

        const fresh = await login(adminCredentials);
        // Revoke a Host's sessions: logged out, account still active. A Host cannot do this.
        const hostTries = await request(`/api/admin/staff/${hostId}/sessions`, {
          method: "DELETE",
          cookie: host.cookie,
          csrf: host.csrf,
        });
        assert.equal(hostTries.response.status, 403);
        const revoked = await request(`/api/admin/staff/${hostId}/sessions`, {
          method: "DELETE",
          cookie: fresh.cookie,
          csrf: fresh.csrf,
        });
        assert.equal(revoked.response.status, 200);
        assert.equal((await request("/api/auth/me", { cookie: host.cookie })).response.status, 401);
        assert.equal(sql(`SELECT is_active FROM users WHERE id = ${hostId}`), "1");
        await login({ email: "lifecycle-host@matchpoint.test", password: "BracketHost2027!" });

        // Revoke a pending invitation: its link stops working. A Host cannot do this.
        const pending = await request("/api/auth/invitations", {
          method: "POST",
          cookie: fresh.cookie,
          csrf: fresh.csrf,
          json: { name: "Revoked Host", email: "revoked-host@matchpoint.test", role: "host" },
        });
        const pendingToken = linkToken(lastMail("staff_invitation", "revoked-host@matchpoint.test"));
        const hostAgain = await login({ email: "lifecycle-host@matchpoint.test", password: "BracketHost2027!" });
        const hostRevokes = await request(`/api/admin/staff/invitations/${pending.payload.invitation_id}`, {
          method: "DELETE",
          cookie: hostAgain.cookie,
          csrf: hostAgain.csrf,
        });
        assert.equal(hostRevokes.response.status, 403);
        const revokeInvite = await request(`/api/admin/staff/invitations/${pending.payload.invitation_id}`, {
          method: "DELETE",
          cookie: fresh.cookie,
          csrf: fresh.csrf,
        });
        assert.equal(revokeInvite.response.status, 200);
        const acceptRevoked = await request("/api/auth/invitations/accept", {
          method: "POST",
          json: { token: pendingToken, password: "RevokedHost2027!" },
        });
        assert.equal(acceptRevoked.response.status, 410);
        assert.equal(
          (await request("/api/admin/staff", { cookie: fresh.cookie })).payload.invitations.some(
            (entry) => entry.email === "revoked-host@matchpoint.test",
          ),
          false,
        );
        sql("DELETE FROM rate_limits");
      },
    );

    await t.test("sessions: last-seen is written at most once per 5 minutes, revocation is immediate", async () => {
      sql("DELETE FROM rate_limits");
      const admin = await login(adminCredentials);
      const sessionId = sql(`SELECT id FROM user_sessions WHERE user_id = ${admin.user.id} ORDER BY id DESC LIMIT 1`);
      sql(`UPDATE user_sessions SET last_seen_at = UTC_TIMESTAMP() - INTERVAL 1 MINUTE WHERE id = ${sessionId}`);
      const planted = sql(`SELECT last_seen_at FROM user_sessions WHERE id = ${sessionId}`);
      for (let index = 0; index < 10; index++)
        assert.equal((await request("/api/auth/me", { cookie: admin.cookie })).response.status, 200);
      assert.equal(
        sql(`SELECT last_seen_at FROM user_sessions WHERE id = ${sessionId}`),
        planted,
        "no write within 5 minutes",
      );

      sql(`UPDATE user_sessions SET last_seen_at = UTC_TIMESTAMP() - INTERVAL 6 MINUTE WHERE id = ${sessionId}`);
      await request("/api/auth/me", { cookie: admin.cookie });
      assert.equal(
        sql(`SELECT last_seen_at > UTC_TIMESTAMP() - INTERVAL 1 MINUTE FROM user_sessions WHERE id = ${sessionId}`),
        "1",
      );

      sql(`DELETE FROM user_sessions WHERE id = ${sessionId}`);
      assert.equal((await request("/api/auth/me", { cookie: admin.cookie })).response.status, 401);
    });

    await t.test("participants: Hosts get the reduced list, exports neutralise formulas and are audited", async () => {
      sql("DELETE FROM rate_limits");
      sql(`INSERT INTO players (tournament_id, name, email, phone, date_of_birth, age_verified_at, knltb_number, entrance_song_query, registration_status, privacy_version, privacy_accepted_at, terms_version, terms_accepted_at)
        VALUES (1, '=HYPERLINK("http://x","y")', 'formula@matchpoint.test', '+31600000000', '1990-01-01', NOW(), '12345678', '@SUM(A1)', 'confirmed', 'v', NOW(), 'v', NOW())`);
      const admin = await login(adminCredentials);
      const host = await login({ email: "lifecycle-host@matchpoint.test", password: "BracketHost2027!" });

      const hostList = await request("/api/admin/players", { cookie: host.cookie });
      assert.equal(hostList.response.status, 200);
      assert.ok(hostList.payload.players.length > 0);
      for (const player of hostList.payload.players) {
        assert.deepEqual(Object.keys(player).sort(), [
          "checked_in_at",
          "id",
          "name",
          "phone",
          "player_number",
          "registration_status",
        ]);
      }
      const adminList = await request("/api/admin/players", { cookie: admin.cookie });
      assert.ok("email" in adminList.payload.players[0]);

      const hostExport = await fetch(`${apiUrl}/api/admin/players/export?format=csv`, {
        headers: { Cookie: host.cookie },
      });
      assert.equal(hostExport.status, 403);

      const csv = await (
        await fetch(`${apiUrl}/api/admin/players/export?format=csv&tournament_id=1`, {
          headers: { Cookie: admin.cookie },
        })
      ).text();
      const row = csv.split("\n").find((line) => line.includes("formula@matchpoint.test"));
      assert.ok(row);
      const cells = row.split(";");
      assert.equal(cells[1], `"'=HYPERLINK(""http://x"",""y"")"`);
      assert.ok(cells.includes("'@SUM(A1)"));
      assert.ok(cells.includes("'+31600000000"));
      const rows = csv.trim().split("\n").length - 1;
      const audit = JSON.parse(
        sql("SELECT payload_json FROM audit_log WHERE action = 'players.exported' ORDER BY id DESC LIMIT 1"),
      );
      assert.deepEqual(audit, { format: "csv", filters: { tournament_id: 1 }, rows });

      const xlsx = await fetch(`${apiUrl}/api/admin/players/export?format=xlsx&tournament_id=1`, {
        headers: { Cookie: admin.cookie },
      });
      assert.equal(xlsx.status, 200);
      await xlsx.arrayBuffer();
      const xlsxAudit = JSON.parse(
        sql("SELECT payload_json FROM audit_log WHERE action = 'players.exported' ORDER BY id DESC LIMIT 1"),
      );
      assert.equal(xlsxAudit.format, "xlsx");
      assert.equal(xlsxAudit.rows, rows);
      sql("DELETE FROM players WHERE email = 'formula@matchpoint.test'");
    });

    await t.test("sponsor logos: unsafe SVGs are refused, safe ones stored sanitised and served inert", async () => {
      sql("DELETE FROM rate_limits");
      const admin = await login(adminCredentials);
      sql(
        "INSERT INTO sponsors (tournament_id, tier_id, name) SELECT 1, MIN(id), 'Logo Sponsor' FROM sponsor_tiers WHERE tournament_id = 1",
      );
      const sponsorId = sql("SELECT id FROM sponsors WHERE name = 'Logo Sponsor'");
      const upload = (svg) => {
        const form = new FormData();
        form.append("logo", new Blob([svg], { type: "image/svg+xml" }), "logo.svg");
        return fetch(`${apiUrl}/api/admin/sponsors/${sponsorId}/logo`, {
          method: "POST",
          headers: { Cookie: admin.cookie, "X-CSRF-Token": admin.csrf },
          body: form,
        });
      };
      const ns = 'xmlns="http://www.w3.org/2000/svg"';
      for (const svg of [
        `<svg ${ns}><script>alert(1)</script></svg>`,
        `<svg ${ns} xmlns:svg="http://www.w3.org/2000/svg"><svg:script>alert(1)</svg:script></svg>`,
        `<svg ${ns}><a href="javascript&#58;alert(1)"><rect width="1" height="1"/></a></svg>`,
        `<svg ${ns}><style>@import url(https://evil.example/x.css);</style></svg>`,
      ]) {
        const refused = await upload(svg);
        assert.equal(refused.status, 422, svg);
        assert.ok((await refused.json()).error);
      }
      assert.equal(sql(`SELECT COALESCE(logo_path, 'NULL') FROM sponsors WHERE id = ${sponsorId}`), "NULL");

      const accepted = await upload(
        `<svg ${ns} viewBox="0 0 10 10" data-name="x"><!-- c --><rect width="10" height="10" fill="#0a5"/></svg>`,
      );
      assert.equal(accepted.status, 200, await accepted.clone().text());
      const logoPath = sql(`SELECT logo_path FROM sponsors WHERE id = ${sponsorId}`);
      const served = await fetch(`${apiUrl}${logoPath}`);
      assert.equal(served.status, 200);
      assert.equal(served.headers.get("x-content-type-options"), "nosniff");
      assert.match(served.headers.get("content-security-policy") ?? "", /sandbox/);
      assert.match(served.headers.get("content-security-policy") ?? "", /default-src 'none'/);
      const stored = await served.text();
      assert.match(stored, /<rect width="10" height="10" fill="#0a5"\/>/);
      assert.doesNotMatch(stored, /data-name|<!--/);

      // The CLI reports a planted unsafe file from before the allowlist existed.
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
          "cat > public/uploads/sponsors/planted-unsafe.svg",
        ],
        {
          cwd: new URL("../..", import.meta.url),
          input: `<svg ${ns} xmlns:svg="http://www.w3.org/2000/svg"><svg:script>alert(1)</svg:script></svg>`,
          stdio: ["pipe", "ignore", "ignore"],
        },
      );
      const report = php("api-test", "php", "bin/revalidate-logos.php");
      assert.equal(report.status, 1, report.output);
      assert.match(report.output, /ONVEILIG\s+planted-unsafe\.svg/);
      assert.doesNotMatch(report.output, new RegExp(`ONVEILIG\\s+${logoPath.split("/").pop()}`));
      compose("exec", "-T", "api-test", "rm", "-f", "public/uploads/sponsors/planted-unsafe.svg", `public${logoPath}`);
      sql(`DELETE FROM sponsors WHERE id = ${sponsorId}`);
    });

    await t.test("request log: one line per request with timings, and no personal data", async () => {
      sql("DELETE FROM rate_limits");
      const readLog = () =>
        compose("exec", "-T", "api-test", "cat", "/tmp/matchpoint-requests.log")
          .trim()
          .split("\n")
          .map((line) => JSON.parse(line));

      const health = await fetch(`${apiUrl}/api/health`, { headers: { "X-Request-Id": "it-request-log-0001" } });
      assert.equal(health.headers.get("x-request-id"), "it-request-log-0001");
      const healthBody = await health.text();
      const line = readLog().find((entry) => entry.id === "it-request-log-0001");
      assert.ok(line, "log line for the request");
      assert.deepEqual(Object.keys(line).sort(), ["bytes", "id", "method", "ms", "route", "status", "ts"]);
      assert.equal(line.method, "GET");
      assert.equal(line.route, "/api/health");
      assert.equal(line.status, 200);
      assert.equal(line.bytes, Buffer.byteLength(healthBody));
      assert.ok(line.ms >= 0);

      // A generated id when none (or an unusable one) is sent.
      const generated = await fetch(`${apiUrl}/api/health`, { headers: { "X-Request-Id": "bad id <script>" } });
      await generated.text();
      assert.match(generated.headers.get("x-request-id") ?? "", /^[0-9a-f]{16}$/);

      // Personal data in the body, the query string or the path never reaches the log.
      const registration = await fetch(`${apiUrl}/api/registrations`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Request-Id": "it-request-log-0002" },
        body: JSON.stringify(registrationBody("logged-person@matchpoint.test")),
      });
      await registration.text();
      await (await fetch(`${apiUrl}/api/admin/players/42?email=query-person@matchpoint.test`)).text();
      await (await fetch(`${apiUrl}/api/players/path-person@matchpoint.test`)).text();

      const entries = readLog();
      const paid = entries.find((entry) => entry.id === "it-request-log-0002");
      assert.equal(paid.route, "/api/registrations");
      assert.equal(paid.status, 201);
      assert.ok(paid.services?.mollie >= 0, "Mollie time is recorded separately");
      assert.ok(entries.some((entry) => entry.route === "/api/admin/players/{id}" && entry.status === 401));
      assert.ok(entries.some((entry) => entry.route === "/api/players/{x}"));
      const raw = compose("exec", "-T", "api-test", "cat", "/tmp/matchpoint-requests.log");
      assert.doesNotMatch(raw, /@|person|token|mpt_session/i);

      sql(
        "DELETE FROM payments WHERE player_id IN (SELECT id FROM players WHERE email = 'logged-person@matchpoint.test')",
      );
      sql("DELETE FROM players WHERE email = 'logged-person@matchpoint.test'");
    });

    // ---------- scheduled maintenance (bin/maintenance.php) ----------
    const maintenance = (...args) => php("api-test", "php", "bin/maintenance.php", ...args);
    const maintenanceRuns = () => Number(sql("SELECT COUNT(*) FROM audit_log WHERE action = 'maintenance.run'"));

    await t.test("maintenance: a missed webhook is confirmed once, an abandoned checkout expires", async () => {
      sql("DELETE FROM rate_limits");
      setFakeMollie({ get_status: "open" });
      const paid = await register("missed-webhook@matchpoint.test");
      const abandoned = await register("left-checkout@matchpoint.test");
      assert.equal(paid.response.status, 201, JSON.stringify(paid.payload));
      assert.equal(abandoned.response.status, 201, JSON.stringify(abandoned.payload));
      const paidId = checkoutParts(paid.payload.checkout_url).paymentId;
      const abandonedId = checkoutParts(abandoned.payload.checkout_url).paymentId;

      // Mollie: the first was paid (the webhook never came), the second expired after 15 minutes.
      setFakeMollie({ statuses: { [paidId]: "paid", [abandonedId]: "expired" } });
      // Not yet 10 minutes old: the job leaves them alone.
      const early = maintenance("--only=payments");
      assert.equal(early.status, 0, early.output);
      assert.match(early.output, /payments\(checked=0 /);

      // 20 minutes later.
      sql(
        `UPDATE payments SET created_at = created_at - INTERVAL 20 MINUTE WHERE provider_payment_id IN ('${paidId}', '${abandonedId}')`,
      );
      sql(`UPDATE players SET payment_reservation_expires_at = payment_reservation_expires_at - INTERVAL 20 MINUTE
        WHERE email IN ('missed-webhook@matchpoint.test', 'left-checkout@matchpoint.test')`);
      const run = maintenance("--only=payments");
      assert.equal(run.status, 0, run.output);
      assert.match(run.output, /confirmed=1 .*expired=1/);
      assert.doesNotMatch(run.output, /@/);
      assert.equal(
        sql("SELECT registration_status FROM players WHERE email = 'missed-webhook@matchpoint.test'"),
        "confirmed",
      );
      assert.equal(
        sql("SELECT registration_status FROM players WHERE email = 'left-checkout@matchpoint.test'"),
        "expired",
      );
      const confirmations = () =>
        outbox().filter(
          (mail) => mail.message_type === "payment_confirmation" && mail.recipient === "missed-webhook@matchpoint.test",
        ).length;
      assert.equal(confirmations(), 1);
      // The abandoned registration no longer holds a seat (counted as in occupiedRegistrationSpots).
      assert.equal(
        sql(`SELECT COUNT(*) FROM players WHERE email = 'left-checkout@matchpoint.test'
          AND (registration_status = 'confirmed' OR (registration_status = 'payment_pending' AND payment_reservation_expires_at > UTC_TIMESTAMP()))`),
        "0",
      );

      // A second run changes nothing: still one email, and no audit entry for an empty run.
      const runsBefore = maintenanceRuns();
      const again = maintenance("--only=payments");
      assert.equal(again.status, 0, again.output);
      assert.equal(confirmations(), 1);
      assert.equal(maintenanceRuns(), runsBefore);
      const audit = JSON.parse(
        sql("SELECT payload_json FROM audit_log WHERE action = 'maintenance.run' ORDER BY id DESC LIMIT 1"),
      );
      assert.equal(audit.payments.confirmed, 1);
      assert.doesNotMatch(JSON.stringify(audit), /@/);

      sql(
        "DELETE FROM payments WHERE player_id IN (SELECT id FROM players WHERE email IN ('missed-webhook@matchpoint.test', 'left-checkout@matchpoint.test'))",
      );
      sql("DELETE FROM players WHERE email IN ('missed-webhook@matchpoint.test', 'left-checkout@matchpoint.test')");
      setFakeMollie({});
    });

    await t.test("maintenance: a reservation that never reached Mollie is closed", async () => {
      sql("DELETE FROM rate_limits");
      const stalled = await register("stalled@matchpoint.test");
      assert.equal(stalled.response.status, 201);
      // As if the request died after reserving the seat and before Mollie answered.
      sql(`UPDATE payments SET provider_payment_id = NULL, checkout_url = NULL, status = 'creating'
        WHERE player_id = (SELECT id FROM players WHERE email = 'stalled@matchpoint.test')`);
      const playerFilter = "(SELECT id FROM players WHERE email = 'stalled@matchpoint.test')";
      // Still reserved: left alone.
      assert.match(maintenance("--only=reservations").output, /reservations\(expired=0\)/);
      sql(
        "UPDATE players SET payment_reservation_expires_at = payment_reservation_expires_at - INTERVAL 20 MINUTE WHERE email = 'stalled@matchpoint.test'",
      );
      const run = maintenance("--only=reservations");
      assert.match(run.output, /reservations\(expired=1\)/);
      assert.equal(sql("SELECT registration_status FROM players WHERE email = 'stalled@matchpoint.test'"), "expired");
      assert.equal(sql(`SELECT status FROM payments WHERE player_id = ${playerFilter}`), "failed");
      sql(`DELETE FROM payments WHERE player_id = ${playerFilter}`);
      sql("DELETE FROM players WHERE email = 'stalled@matchpoint.test'");
    });

    await t.test(
      "maintenance: waitlist invitations expire after 48 hours, reading the waitlist changes nothing",
      async () => {
        sql("DELETE FROM rate_limits");
        sql(`INSERT INTO waitlist_entries (tournament_id, name, email, position, status, invitation_token_hash, invited_at, invitation_expires_at)
        VALUES (1, 'Late Invitee', 'late-invitee@matchpoint.test', 900, 'invited', SHA2('late', 256),
                UTC_TIMESTAMP() - INTERVAL 49 HOUR, UTC_TIMESTAMP() - INTERVAL 1 HOUR)`);
        const admin = await login(adminCredentials);
        const list = await request("/api/admin/waitlist?tournament_id=1", { cookie: admin.cookie });
        assert.equal(
          list.payload.entries.find((entry) => entry.email === "late-invitee@matchpoint.test").status,
          "expired",
        );
        assert.equal(
          sql("SELECT status FROM waitlist_entries WHERE email = 'late-invitee@matchpoint.test'"),
          "invited",
        );

        const dry = maintenance("--only=waitlist", "--dry-run");
        assert.match(dry.output, /dry-run waitlist\(expired=1\)/);
        assert.equal(
          sql("SELECT status FROM waitlist_entries WHERE email = 'late-invitee@matchpoint.test'"),
          "invited",
        );
        const run = maintenance("--only=waitlist");
        assert.match(run.output, /waitlist\(expired=1\)/);
        assert.equal(
          sql(
            "SELECT CONCAT(status, ':', COALESCE(invitation_token_hash, 'none')) FROM waitlist_entries WHERE email = 'late-invitee@matchpoint.test'",
          ),
          "expired:none",
        );
        sql("DELETE FROM waitlist_entries WHERE email = 'late-invitee@matchpoint.test'");
      },
    );

    await t.test("maintenance: unreferenced uploads older than 24 hours are removed", async () => {
      sql(
        "INSERT INTO sponsors (tournament_id, tier_id, name, logo_path) SELECT 1, MIN(id), 'Upload Sponsor', '/uploads/sponsors/referenced.svg' FROM sponsor_tiers WHERE tournament_id = 1",
      );
      compose(
        "exec",
        "-T",
        "api-test",
        "sh",
        "-c",
        [
          "cd public/uploads",
          "printf x > sponsors/referenced.svg && touch -d '2 days ago' sponsors/referenced.svg",
          "printf x > sponsors/orphan.svg && touch -d '2 days ago' sponsors/orphan.svg",
          "printf x > presentation/fresh.jpg",
        ].join(" && "),
      );
      const dry = maintenance("--only=uploads", "--dry-run");
      assert.match(dry.output, /uploads\(removed=0 unreferenced=1/);
      assert.match(compose("exec", "-T", "api-test", "ls", "public/uploads/sponsors"), /orphan\.svg/);

      const run = maintenance("--only=uploads");
      assert.match(run.output, /uploads\(removed=1 /);
      const sponsors = compose("exec", "-T", "api-test", "ls", "-a", "public/uploads/sponsors");
      assert.doesNotMatch(sponsors, /orphan\.svg/);
      assert.match(sponsors, /referenced\.svg/);
      assert.match(compose("exec", "-T", "api-test", "ls", "public/uploads/presentation"), /fresh\.jpg/);
      assert.match(compose("exec", "-T", "api-test", "ls", "-a", "public/uploads"), /\.htaccess/);

      compose(
        "exec",
        "-T",
        "api-test",
        "rm",
        "-f",
        "public/uploads/sponsors/referenced.svg",
        "public/uploads/presentation/fresh.jpg",
      );
      sql("DELETE FROM sponsors WHERE name = 'Upload Sponsor'");
    });

    await t.test("maintenance: a second run exits while the first holds the lock", async () => {
      // Hold the job's lock from another connection for a few seconds.
      const holder = spawn(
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
          "-e",
          "SELECT GET_LOCK('mpt-maintenance:matchpoint_test', 0), SLEEP(8)",
        ],
        { cwd: new URL("../..", import.meta.url), stdio: "ignore" },
      );
      try {
        let locked = false;
        for (let attempt = 0; attempt < 30 && !locked; attempt++) {
          await new Promise((resolve) => setTimeout(resolve, 250));
          locked = sql("SELECT IS_USED_LOCK('mpt-maintenance:matchpoint_test') IS NOT NULL") === "1";
        }
        assert.ok(locked, "lock held by the other connection");
        const second = maintenance();
        assert.equal(second.status, 3, second.output);
        assert.match(second.output, /another run is still busy/);
      } finally {
        holder.kill();
        await new Promise((resolve) => holder.once("exit", resolve));
      }
      // Free again: a full run works and, with nothing to do, writes no audit entry.
      for (
        let attempt = 0;
        attempt < 40 && sql("SELECT IS_FREE_LOCK('mpt-maintenance:matchpoint_test')") !== "1";
        attempt++
      ) {
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
      const full = maintenance();
      assert.equal(full.status, 0, full.output);
      assert.match(full.output, /payments\(.*\) reservations\(.*\) waitlist\(.*\) uploads\(.*\) ms=\d+/);
      // The run above settled whatever earlier tests left; the next one has nothing to do.
      const runsBefore = maintenanceRuns();
      assert.equal(maintenance().status, 0);
      assert.equal(maintenanceRuns(), runsBefore);
    });

    // ---------- email queue (bin/send-mail.php) ----------
    const fakeBrevo = (status) =>
      compose(
        "exec",
        "-T",
        "api-test",
        "sh",
        "-c",
        status === null
          ? "rm -f /tmp/matchpoint-fake-brevo.json"
          : `printf '{"status": ${status}}' > /tmp/matchpoint-fake-brevo.json`,
      );
    const jobOf = (email, type) =>
      sql(
        `SELECT CONCAT_WS('|', status, attempts, payload_json) FROM email_jobs WHERE recipient = '${email}' AND type = '${type}' ORDER BY id DESC LIMIT 1`,
      );
    const mailsTo = (email, type) => outbox().filter((mail) => mail.recipient === email && mail.message_type === type);

    await t.test("mail queue: a request only queues; without a Brevo key the mail stays queued", async () => {
      sendMail(); // Settle what earlier tests queued.
      const admin = await asAdmin();
      const email = "queued-notice@matchpoint.test";
      try {
        const added = await admin("/api/admin/players", "POST", staffPlayer(email));
        assert.equal(added.response.status, 201, JSON.stringify(added.payload));
        assert.equal(added.payload.email_status, "queued");
        const id = playerId(email);
        // Ids only: no token or link is stored with the job.
        assert.equal(jobOf(email, "staff_added_notice"), `queued|0|{"player_id": ${id}}`);
        assert.equal(sql(`SELECT status FROM email_messages WHERE recipient_email = '${email}'`), "queued");

        const off = php("-e", "BREVO_FAKE=false", "api-test", "php", "bin/send-mail.php");
        assert.equal(off.status, 0, off.output);
        assert.match(off.output, /brevo=off/);
        assert.equal(jobOf(email, "staff_added_notice"), `queued|0|{"player_id": ${id}}`);

        const run = sendMail();
        assert.equal(run.status, 0, run.output);
        assert.match(run.output, /send-mail summaries=\d+ sent=\d+ .* queued=0 ms=\d+/);
        assert.match(jobOf(email, "staff_added_notice"), /^sent\|1\|/);
        assert.equal(
          sql(`SELECT CONCAT(status, '|', sent_at IS NOT NULL) FROM email_messages WHERE recipient_email = '${email}'`),
          "sent|1",
        );
        // The link is made at send time and works.
        const mails = mailsTo(email, "staff_added_notice");
        assert.equal(mails.length, 1);
        assert.equal((await request(`/api/players/me?token=${linkToken(mails[0])}`)).response.status, 200);
      } finally {
        sql(`DELETE FROM players WHERE email = '${email}'`);
      }
    });

    await t.test("mail queue: Brevo 503 is retried with backoff and delivered once after recovery", async () => {
      const admin = await asAdmin();
      const email = "brevo-outage@matchpoint.test";
      const due = () =>
        sql(
          `UPDATE email_jobs SET next_attempt_at = UTC_TIMESTAMP() WHERE recipient = '${email}' AND status = 'queued'`,
        );
      try {
        fakeBrevo(503);
        assert.equal((await admin("/api/admin/players", "POST", staffPlayer(email))).response.status, 201);
        assert.match(sendMail().output, /retried=1/);
        assert.match(jobOf(email, "staff_added_notice"), /^queued\|1\|/);
        assert.match(sql(`SELECT last_error FROM email_jobs WHERE recipient = '${email}'`), /503/);
        // Not due yet: a run right away does not try again.
        sendMail();
        assert.match(jobOf(email, "staff_added_notice"), /^queued\|1\|/);
        due();
        sendMail();
        assert.match(jobOf(email, "staff_added_notice"), /^queued\|2\|/);
        const wait = Number(
          sql(
            `SELECT TIMESTAMPDIFF(SECOND, UTC_TIMESTAMP(), next_attempt_at) FROM email_jobs WHERE recipient = '${email}'`,
          ),
        );
        assert.ok(wait > 100 && wait <= 120, `second retry waits two minutes, not ${wait}s`);

        fakeBrevo(null);
        due();
        sendMail();
        assert.match(jobOf(email, "staff_added_notice"), /^sent\|3\|/);
        sendMail();
        assert.equal(mailsTo(email, "staff_added_notice").length, 1);

        // A lasting outage: after the fifth attempt the mail is marked failed.
        fakeBrevo(503);
        sql("DELETE FROM rate_limits");
        const reset = await request("/api/auth/password-reset/request", {
          method: "POST",
          json: { email: adminCredentials.email },
        });
        assert.equal(reset.response.status, 202);
        for (let attempt = 0; attempt < 5; attempt++) {
          sql(
            `UPDATE email_jobs SET next_attempt_at = UTC_TIMESTAMP() WHERE type = 'staff_password_reset' AND status = 'queued'`,
          );
          sendMail();
        }
        assert.equal(
          sql(
            `SELECT CONCAT(j.status, '|', j.attempts, '|', m.status) FROM email_jobs j JOIN email_messages m ON m.id = j.email_message_id WHERE j.type = 'staff_password_reset' ORDER BY j.id DESC LIMIT 1`,
          ),
          "failed|5|failed",
        );
      } finally {
        fakeBrevo(null);
        sql(`DELETE FROM players WHERE email = '${email}'`);
        sql("DELETE FROM rate_limits");
      }
    });

    await t.test("broadcast: the campaign is audited first and an interrupted worker sends nobody twice", async () => {
      sendMail();
      const admin = await asAdmin();
      const emails = [1, 2, 3, 4, 5].map((n) => `campaign-${n}@matchpoint.test`);
      try {
        for (const email of emails) {
          assert.equal((await admin("/api/admin/players", "POST", staffPlayer(email))).response.status, 201);
        }
        sendMail(); // The staff-added notices.
        const sent = await admin("/api/admin/emails/broadcast", "POST", {
          tournament_id: 1,
          subject: "Campagnetest",
          body: "Hallo {naam}",
          filter: "confirmed",
          player_ids: emails.map(playerId),
        });
        assert.equal(sent.response.status, 200, JSON.stringify(sent.payload));
        const campaignId = sent.payload.campaign_id;
        assert.deepEqual(sent.payload.counts, { queued: 5 });
        // Audit entry and every job exist before anything is sent.
        assert.equal(
          sql(`SELECT COUNT(*) FROM audit_log WHERE action = 'email.broadcast_queued' AND entity_id = ${campaignId}`),
          "1",
        );
        assert.equal(
          sql(`SELECT COUNT(*) FROM email_jobs WHERE campaign_id = ${campaignId} AND status = 'queued'`),
          "5",
        );

        // The worker stops after two emails.
        assert.match(sendMail("--max=2").output, /sent=2 /);
        // A worker that died while sending: that email may have gone out, so it is not sent again.
        sql(
          `UPDATE email_jobs SET status = 'sending', attempts = 1, sending_started_at = UTC_TIMESTAMP() - INTERVAL 10 MINUTE WHERE campaign_id = ${campaignId} AND status = 'queued' ORDER BY id LIMIT 1`,
        );
        // A worker that died after claiming but before sending: the claim lapses and the job is sent.
        sql(
          `UPDATE email_jobs SET claimed_until = UTC_TIMESTAMP() - INTERVAL 1 SECOND WHERE campaign_id = ${campaignId} AND status = 'queued' ORDER BY id LIMIT 1`,
        );
        const resumed = sendMail();
        assert.match(resumed.output, /sent=2 .*interrupted=1 /);

        const counts = Object.fromEntries(emails.map((email) => [email, mailsTo(email, "broadcast").length]));
        assert.ok(
          Object.values(counts).every((count) => count <= 1),
          JSON.stringify(counts),
        );
        assert.equal(
          Object.values(counts).reduce((sum, count) => sum + count, 0),
          4,
        );

        const log = await admin("/api/admin/emails?tournament_id=1", "GET");
        const campaign = log.payload.campaigns.find((entry) => entry.id === campaignId);
        assert.deepEqual(
          {
            queued: campaign.queued,
            sent: campaign.sent,
            failed: campaign.failed,
            recipients: campaign.recipient_count,
          },
          { queued: 0, sent: 4, failed: 1, recipients: 5 },
        );
      } finally {
        sql(`DELETE FROM email_campaigns WHERE subject = 'Campagnetest'`);
        sql(`DELETE FROM players WHERE email LIKE 'campaign-%@matchpoint.test'`);
      }
    });

    await t.test("daily summary: two runs after the time send one email with counts only", async () => {
      const original = sql(
        "SELECT CONCAT_WS('|', daily_summary_email, daily_summary_time) FROM tournaments WHERE id = 1",
      );
      const summaries = (email) => mailsTo(email, "daily_summary").length;
      try {
        sql("DELETE FROM email_jobs WHERE dedupe_key LIKE 'daily_summary:1:%'");
        sql("UPDATE tournaments SET daily_summary_email = NULL WHERE id = 1");
        sendMail();
        assert.equal(sql("SELECT COUNT(*) FROM email_jobs WHERE dedupe_key LIKE 'daily_summary:1:%'"), "0");

        sql(
          "UPDATE tournaments SET daily_summary_email = 'summary@matchpoint.test', daily_summary_time = '00:00:00' WHERE id = 1",
        );
        assert.match(sendMail().output, /summaries=1 /);
        assert.match(sendMail().output, /summaries=0 /);
        const mails = mailsTo("summary@matchpoint.test", "daily_summary");
        assert.equal(mails.length, 1);
        assert.match(
          mails[0].html,
          /Nieuwe inschrijvingen.*Betalingen ontvangen.*Annuleringen.*Aanmeldingen wachtlijst.*Mislukte e-mails/s,
        );
        assert.doesNotMatch(mails[0].html, /@|href=/);
        assert.equal(summaries("summary@matchpoint.test"), 1);
      } finally {
        const [email, time] = original.split("|");
        sql(`UPDATE tournaments SET daily_summary_email = '${email}', daily_summary_time = '${time}' WHERE id = 1`);
      }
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
