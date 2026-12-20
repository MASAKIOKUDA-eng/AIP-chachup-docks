// ローカル確認用のサーバー（AWS なしで、画面と API の動きを確かめる）
//   node aws/local/dev-server.mjs   → http://localhost:8788/
// - 127.0.0.1 だけで待ち受ける。データはメモリに置き、終了すると消える。
// - Cognito の代わりに、/api/auth/login で「dev-user」としてすぐにログインする。本番では使わないこと。
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { createAuthHandler } from "../src/auth.mjs";
import { SESSION_COOKIE, randomToken, redirect, setCookie, sha256b64url } from "../src/http.mjs";
import { createRecordsHandler } from "../src/records.mjs";
import { memoryStores } from "../src/store.mjs";

const PORT = Number(process.env.PORT || 8788);
const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const PUBLIC = ["index.html", "quiz.html", "guide.html", "records.html", "css/", "js/", "data/"];
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8" };

const cfg = {
  siteOrigin: `http://localhost:${PORT}`,
  cognitoDomain: "cognito.invalid",
  clientId: "local",
  issuer: "https://cognito.invalid",
  sessionHours: 12,
};
const getConfig = async () => cfg;
const stores = memoryStores();
const auth = createAuthHandler({ getConfig, stores });
const records = createRecordsHandler({ getConfig, stores });

async function devLogin() {
  const sid = randomToken(32);
  await stores.sessions.create(sha256b64url(sid), "dev-user", Math.floor(Date.now() / 1000) + 12 * 3600);
  return redirect("/records.html#signed-in", [setCookie(SESSION_COOKIE, sid, 12 * 3600)]);
}

function toEvent(req, path, query, body) {
  const headers = {};
  for (const [k, v] of Object.entries(req.headers)) headers[k.toLowerCase()] = Array.isArray(v) ? v.join(",") : v;
  return {
    routeKey: `${req.method} ${path}`,
    rawPath: path,
    headers,
    cookies: headers.cookie ? headers.cookie.split(/;\s*/) : [],
    queryStringParameters: Object.fromEntries(query),
    body,
    isBase64Encoded: false,
  };
}

function send(res, r) {
  const h = { ...r.headers };
  if (r.cookies) h["set-cookie"] = r.cookies;
  res.writeHead(r.statusCode, h);
  res.end(r.body || "");
}

createServer(async (req, res) => {
  try {
    const url = new URL(req.url, cfg.siteOrigin);
    const path = url.pathname;
    if (path.startsWith("/api/")) {
      let body = "";
      for await (const chunk of req) { body += chunk; if (body.length > 64 * 1024) { res.writeHead(413).end(); return; } }
      if (req.method === "GET" && path === "/api/auth/login") return send(res, await devLogin());
      const ev = toEvent(req, path, url.searchParams, body);
      if (path === "/api/auth/logout") {
        const r = await auth(ev);
        if (r.statusCode === 200) r.body = JSON.stringify({ logoutUrl: "/" });
        return send(res, r);
      }
      return send(res, await records(ev));
    }
    const rel = normalize(decodeURIComponent(path === "/" ? "/index.html" : path)).replace(/^[/\\]+/, "");
    const file = join(ROOT, rel);
    if (!file.startsWith(ROOT) || rel.includes(".." + sep) || !PUBLIC.some((p) => rel === p || (p.endsWith("/") && rel.startsWith(p))) || !TYPES[extname(rel)]) {
      res.writeHead(404, { "content-type": "text/plain" }).end("not found");
      return;
    }
    const data = await readFile(file);
    res.writeHead(200, { "content-type": TYPES[extname(rel)], "cache-control": "no-store", "x-content-type-options": "nosniff" });
    res.end(data);
  } catch (e) {
    res.writeHead(e && e.code === "ENOENT" ? 404 : 500, { "content-type": "text/plain" }).end("error");
  }
}).listen(PORT, "127.0.0.1", () => console.log(`http://localhost:${PORT}/`));
