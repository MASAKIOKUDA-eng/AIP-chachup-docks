// ログイン・ログアウト（Cognito の認可コードフロー + PKCE を Lambda 側で処理する BFF 方式）
// トークンはブラウザに渡さない。ブラウザには HttpOnly の Cookie でセッション ID だけを渡す。
import { createHash } from "node:crypto";
import {
  HttpError, OAUTH_COOKIE, SESSION_COOKIE, assertSameOriginJson, clearCookie, errorResponse, getCookie,
  isToken, json, randomToken, redirect, safeEqual, setCookie, sha256b64url,
} from "./http.mjs";
import { currentSession } from "./session.mjs";

const OAUTH_COOKIE_MAX_AGE = 600;

function b64urlJson(part) {
  return JSON.parse(Buffer.from(part, "base64url").toString("utf8"));
}

// トークンエンドポイントから TLS で直接受け取った ID トークンなので、
// 署名の代わりに発行者・宛先・用途・期限・nonce を確かめる（OpenID Connect Core 3.1.3.7）
export function verifyIdTokenClaims(idToken, cfg, nonce, nowMs) {
  const parts = String(idToken || "").split(".");
  if (parts.length !== 3) throw new HttpError(401, "bad_id_token");
  let c;
  try { c = b64urlJson(parts[1]); } catch { throw new HttpError(401, "bad_id_token"); }
  const aud = Array.isArray(c.aud) ? c.aud : [c.aud];
  if (c.iss !== cfg.issuer || !aud.includes(cfg.clientId) || c.token_use !== "id" ||
      typeof c.exp !== "number" || c.exp * 1000 <= nowMs || typeof c.sub !== "string" || !c.sub ||
      typeof c.nonce !== "string" || !safeEqual(c.nonce, nonce)) {
    throw new HttpError(401, "bad_id_token");
  }
  return c.sub;
}

export function createAuthHandler({ getConfig, stores, fetchImpl = fetch, now = () => Date.now(), log = console }) {
  const callbackUrl = (cfg) => cfg.siteOrigin + "/api/auth/callback";

  async function login(cfg) {
    const state = randomToken();
    const verifier = randomToken(48);
    const nonce = randomToken();
    const challenge = createHash("sha256").update(verifier).digest("base64url");
    const q = new URLSearchParams({
      response_type: "code",
      client_id: cfg.clientId,
      redirect_uri: callbackUrl(cfg),
      scope: "openid",
      state,
      nonce,
      code_challenge: challenge,
      code_challenge_method: "S256",
    });
    return redirect(`https://${cfg.cognitoDomain}/oauth2/authorize?${q}`, [
      setCookie(OAUTH_COOKIE, `${state}.${verifier}.${nonce}`, OAUTH_COOKIE_MAX_AGE),
    ]);
  }

  async function callback(event, cfg) {
    const fail = () => redirect(cfg.siteOrigin + "/records.html#login-failed", [clearCookie(OAUTH_COOKIE)]);
    const qs = event.queryStringParameters || {};
    const saved = (getCookie(event, OAUTH_COOKIE) || "").split(".");
    if (saved.length !== 3 || !saved.every((p) => isToken(p))) return fail();
    const [state, verifier, nonce] = saved;
    if (!isToken(qs.state) || !safeEqual(qs.state, state)) return fail();
    if (typeof qs.code !== "string" || !/^[A-Za-z0-9_-]{8,256}$/.test(qs.code)) return fail();

    let sub;
    try {
      const res = await fetchImpl(`https://${cfg.cognitoDomain}/oauth2/token`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "authorization_code",
          client_id: cfg.clientId,
          code: qs.code,
          redirect_uri: callbackUrl(cfg),
          code_verifier: verifier,
        }).toString(),
        signal: AbortSignal.timeout(5000),
        redirect: "error",
      });
      if (!res.ok) { log.warn(JSON.stringify({ msg: "token_exchange_failed", status: res.status })); return fail(); }
      const tok = await res.json();
      sub = verifyIdTokenClaims(tok.id_token, cfg, nonce, now());
    } catch (e) {
      log.warn(JSON.stringify({ msg: "login_failed", reason: e instanceof HttpError ? e.code : "exception" }));
      return fail();
    }

    // ログインのたびに新しいセッション ID を発行する（セッション固定攻撃の対策）
    const old = await currentSession(event, stores, now());
    if (old) await stores.sessions.remove(old.idHash);
    const sid = randomToken(32);
    const maxAge = Math.floor(cfg.sessionHours * 3600);
    await stores.sessions.create(sha256b64url(sid), sub, Math.floor(now() / 1000) + maxAge);
    return redirect(cfg.siteOrigin + "/records.html#signed-in", [
      clearCookie(OAUTH_COOKIE),
      setCookie(SESSION_COOKIE, sid, maxAge),
    ]);
  }

  async function logout(event, cfg) {
    assertSameOriginJson(event, cfg.siteOrigin);
    const s = await currentSession(event, stores, now());
    if (s) await stores.sessions.remove(s.idHash);
    const q = new URLSearchParams({ client_id: cfg.clientId, logout_uri: cfg.siteOrigin + "/" });
    return json(200, { logoutUrl: `https://${cfg.cognitoDomain}/logout?${q}` }, [clearCookie(SESSION_COOKIE)]);
  }

  return async function handler(event) {
    try {
      const cfg = await getConfig();
      switch (event.routeKey) {
        case "GET /api/auth/login": return await login(cfg);
        case "GET /api/auth/callback": return await callback(event, cfg);
        case "POST /api/auth/logout": return await logout(event, cfg);
        default: throw new HttpError(404, "not_found");
      }
    } catch (e) {
      if (!(e instanceof HttpError)) log.error(JSON.stringify({ msg: "auth_error", name: e && e.name }));
      return errorResponse(e);
    }
  };
}
