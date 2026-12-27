// node --test aws/test
import assert from "node:assert/strict";
import { test } from "node:test";
import { createAuthHandler, verifyIdTokenClaims } from "../src/auth.mjs";
import { OAUTH_COOKIE, SESSION_COOKIE, sha256b64url } from "../src/http.mjs";
import { createRecordsHandler, isQuestionId } from "../src/records.mjs";
import { dynamoStores, memoryStores } from "../src/store.mjs";

const NOW = Date.UTC(2026, 11, 16, 0, 0, 0);
const cfg = {
  siteOrigin: "https://d111.cloudfront.net",
  cognitoDomain: "aip.auth.ap-northeast-1.amazoncognito.com",
  clientId: "client123",
  issuer: "https://cognito-idp.ap-northeast-1.amazonaws.com/ap-northeast-1_X",
  sessionHours: 12,
};
const quiet = { warn() {}, error() {} };
const getConfig = async () => cfg;
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const idToken = (claims) => `${b64({ alg: "RS256" })}.${b64(claims)}.sig`;
const cookieValue = (res, name) => {
  const c = (res.cookies || []).find((x) => x.startsWith(name + "="));
  return c ? c.slice(name.length + 1).split(";")[0] : null;
};

function setup() {
  const stores = memoryStores();
  let tokenClaims;
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    return { ok: true, status: 200, json: async () => ({ id_token: idToken(tokenClaims()) }) };
  };
  const auth = createAuthHandler({ getConfig, stores, fetchImpl, now: () => NOW, log: quiet });
  const api = createRecordsHandler({ getConfig, stores, now: () => NOW, log: quiet });
  return { stores, auth, api, calls, setClaims: (f) => { tokenClaims = f; } };
}

async function signIn(t, sub = "user-1") {
  const login = await t.auth({ routeKey: "GET /api/auth/login" });
  assert.equal(login.statusCode, 302);
  const loc = new URL(login.headers.location);
  assert.equal(loc.host, cfg.cognitoDomain);
  assert.equal(loc.searchParams.get("code_challenge_method"), "S256");
  const oauth = cookieValue(login, OAUTH_COOKIE);
  const nonce = oauth.split(".")[2];
  t.setClaims(() => ({ iss: cfg.issuer, aud: cfg.clientId, token_use: "id", exp: NOW / 1000 + 300, sub, nonce }));
  const cb = await t.auth({
    routeKey: "GET /api/auth/callback",
    queryStringParameters: { code: "abcdefgh1234", state: loc.searchParams.get("state") },
    cookies: [`${OAUTH_COOKIE}=${oauth}`],
  });
  assert.equal(cb.statusCode, 302);
  assert.equal(cb.headers.location, cfg.siteOrigin + "/records.html#signed-in");
  const sid = cookieValue(cb, SESSION_COOKIE);
  assert.ok(sid && sid.length >= 40);
  assert.match(cb.cookies.find((c) => c.startsWith(SESSION_COOKIE)), /HttpOnly; SameSite=Lax/);
  return sid;
}

const req = (sid, routeKey, body, headers = {}) => ({
  routeKey,
  cookies: sid ? [`${SESSION_COOKIE}=${sid}`] : [],
  headers: { origin: cfg.siteOrigin, "content-type": "application/json", ...headers },
  body: body === undefined ? undefined : JSON.stringify(body),
});
const parse = (res) => JSON.parse(res.body);

test("login stores only the hash of the session id", async () => {
  const t = setup();
  const sid = await signIn(t);
  assert.ok(t.stores._raw.ses.has(sha256b64url(sid)));
  assert.ok(!t.stores._raw.ses.has(sid));
  const tokenCall = t.calls[0];
  assert.equal(tokenCall.url, `https://${cfg.cognitoDomain}/oauth2/token`);
  assert.match(tokenCall.init.body, /code_verifier=/);
});

test("callback rejects a state mismatch and a missing oauth cookie", async () => {
  const t = setup();
  const login = await t.auth({ routeKey: "GET /api/auth/login" });
  const oauth = cookieValue(login, OAUTH_COOKIE);
  const bad = await t.auth({
    routeKey: "GET /api/auth/callback",
    queryStringParameters: { code: "abcdefgh1234", state: "x".repeat(43) },
    cookies: [`${OAUTH_COOKIE}=${oauth}`],
  });
  assert.equal(bad.headers.location, cfg.siteOrigin + "/records.html#login-failed");
  const none = await t.auth({ routeKey: "GET /api/auth/callback", queryStringParameters: { code: "abcdefgh1234", state: "y".repeat(43) } });
  assert.equal(none.headers.location, cfg.siteOrigin + "/records.html#login-failed");
  assert.equal(t.calls.length, 0, "token endpoint must not be called");
});

