// 学習記録の API。ログインのセッションから利用者を決め、本人の記録だけを読み書きする
import { HttpError, assertSameOriginJson, errorResponse, json, parseJsonBody } from "./http.mjs";
import { currentSession, publicUserId } from "./session.mjs";

const MAX_SETS = 10;          // 回の上限
const MAX_PER_SET = 100;      // 1 回あたりの問題数の上限
const MAX_ANSWERS = 50;       // 1 回の送信で受け付ける解答の数
const MAX_IMPORT = 100;       // 1 回の取り込みで受け付ける問題の数
const MAX_SESSIONS_LIST = 100;
const DAY = 86400000;

const isInt = (v, min, max) => Number.isInteger(v) && v >= min && v <= max;
const isId = (v) => typeof v === "string" && /^[A-Za-z0-9_-]{16,64}$/.test(v);

export function isQuestionId(v) {
  const m = typeof v === "string" && /^([1-9]\d?)-(\d{2,3})$/.exec(v);
  return !!m && isInt(Number(m[1]), 1, MAX_SETS) && isInt(Number(m[2]), 1, MAX_PER_SET);
}

function onlyKeys(o, keys) {
  return o && typeof o === "object" && !Array.isArray(o) && Object.keys(o).every((k) => keys.includes(k));
}

function validTime(at, nowMs) {
  return isInt(at, nowMs - 30 * DAY, nowMs + 5 * 60000);
}

export function validateAnswers(body, nowMs) {
  const list = body.answers;
  if (!onlyKeys(body, ["answers"]) || !Array.isArray(list) || list.length < 1 || list.length > MAX_ANSWERS) {
    throw new HttpError(400, "invalid_answers");
  }
  return list.map((a) => {
    if (!onlyKeys(a, ["id", "q", "ok", "at"]) || !isId(a.id) || !isQuestionId(a.q) ||
        typeof a.ok !== "boolean" || !validTime(a.at, nowMs)) {
      throw new HttpError(400, "invalid_answers");
    }
    return { id: a.id, q: a.q, ok: a.ok, at: a.at };
  });
}

export function validateImport(body) {
  const items = body.items;
  if (!onlyKeys(body, ["items"]) || !items || typeof items !== "object" || Array.isArray(items)) {
    throw new HttpError(400, "invalid_import");
  }
  const keys = Object.keys(items);
  if (keys.length < 1 || keys.length > MAX_IMPORT) throw new HttpError(400, "invalid_import");
  return keys.map((qid) => {
    const r = items[qid];
    if (!isQuestionId(qid) || !onlyKeys(r, ["tries", "correct", "last"]) || !isInt(r.tries, 1, 10000) ||
        !isInt(r.correct, 0, r.tries) || typeof r.last !== "boolean") {
      throw new HttpError(400, "invalid_import");
    }
    return [qid, { tries: r.tries, correct: r.correct, last: r.last }];
  });
}

export function validateSession(body, nowMs) {
  const s = body;
  const okLabel = typeof s.label === "string" && s.label.length <= 40 && !/[\u0000-\u001f\u007f<>]/.test(s.label);
  if (!onlyKeys(s, ["id", "at", "set", "mode", "label", "total", "correct", "domains"]) || !isId(s.id) ||
      !validTime(s.at, nowMs) || !isInt(s.set, 1, MAX_SETS) || !["all", "ten"].includes(s.mode) || !okLabel ||
      !isInt(s.total, 1, MAX_PER_SET * 5) || !isInt(s.correct, 0, s.total) ||
      !s.domains || typeof s.domains !== "object" || Array.isArray(s.domains)) {
    throw new HttpError(400, "invalid_session");
  }
  const domains = {};
  for (const [k, v] of Object.entries(s.domains)) {
    if (!/^[1-9]$/.test(k) || !Array.isArray(v) || v.length !== 2 || !isInt(v[1], 1, s.total) || !isInt(v[0], 0, v[1])) {
      throw new HttpError(400, "invalid_session");
    }
    domains[k] = [v[0], v[1]];
  }
  return { id: s.id, at: s.at, set: s.set, mode: s.mode, label: s.label, total: s.total, correct: s.correct, domains };
}

export function createRecordsHandler({ getConfig, stores, now = () => Date.now(), log = console }) {
  async function requireUser(event) {
    const s = await currentSession(event, stores, now());
    if (!s) throw new HttpError(401, "unauthorized");
    return s.sub;
  }

  return async function handler(event) {
    try {
      const cfg = await getConfig();
      const write = () => assertSameOriginJson(event, cfg.siteOrigin);
      switch (event.routeKey) {
        case "GET /api/me": {
          const s = await currentSession(event, stores, now());
          return json(200, s ? { signedIn: true, uid: publicUserId(s.sub) } : { signedIn: false });
        }
        case "GET /api/history": {
          const sub = await requireUser(event);
          return json(200, { items: await stores.records.history(sub) });
        }
        case "POST /api/answers": {
          write();
          const sub = await requireUser(event);
          const list = validateAnswers(parseJsonBody(event), now());
          for (const a of list) await stores.records.addAnswer(sub, a);
          return json(200, { saved: list.length });
        }
        case "POST /api/import": {
          write();
          const sub = await requireUser(event);
          const list = validateImport(parseJsonBody(event));
          for (const [qid, r] of list) await stores.records.importEntry(sub, qid, r);
          return json(200, { imported: list.length });
        }
        case "GET /api/sessions": {
          const sub = await requireUser(event);
          return json(200, { items: await stores.records.sessions(sub, MAX_SESSIONS_LIST) });
        }
        case "POST /api/sessions": {
          write();
          const sub = await requireUser(event);
          await stores.records.addSession(sub, validateSession(parseJsonBody(event), now()));
          return json(200, { saved: 1 });
        }
        case "DELETE /api/records": {
          assertSameOriginJson(event, cfg.siteOrigin, { requireJson: false });
          const sub = await requireUser(event);
          return json(200, { deleted: await stores.records.removeAll(sub) });
        }
        default:
          throw new HttpError(404, "not_found");
      }
    } catch (e) {
      if (!(e instanceof HttpError)) log.error(JSON.stringify({ msg: "records_error", name: e && e.name }));
      return errorResponse(e);
    }
  };
}
