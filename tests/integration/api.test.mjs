import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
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

      // A newer abandoned checkout for the same email must not win over the confirmed registration.
      sql(`INSERT INTO players (tournament_id, name, email, phone, date_of_birth, age_verified_at, knltb_number, entrance_song_query, registration_status, privacy_version, privacy_accepted_at, terms_version, terms_accepted_at)
        SELECT tournament_id, 'Abandoned Checkout', email, phone, date_of_birth, NOW(), knltb_number, entrance_song_query, 'payment_pending', privacy_version, NOW(), terms_version, NOW()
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
      const baselined = php(...migrated, "bin/migrate.php", "--baseline=011");
      assert.equal(baselined.status, 0, baselined.output);
      assert.equal(php("api-test", "php", "bin/schema-diff.php", "matchpoint_test", "matchpoint_migrated").status, 0);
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
