import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";

// These tests read the static export in out/, built by `npm run build:test` with
// NEXT_PUBLIC_BASE_PATH=/tournament. That is what gets uploaded to Apache; there is no server.
const basePath = "/tournament";
const outDir = new URL("../out/", import.meta.url);

/** The API router plus the shared functions it loads (backend/src/functions.php). */
async function readBackendSource() {
  const [router, shared] = await Promise.all([
    readFile(new URL("../backend/public/index.php", import.meta.url), "utf8"),
    readFile(new URL("../backend/src/functions.php", import.meta.url), "utf8"),
  ]);
  return `${router}\n${shared}`;
}

async function render(pathname = "/") {
  const route = pathname.split("?")[0].replace(/^\/+|\/+$/g, "");
  try {
    const html = await readFile(new URL(route ? `${route}/index.html` : "index.html", outDir), "utf8");
    return { status: 200, headers: new Headers({ "content-type": "text/html" }), text: async () => html };
  } catch {
    return { status: 404, headers: new Headers(), text: async () => "" };
  }
}

async function exportedFiles(directory = outDir, prefix = "") {
  const files = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (entry.isDirectory())
      files.push(...(await exportedFiles(new URL(`${entry.name}/`, directory), `${prefix}${entry.name}/`)));
    else files.push(`${prefix}${entry.name}`);
  }
  return files;
}

test("exports every documented route as a static page under the base path", async () => {
  const routes = [
    "/",
    "/inschrijven",
    "/inschrijven/bevestiging",
    "/mijn-inschrijving",
    "/toernooi",
    "/presentatie",
    "/beheer",
    "/beheer/deelnemers",
    "/beheer/loting",
    "/beheer/wedstrijden",
    "/beheer/planning",
    "/beheer/sponsors",
    "/beheer/presentatie",
    "/beheer/email",
    "/beheer/auditlog",
    "/beheer/instellingen",
    "/beheer/uitnodiging",
    "/beheer/wachtwoord-herstellen",
  ];
  for (const route of routes) {
    const response = await render(route);
    assert.equal(response.status, 200, route);
    const html = await response.text();
    assert.match(html, /<title>[^<]*Matchpoint Tournament<\/title>/i, route);
    const references = [...html.matchAll(/(?:src|href)="(\/[^"]*)"/g)].map((match) => match[1]);
    assert.ok(references.length > 0, route);
    for (const reference of references) {
      assert.ok(reference.startsWith(`${basePath}/`), `${route} verwijst buiten het basispad: ${reference}`);
    }
  }
});

test("ships the Apache configuration and never points at localhost", async () => {
  const htaccess = await readFile(new URL(".htaccess", outDir), "utf8");
  assert.match(htaccess, /Strict-Transport-Security/);
  assert.match(htaccess, /X-Content-Type-Options "nosniff"/);
  assert.match(htaccess, /frame-ancestors 'none'/);
  assert.match(htaccess, /immutable/);

  const files = await exportedFiles();
  assert.ok(files.includes("mpt-logo.svg"));
  assert.ok(files.includes("icon.svg"));
  for (const file of files.filter((name) => /\.(js|html|txt)$/.test(name))) {
    const content = await readFile(new URL(file, outDir), "utf8");
    assert.doesNotMatch(content, /localhost:8080/, file);
  }
  const scripts = await Promise.all(
    files.filter((name) => name.endsWith(".js")).map((name) => readFile(new URL(name, outDir), "utf8")),
  );
  assert.ok(scripts.some((content) => content.includes("https://example.test/tournament")));
});

test("refuses a production build without an API URL", async () => {
  const config = await readFile(new URL("../next.config.ts", import.meta.url), "utf8");
  assert.match(config, /PHASE_PRODUCTION_BUILD/);
  assert.match(config, /NEXT_PUBLIC_API_URL ontbreekt/);
  assert.match(config, /output: "export"/);
});

test("reads link tokens in the browser, not on a server", async () => {
  for (const page of [
    "inschrijven/bevestiging/page.tsx",
    "mijn-inschrijving/page.tsx",
    "beheer/uitnodiging/page.tsx",
    "beheer/wachtwoord-herstellen/page.tsx",
  ]) {
    const source = await readFile(new URL(`../app/${page}`, import.meta.url), "utf8");
    assert.match(source, /^"use client";/, page);
    assert.match(source, /useQueryToken\(\)/, page);
    assert.match(source, /<Suspense/, page);
    assert.doesNotMatch(source, /searchParams: Promise/, page);
  }
});