test("id token claims are checked", () => {
  const good = { iss: cfg.issuer, aud: cfg.clientId, token_use: "id", exp: NOW / 1000 + 60, sub: "s", nonce: "n".repeat(43) };
  assert.equal(verifyIdTokenClaims(idToken(good), cfg, "n".repeat(43), NOW), "s");
  for (const patch of [{ iss: "https://evil" }, { aud: "other" }, { token_use: "access" }, { exp: NOW / 1000 - 1 }, { nonce: "m".repeat(43) }, { sub: "" }]) {
    assert.throws(() => verifyIdTokenClaims(idToken({ ...good, ...patch }), cfg, "n".repeat(43), NOW));
  }
});

test("records require a session and are separated per user", async () => {
  const t = setup();
  assert.equal((await t.api(req(null, "GET /api/history"))).statusCode, 401);
  assert.deepEqual(parse(await t.api(req(null, "GET /api/me"))), { signedIn: false });
  assert.equal((await t.api(req("forged".repeat(8), "GET /api/history"))).statusCode, 401);

  const a = await signIn(t, "alice");
  const b = await signIn(t, "bob");
  const ans = { answers: [{ id: "evt-0000000000000001", q: "1-01", ok: true, at: NOW }] };
  assert.equal((await t.api(req(a, "POST /api/answers", ans))).statusCode, 200);
  // 同じ解答の再送は数えない
  await t.api(req(a, "POST /api/answers", ans));
  assert.deepEqual(parse(await t.api(req(a, "GET /api/history"))).items, { "1-01": { tries: 1, correct: 1, last: true } });
  assert.deepEqual(parse(await t.api(req(b, "GET /api/history"))).items, {});
  const me = parse(await t.api(req(a, "GET /api/me")));
  assert.equal(me.signedIn, true);
  assert.ok(!JSON.stringify(me).includes("alice"));
});

test("writes are rejected from another origin or without JSON", async () => {
  const t = setup();
  const sid = await signIn(t);
  const ans = { answers: [{ id: "evt-0000000000000001", q: "1-01", ok: true, at: NOW }] };
  assert.equal((await t.api(req(sid, "POST /api/answers", ans, { origin: "https://evil.example" }))).statusCode, 403);
  assert.equal((await t.api(req(sid, "POST /api/answers", ans, { origin: undefined }))).statusCode, 403);
  assert.equal((await t.api(req(sid, "POST /api/answers", ans, { "content-type": "text/plain" }))).statusCode, 415);
  assert.equal((await t.api(req(sid, "DELETE /api/records", undefined, { origin: "https://evil.example" }))).statusCode, 403);
  assert.equal((await t.auth(req(sid, "POST /api/auth/logout", {}, { origin: "https://evil.example" }))).statusCode, 403);
});

test("input validation", async () => {
  const t = setup();
  const sid = await signIn(t);
  const bad = [
    { answers: [] },
    { answers: [{ id: "short", q: "1-01", ok: true, at: NOW }] },
    { answers: [{ id: "evt-0000000000000001", q: "<script>", ok: true, at: NOW }] },
    { answers: [{ id: "evt-0000000000000001", q: "1-01", ok: "yes", at: NOW }] },
    { answers: [{ id: "evt-0000000000000001", q: "1-01", ok: true, at: NOW + 3600000 }] },
    { answers: [{ id: "evt-0000000000000001", q: "1-01", ok: true, at: NOW, extra: 1 }] },
    { answers: Array.from({ length: 51 }, (_, i) => ({ id: "evt-00000000000000" + String(i).padStart(2, "0"), q: "1-01", ok: true, at: NOW })) },
    { answers: [], __proto__: { x: 1 } },
  ];
  for (const b of bad) assert.equal((await t.api(req(sid, "POST /api/answers", b))).statusCode, 400, JSON.stringify(b));
  const big = { ...req(sid, "POST /api/answers"), body: "{" + " ".repeat(17000) + "}" };
  assert.equal((await t.api(big)).statusCode, 413);
  assert.equal((await t.api({ ...req(sid, "POST /api/answers"), body: "[1]" })).statusCode, 400);
  assert.ok(isQuestionId("6-75") && isQuestionId("10-100") && !isQuestionId("0-01") && !isQuestionId("1-1") && !isQuestionId("11-01"));

  const ses = { id: "ses-0000000000000001", at: NOW, set: 1, mode: "ten", label: "おまかせ", total: 10, correct: 7, domains: { 1: [3, 4], 2: [4, 6] } };
  assert.equal((await t.api(req(sid, "POST /api/sessions", ses))).statusCode, 200);
  for (const patch of [{ label: "<img>" }, { correct: 11 }, { mode: "x" }, { domains: { 1: [5, 4] } }, { domains: { a: [1, 1] } }]) {
    assert.equal((await t.api(req(sid, "POST /api/sessions", { ...ses, ...patch }))).statusCode, 400, JSON.stringify(patch));
  }
  const list = parse(await t.api(req(sid, "GET /api/sessions"))).items;
  assert.equal(list.length, 1);
  assert.equal(list[0].correct, 7);
});

