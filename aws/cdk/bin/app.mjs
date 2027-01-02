// cdkd / CDK のエントリポイント。設定は -c key=value で渡す（値はリポジトリに書かない）
import { App } from "aws-cdk-lib";
import { AipStudyStack } from "../lib/aip-study-stack.mjs";
import { readSettings } from "../lib/settings.mjs";

const app = new App({ analyticsReporting: false });
const s = readSettings((k) => app.node.tryGetContext(k));

new AipStudyStack(app, s.stackName, {
  // アカウント ID は書かず、デプロイ時の認証情報から決める
  env: { region: s.region },
  description: "AIP-C01 study site with per-user learning records",
  tags: { Project: "aip-study" },
  settings: s,
});