test("pre-renders public registration at the root", async () => {
  const response = await render("/");
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") ?? "", /^text\/html\b/i);

  const html = await response.text();
  assert.match(html, /<title>Matchpoint Tournament<\/title>/i);
  assert.match(html, /MATCHPOINT TOURNAMENT/i);
  assert.match(html, /Jouw route naar/i);
});

test("all management URLs can be loaded directly", async () => {
  for (const pathname of [
    "/beheer",
    "/beheer/deelnemers",
    "/beheer/loting",
    "/beheer/wedstrijden",
    "/beheer/planning",
    "/beheer/sponsors",
    "/beheer/presentatie",
    "/beheer/email",
    "/beheer/auditlog",
    "/beheer/instellingen",
  ]) {
    const response = await render(pathname);
    assert.equal(response.status, 200, pathname);
    assert.match(await response.text(), /Beveiligde omgeving laden/i, pathname);
  }
});

test("keeps the audit log administrator-only, filtered and paginated", async () => {
  const [router, hooks, navigation] = await Promise.all([
    readBackendSource(),
    readFile(new URL("../app/components/AuditLog/AuditLog.hooks.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/components/Navigation/Navigation.tsx", import.meta.url), "utf8"),
  ]);
  assert.match(router, /GET.*api\/admin\/audit-log/s);
  assert.match(router, /api\/admin\/audit-log'\).*requireRole\(\$db, \['administrator'\]\)/s);
  assert.match(router, /a\.action = \?/);
  assert.match(router, /a\.entity_type = \?/);
  assert.match(router, /a\.created_at >= \?/);
  assert.match(router, /DATE_ADD\(\?, INTERVAL 1 DAY\)/);
  assert.match(router, /LIMIT ' \. \$perPage \. ' OFFSET ' \. \$offset/);
  assert.match(router, /LEFT JOIN users u ON u\.id = a\.user_id/);
  assert.match(hooks, /\/api\/admin\/audit-log/);
  assert.match(hooks, /credentials: "include"/);
  assert.match(navigation, /id: "audit".*label: "Auditlog"/);
  assert.match(navigation, /\["draw", "sponsors", "communications", "audit"/);
});

test("keeps staff password recovery single-use and enumeration-safe", async () => {
  const [router, schema, hooks] = await Promise.all([
    readBackendSource(),
    readFile(new URL("../backend/database/schema.sql", import.meta.url), "utf8"),
    readFile(new URL("../app/components/PasswordReset/PasswordReset.hooks.ts", import.meta.url), "utf8"),
  ]);
  assert.match(schema, /CREATE TABLE staff_password_resets/);
  assert.match(schema, /token_hash CHAR\(64\) NOT NULL UNIQUE/);
  assert.match(router, /staff-password-reset-ip/);
  assert.match(router, /staff-password-reset-email/);
  assert.match(router, /Http::json\(\['sent' => true\], 202\)/);
  assert.match(router, /SELECT spr\.id, spr\.user_id, u\.name, u\.email FROM staff_password_resets.*FOR UPDATE/s);
  assert.match(router, /UPDATE staff_password_resets SET used_at = NOW\(\) WHERE id = \?/);
  assert.match(router, /DELETE FROM user_sessions WHERE user_id = \?/);
  assert.match(router, /auth\.password_reset_completed/);
  assert.match(hooks, /api\/auth\/password-reset\/request/);
  assert.match(hooks, /api\/auth\/password-reset\/complete/);
});

test("pre-renders the public presentation", async () => {
  const response = await render("/presentatie");
  assert.equal(response.status, 200);
  assert.match(await response.text(), /Live presentatie laden/i);
});

test("ships the display service worker for offline reloads of the venue screens", async () => {
  const worker = await readFile(new URL("display-sw.js", outDir), "utf8");
  assert.match(
    worker,
    /DISPLAY_PAGES = \["presentatie\/", "toernooi\/", "beheer\/wedstrijden\/", "beheer\/planning\/"\]/,
  );
  // API data is never cached by the worker; only build files, the two pages and uploads.
  assert.doesNotMatch(worker, /api\/public/);
  const hook = await readFile(new URL("../app/components/shared/useDisplayServiceWorker.ts", import.meta.url), "utf8");
  assert.match(hook, /display-sw\.js/);
  for (const file of [
    "LivePresentation/LivePresentation.hooks.ts",
    "PublicTournament/PublicTournament.hooks.ts",
    "Matches/Matches.hooks.ts",
    "Schedule/Schedule.hooks.ts",
  ]) {
    const source = await readFile(new URL(`../app/components/${file}`, import.meta.url), "utf8");
    assert.match(source, /useDisplayServiceWorker\(\)/);
  }
});

test("pre-renders the public tournament page", async () => {
  const response = await render("/toernooi");
  assert.equal(response.status, 200);
  assert.match(await response.text(), /Toernooipagina laden/i);
});

test("keeps secure player links single-use and enumeration-safe", async () => {
  const [auth, router, hooks] = await Promise.all([
    readFile(new URL("../backend/src/Auth.php", import.meta.url), "utf8"),
    readBackendSource(),
    readFile(new URL("../app/components/PlayerSelfService/PlayerSelfService.hooks.ts", import.meta.url), "utf8"),
  ]);
  assert.match(auth, /UPDATE player_access_tokens SET used_at = NOW\(\).*player_id = \?.*purpose = \?/s);
  assert.match(router, /POST.*api\/players\/access-link/s);
  assert.match(router, /Http::json\(\['sent' => true\], 202\)/);
  assert.match(router, /pat\.used_at IS NULL AND pat\.expires_at > NOW\(\)/);
  assert.match(router, /FOR UPDATE/);
  assert.match(router, /UPDATE player_access_tokens SET used_at = NOW\(\) WHERE id = \?/);
  assert.match(router, /player\.self_service_updated/);
  assert.match(hooks, /method: "PATCH"/);
  assert.match(hooks, /api\/players\/access-link/);
});

test("derives participant and round totals from tournament capacity", async () => {
  const [overview, registration, players] = await Promise.all([
    readFile(new URL("../app/components/Overview/Overview.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/components/Registration/Registration.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/components/Players/Players.tsx", import.meta.url), "utf8"),
  ]);
  assert.match(overview, /Math\.log2\(capacity\)/);
  assert.match(overview, /capacity - 1/);
  assert.match(registration, /\{roundCount\} rondes/);
  assert.match(players, /VAN \{capacity\} PLEKKEN/);
  assert.doesNotMatch(`${overview}\n${registration}\n${players}`, /8 rondes|van 255|VAN 256 PLEKKEN/i);
});

test("keeps registration configuration and validation wired to the API", async () => {
  const [
    appHooks,
    registrationHooks,
    waitlistHooks,
    loginHooks,
    playerHooks,
    settingsHooks,
    sponsorHooks,
    drawHooks,
    matchHooks,
    scheduleHooks,
    presentationHooks,
    communicationHooks,
    publicTournamentHooks,
    modalHooks,
    router,
    schema,
  ] = await Promise.all([
    readFile(new URL("../app/components/TournamentApp/TournamentApp.hooks.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/components/Registration/Registration.hooks.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/components/Registration/WaitlistForm.hooks.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/components/Login/Login.hooks.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/components/Players/Players.hooks.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/components/Settings/Settings.hooks.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/components/Sponsors/Sponsors.hooks.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/components/Draw/Draw.hooks.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/components/Matches/Matches.hooks.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/components/Schedule/Schedule.hooks.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/components/Presentation/Presentation.hooks.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/components/Communications/Communications.hooks.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/components/PublicTournament/PublicTournament.hooks.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/components/Modal/Modal.hooks.ts", import.meta.url), "utf8"),
    readBackendSource(),
    readFile(new URL("../backend/database/schema.sql", import.meta.url), "utf8"),
  ]);

  assert.match(appHooks, /\/api\/public\/tournament/);
  assert.match(registrationHooks, /\/api\/registrations/);
  assert.match(registrationHooks, /invitation_token/);
  assert.doesNotMatch(await (await render("/inschrijven")).text(), /Beheeromgeving →/);
  assert.match(waitlistHooks, /\/api\/waitlist/);
  assert.match(loginHooks, /\/api\/auth\/login/);
  assert.match(playerHooks, /\/api\/admin\/players/);
  assert.match(playerHooks, /check-in/);
  assert.match(playerHooks, /players\/export/);
  assert.match(playerHooks, /format=\$\{format\}/);
  assert.match(playerHooks, /matchpoint-deelnemers\.\$\{format\}/);
  assert.match(playerHooks, /admin\/waitlist/);
  assert.match(appHooks, /window\.history\.pushState/);
  assert.match(appHooks, /popstate/);
  assert.match(registrationHooks, /date_of_birth/);
  assert.match(registrationHooks, /singles_rating/);
  assert.match(registrationHooks, /doubles_rating/);
  assert.match(settingsHooks, /\/api\/admin\/tournaments/);
  assert.match(settingsHooks, /\/courts/);
  assert.match(settingsHooks, /surface/);
  assert.match(sponsorHooks, /sponsor-tiers/);
  assert.match(sponsorHooks, /player_limit_override/);
  assert.match(sponsorHooks, /useState<SponsorsTab>\("sponsors"\)/);
  assert.match(sponsorHooks, /sponsors\/\$\{result\.sponsor_id\}\/logo/);
  assert.match(router, /tournament\.settings_updated/);
  assert.match(router, /court\.created/);
  assert.match(router, /application\/vnd\.openxmlformats-officedocument\.spreadsheetml\.sheet/);
  assert.match(drawHooks, /\/draw\/publish/);
  assert.match(matchHooks, /\/matches\/\$\{selected\.match\.id\}\/\$\{path\}/);
  assert.match(matchHooks, /expected_winner_id: selected\.match\.winner_id/);
  assert.match(matchHooks, /usePolledResource</);
  assert.match(drawHooks, /\/draw\/reset/);
  assert.match(scheduleHooks, /\/schedule\/plan/);
  assert.match(scheduleHooks, /\/schedule\/swap/);
  assert.match(presentationHooks, /\/slides\/upload/);
  assert.match(presentationHooks, /\/slides\/reorder/);
  assert.match(communicationHooks, /\/api\/admin\/emails\/broadcast/);
  assert.match(publicTournamentHooks, /\/api\/public\/tournament-page/);
  assert.match(router, /publicTournamentPagePayload/);
  assert.match(router, /email\.broadcast_queued/);
  assert.match(modalHooks, /event\.key !== "Escape"/);
  assert.match(modalHooks, /openModals\.at\(-1\)/);
  assert.match(router, /draw\.saved/);
  assert.match(router, /draw\.published/);
  assert.match(router, /draw\.capacity_changed/);
  assert.match(router, /match\.winner_selected/);
  assert.match(router, /match\.winner_corrected/);
  assert.match(router, /clearDownstreamResult/);
  assert.match(router, /rounds_created/);
  assert.match(router, /schedule\.round_planned/);
  assert.match(router, /schedule\.items_swapped/);
  assert.match(router, /break_every_minutes/);
  assert.match(schema, /is_automatic BOOLEAN/);
  assert.match(router, /presentation\.image_uploaded/);
  assert.match(router, /featured_round/);
  assert.match(schema, /CREATE TABLE draws/);
  assert.match(schema, /CREATE TABLE draw_slots/);
  assert.match(router, /UPDATE courts SET name = \?, surface = \?/);
  assert.match(router, /minimaal 18 jaar/);
  assert.match(router, /payment_reservation_expires_at/);
  assert.match(router, /reconcileMolliePayment/);
  assert.match(router, /payment_confirmation/);
  assert.match(router, /staff\.status_changed/);
  assert.match(router, /\/api\/admin\/staff/);
  assert.match(schema, /CREATE TABLE tournaments/);
  assert.match(schema, /CREATE TABLE user_sessions/);
  assert.match(schema, /Hoofdsponsor/);
  assert.match(schema, /cost_cents INT UNSIGNED/);
  assert.match(schema, /included_players SMALLINT UNSIGNED/);
  assert.match(router, /sponsor_package\.updated/);
  assert.match(router, /assertSponsorPlayerCapacity/);
  assert.match(router, /reservedSponsorSpots/);
  assert.match(router, /public_spots_available/);
  assert.match(router, /waitlist\.invited/);
  assert.match(router, /waitlist_invitation/);
  assert.match(router, /sponsor\.logo_uploaded/);
  // SVG logos go through the allowlist sanitiser (covered in tests/backend-units.test.php).
  assert.match(router, /SvgSanitizer::sanitize/);
});
