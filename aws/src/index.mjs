// Lambda のエントリポイント。AWS SDK は Lambda の Node.js ランタイムに同梱のものを使う（追加の依存なし）
import * as ddb from "@aws-sdk/client-dynamodb";
import { GetParameterCommand, SSMClient } from "@aws-sdk/client-ssm";
import { createAuthHandler } from "./auth.mjs";
import { createRecordsHandler } from "./records.mjs";
import { dynamoStores } from "./store.mjs";

const stores = dynamoStores({
  client: new ddb.DynamoDBClient({}),
  sdk: ddb,
  sessionsTable: process.env.SESSIONS_TABLE,
  recordsTable: process.env.RECORDS_TABLE || "",
});

// サイトの URL や Cognito の値は、CloudFormation が作る SSM パラメータから読む
// （Lambda → CloudFront → API の循環参照を避けるため）。初回だけ読み、以後はキャッシュする。
let configPromise;
function getConfig() {
  if (!configPromise) {
    configPromise = new SSMClient({})
      .send(new GetParameterCommand({ Name: process.env.CONFIG_PARAMETER }))
      .then((r) => {
        const c = JSON.parse(r.Parameter.Value);
        for (const k of ["siteOrigin", "cognitoDomain", "clientId", "issuer"]) {
          if (typeof c[k] !== "string" || !c[k]) throw new Error("config_missing_" + k);
        }
        if (!/^https:\/\/[a-z0-9.-]+$/.test(c.siteOrigin)) throw new Error("config_bad_origin");
        return { ...c, sessionHours: Number(process.env.SESSION_HOURS || 12) };
      })
      .catch((e) => { configPromise = undefined; throw e; });
  }
  return configPromise;
}

export const auth = createAuthHandler({ getConfig, stores });
export const records = createRecordsHandler({ getConfig, stores });
