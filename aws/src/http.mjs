// HTTP API（ペイロード 2.0）の入出力の共通処理
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

export const SESSION_COOKIE = "__Host-aip_sid";
export const OAUTH_COOKIE = "__Host-aip_oauth";
export const MAX_BODY_BYTES = 16 * 1024;

const BASE_HEADERS = {
  "cache-control": "no-store",
  "x-content-type-options": "nosniff",
};

export class HttpError extends Error {
  constructor(status, code) {
    super(code);
    this.status = status;
    this.code = code;
  }
}

export function json(status, body, cookies) {
  const res = {
    statusCode: status,
    headers: { ...BASE_HEADERS, "content-type": "application/json; charset=utf-8" },
    body: JSON.stringify(body),
  };
  if (cookies && cookies.length) res.cookies = cookies;
  return res;
}

export function redirect(location, cookies) {
  const res = { statusCode: 302, headers: { ...BASE_HEADERS, location }, body: "" };
  if (cookies && cookies.length) res.cookies = cookies;
  return res;
}

export function errorResponse(err) {
  if (err instanceof HttpError) return json(err.status, { error: err.code });
  return json(500, { error: "internal_error" });
}

// event.cookies（"name=value" の配列）から値を取り出す
export function getCookie(event, name) {
  const list = Array.isArray(event.cookies) ? event.cookies : [];
  for (const c of list) {
    const i = c.indexOf("=");
    if (i > 0 && c.slice(0, i).trim() === name) return c.slice(i + 1).trim();
  }
  return null;
}

// __Host- の接頭辞の Cookie は Secure・Path=/・Domain なしが必須
export function setCookie(name, value, maxAgeSec) {
  return `${name}=${value}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSec}`;
}
export function clearCookie(name) {
  return `${name}=; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=0`;
}

export function header(event, name) {
  const h = event.headers || {};
  return h[name.toLowerCase()] ?? null;
}

// 状態を変える要求は、サイトと同じオリジンからの JSON だけを受け付ける（CSRF 対策）
export function assertSameOriginJson(event, siteOrigin, { requireJson = true } = {}) {
  if (header(event, "origin") !== siteOrigin) throw new HttpError(403, "bad_origin");
  if (requireJson) {
    const ct = (header(event, "content-type") || "").split(";")[0].trim().toLowerCase();
    if (ct !== "application/json") throw new HttpError(415, "unsupported_media_type");
  }
}

export function parseJsonBody(event) {
  let raw = event.body || "";
  if (event.isBase64Encoded) raw = Buffer.from(raw, "base64").toString("utf8");
  if (Buffer.byteLength(raw, "utf8") > MAX_BODY_BYTES) throw new HttpError(413, "body_too_large");
  try {
    const v = JSON.parse(raw);
    if (v === null || typeof v !== "object" || Array.isArray(v)) throw new Error("not object");
    return v;
  } catch {
    throw new HttpError(400, "invalid_json");
  }
}

export function randomToken(bytes = 32) {
  return randomBytes(bytes).toString("base64url");
}

export function sha256b64url(s) {
  return createHash("sha256").update(s).digest("base64url");
}

export function safeEqual(a, b) {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && timingSafeEqual(x, y);
}

// Cookie の値として安全な形（base64url）か
export function isToken(v, min = 20, max = 128) {
  return typeof v === "string" && v.length >= min && v.length <= max && /^[A-Za-z0-9_-]+$/.test(v);
}
