// ログインのセッション。Cookie には推測できない乱数を入れ、DynamoDB にはそのハッシュだけを保存する
import { SESSION_COOKIE, getCookie, isToken, sha256b64url } from "./http.mjs";

export async function currentSession(event, stores, nowMs) {
  const sid = getCookie(event, SESSION_COOKIE);
  if (!isToken(sid, 40, 64)) return null;
  const s = await stores.sessions.get(sha256b64url(sid));
  if (!s || s.exp * 1000 <= nowMs) return null; // TTL の削除は遅れることがあるので期限も確かめる
  return { sub: s.sub, idHash: sha256b64url(sid) };
}

// 画面で利用者を見分けるための値（Cognito の sub そのものは返さない）
export function publicUserId(sub) {
  return sha256b64url("aip-uid:" + sub).slice(0, 16);
}
