// データの保存先。DynamoDB の実装と、テスト・ローカル確認用のメモリの実装

const SESSION_TTL_DAYS = 400; // 演習の結果は 400 日で自動的に消す（項目数の上限の代わり）

const userKey = (sub) => "U#" + sub;
const qKey = (qid) => "Q#" + qid;
const sesKey = (at, id) => "S#" + String(at).padStart(13, "0") + "#" + id;

function toSession(item) {
  return {
    id: item.sid, at: item.at, set: item.set, mode: item.mode, label: item.label,
    total: item.total, correct: item.correct, domains: item.domains,
  };
}

// ---- DynamoDB ----
// sdk には @aws-sdk/client-dynamodb のコマンドのクラスを渡す（テストで差し替えられるように）
export function dynamoStores({ client, sdk, sessionsTable, recordsTable }) {
  const S = (v) => ({ S: String(v) });
  const N = (v) => ({ N: String(v) });

  const sessions = {
    async create(idHash, sub, exp) {
      await client.send(new sdk.PutItemCommand({
        TableName: sessionsTable,
        Item: { pk: S(idHash), sub: S(sub), exp: N(exp) },
        ConditionExpression: "attribute_not_exists(pk)",
      }));
    },
    async get(idHash) {
      const r = await client.send(new sdk.GetItemCommand({
        TableName: sessionsTable, Key: { pk: S(idHash) }, ConsistentRead: true,
      }));
      if (!r.Item) return null;
      return { sub: r.Item.sub.S, exp: Number(r.Item.exp.N) };
    },
    async remove(idHash) {
      await client.send(new sdk.DeleteItemCommand({ TableName: sessionsTable, Key: { pk: S(idHash) } }));
    },
  };

  async function queryAll(sub, prefix, { desc = false, limit } = {}) {
    const items = [];
    let start;
    do {
      const r = await client.send(new sdk.QueryCommand({
        TableName: recordsTable,
        KeyConditionExpression: "pk = :pk AND begins_with(sk, :p)",
        ExpressionAttributeValues: { ":pk": S(userKey(sub)), ":p": S(prefix) },
        ScanIndexForward: !desc,
        ExclusiveStartKey: start,
        Limit: limit ? Math.min(limit - items.length, 1000) : undefined,
      }));
      items.push(...(r.Items || []));
      start = r.LastEvaluatedKey;
    } while (start && (!limit || items.length < limit));
    return items;
  }

  const records = {
    async history(sub) {
      const out = {};
      for (const it of await queryAll(sub, "Q#")) {
        out[it.sk.S.slice(2)] = {
          tries: Number(it.tries?.N || 0), correct: Number(it.correct?.N || 0), last: !!it.last?.BOOL,
        };
      }
      return out;
    },
    // 同じ解答（ev）を 2 回送っても数え直さない（再送のため）
    async addAnswer(sub, a) {
      try {
        await client.send(new sdk.UpdateItemCommand({
          TableName: recordsTable,
          Key: { pk: S(userKey(sub)), sk: S(qKey(a.q)) },
          UpdateExpression: "ADD tries :one, correct :c SET #l = :last, #at = :at, ev = :ev",
          ConditionExpression: "attribute_not_exists(ev) OR ev <> :ev",
          ExpressionAttributeNames: { "#l": "last", "#at": "at" },
          ExpressionAttributeValues: {
            ":one": N(1), ":c": N(a.ok ? 1 : 0), ":last": { BOOL: a.ok }, ":at": N(a.at), ":ev": S(a.id),
          },
        }));
      } catch (e) {
        if (e && e.name === "ConditionalCheckFailedException") return;
        throw e;
      }
    },
    async importEntry(sub, qid, r) {
      await client.send(new sdk.UpdateItemCommand({
        TableName: recordsTable,
        Key: { pk: S(userKey(sub)), sk: S(qKey(qid)) },
        UpdateExpression: "ADD tries :t, correct :c SET #l = if_not_exists(#l, :last)",
        ExpressionAttributeNames: { "#l": "last" },
        ExpressionAttributeValues: { ":t": N(r.tries), ":c": N(r.correct), ":last": { BOOL: r.last } },
      }));
    },
    async addSession(sub, s) {
      try {
        await client.send(new sdk.PutItemCommand({
          TableName: recordsTable,
          Item: {
            pk: S(userKey(sub)), sk: S(sesKey(s.at, s.id)), sid: S(s.id), at: N(s.at), set: N(s.set),
            mode: S(s.mode), label: S(s.label), total: N(s.total), correct: N(s.correct),
            domains: S(JSON.stringify(s.domains)),
            ttl: N(Math.floor(s.at / 1000) + SESSION_TTL_DAYS * 86400),
          },
          ConditionExpression: "attribute_not_exists(sk)",
        }));
      } catch (e) {
        if (e && e.name === "ConditionalCheckFailedException") return;
        throw e;
      }
    },
    async sessions(sub, limit) {
      const items = await queryAll(sub, "S#", { desc: true, limit });
      return items.map((it) => toSession({
        sid: it.sid.S, at: Number(it.at.N), set: Number(it.set.N), mode: it.mode.S, label: it.label.S,
        total: Number(it.total.N), correct: Number(it.correct.N), domains: JSON.parse(it.domains.S),
      }));
    },
    async removeAll(sub) {
      const items = await queryAll(sub, "");
      for (let i = 0; i < items.length; i += 25) {
        let req = {
          [recordsTable]: items.slice(i, i + 25).map((it) => ({ DeleteRequest: { Key: { pk: it.pk, sk: it.sk } } })),
        };
        for (let attempt = 0; req && Object.keys(req).length; attempt++) {
          if (attempt > 5) throw new Error("batch_delete_incomplete");
          if (attempt) await new Promise((r) => setTimeout(r, 50 * 2 ** attempt));
          const r = await client.send(new sdk.BatchWriteItemCommand({ RequestItems: req }));
          req = r.UnprocessedItems;
        }
      }
      return items.length;
    },
  };

  return { sessions, records };
}