test("import, reset and logout", async () => {
  const t = setup();
  const sid = await signIn(t);
  assert.equal((await t.api(req(sid, "POST /api/import", { items: { "2-10": { tries: 3, correct: 1, last: false } } }))).statusCode, 200);
  assert.equal((await t.api(req(sid, "POST /api/import", { items: { "2-10": { tries: 1, correct: 2, last: false } } }))).statusCode, 400);
  assert.deepEqual(parse(await t.api(req(sid, "GET /api/history"))).items["2-10"], { tries: 3, correct: 1, last: false });
  assert.equal(parse(await t.api(req(sid, "DELETE /api/records", undefined, { "content-type": undefined }))).deleted, 1);
  assert.deepEqual(parse(await t.api(req(sid, "GET /api/history"))).items, {});

  const out = await t.auth(req(sid, "POST /api/auth/logout", {}));
  assert.equal(out.statusCode, 200);
  assert.match(parse(out).logoutUrl, /^https:\/\/aip\.auth\.ap-northeast-1\.amazoncognito\.com\/logout\?client_id=client123&logout_uri=/);
  assert.match(out.cookies[0], /Max-Age=0/);
  assert.equal((await t.api(req(sid, "GET /api/history"))).statusCode, 401);
});

test("expired sessions are rejected even before TTL removal", async () => {
  const t = setup();
  const sid = await signIn(t);
  const later = createRecordsHandler({ getConfig, stores: t.stores, now: () => NOW + 13 * 3600000, log: quiet });
  assert.equal((await later(req(sid, "GET /api/history"))).statusCode, 401);
});

test("dynamo store builds scoped, idempotent commands", async () => {
  const sent = [];
  class Cmd { constructor(input) { this.input = input; this.name = this.constructor.name; } }
  const sdk = {};
  for (const n of ["PutItemCommand", "GetItemCommand", "DeleteItemCommand", "QueryCommand", "UpdateItemCommand", "BatchWriteItemCommand"]) {
    sdk[n] = class extends Cmd {};
    Object.defineProperty(sdk[n], "name", { value: n });
  }
  const client = {
    async send(c) {
      sent.push(c);
      if (c.constructor.name === "QueryCommand") return { Items: [{ pk: { S: "U#u" }, sk: { S: "Q#1-01" }, tries: { N: "2" }, correct: { N: "1" }, last: { BOOL: true } }] };
      if (c.constructor.name === "BatchWriteItemCommand") return { UnprocessedItems: {} };
      if (c.constructor.name === "UpdateItemCommand" && c.input.ExpressionAttributeValues[":ev"]?.S === "dup") {
        const e = new Error("x"); e.name = "ConditionalCheckFailedException"; throw e;
      }
      return {};
    },
  };
  const s = dynamoStores({ client, sdk, sessionsTable: "S", recordsTable: "R" });
  assert.deepEqual(await s.records.history("u"), { "1-01": { tries: 2, correct: 1, last: true } });
  assert.equal(sent[0].input.ExpressionAttributeValues[":pk"].S, "U#u");
  await s.records.addAnswer("u", { id: "dup", q: "1-01", ok: true, at: NOW }); // 例外を握りつぶす
  assert.match(sent[1].input.ConditionExpression, /ev <> :ev/);
  assert.equal(await s.records.removeAll("u"), 1);
  assert.equal(sent.at(-1).input.RequestItems.R[0].DeleteRequest.Key.pk.S, "U#u");
});