// ---- メモリ（テストとローカル確認用） ----
export function memoryStores() {
  const ses = new Map();
  const rec = new Map(); // sub -> { q: Map, s: Map }
  const user = (sub) => {
    if (!rec.has(sub)) rec.set(sub, { q: new Map(), s: new Map() });
    return rec.get(sub);
  };
  return {
    _raw: { ses, rec },
    sessions: {
      async create(h, sub, exp) { if (ses.has(h)) throw new Error("exists"); ses.set(h, { sub, exp }); },
      async get(h) { return ses.get(h) || null; },
      async remove(h) { ses.delete(h); },
    },
    records: {
      async history(sub) {
        const out = {};
        for (const [k, v] of user(sub).q) out[k] = { tries: v.tries, correct: v.correct, last: v.last };
        return out;
      },
      async addAnswer(sub, a) {
        const m = user(sub).q;
        const r = m.get(a.q) || { tries: 0, correct: 0, last: false };
        if (r.ev === a.id) return;
        m.set(a.q, { tries: r.tries + 1, correct: r.correct + (a.ok ? 1 : 0), last: a.ok, at: a.at, ev: a.id });
      },
      async importEntry(sub, qid, r) {
        const m = user(sub).q;
        const c = m.get(qid);
        m.set(qid, c ? { ...c, tries: c.tries + r.tries, correct: c.correct + r.correct }
          : { tries: r.tries, correct: r.correct, last: r.last });
      },
      async addSession(sub, s) {
        const k = sesKey(s.at, s.id);
        if (!user(sub).s.has(k)) user(sub).s.set(k, { ...s });
      },
      async sessions(sub, limit) {
        return [...user(sub).s.entries()].sort((a, b) => (a[0] < b[0] ? 1 : -1)).slice(0, limit).map(([, v]) => toSession({ sid: v.id, ...v }));
      },
      async removeAll(sub) {
        const u = user(sub);
        const n = u.q.size + u.s.size;
        rec.delete(sub);
        return n;
      },
    },
  };
}
