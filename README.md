# AIP-chachup-docks
AIPを学習するための問題集/アーキテクチャ説明ガイドを設けたサイト

AWS Certified Generative AI Developer – Professional（**AIP-C01**）の出題範囲を学ぶための静的サイトです。

## 内容

| ページ | 内容 |
| --- | --- |
| `index.html` | ホーム。試験ガイドの分野・配点・タスク |
| `quiz.html` | 問題集（75 問 × 6 回 = 450 問）。実際のユースケースを想定し、複数のサービスを組み合わせて設計するシナリオ問題。解答後に、解説（正解の理由と、不正解の選択肢がなぜ誤りか）、判断基準とした Well-Architected のベストプラクティス、根拠となる AWS 公式ドキュメントへのリンクを表示 |
| `records.html` | 学習記録。全体と回ごとの進み具合、分野別の正答率、日別の学習量、演習の履歴、苦手な問題 |
| `guide.html` | アーキテクチャ説明ガイド。出題範囲のサービスを生成 AI アプリの 7 つの層で整理し、頻出パターン、判断表、サービスごとの役割・使いどころ・試験の着眼点、Well-Architected Generative AI Lens のベストプラクティスの一覧を掲載 |

### 問題集の作り方の方針

- **1 回 75 問 × 6 回。** 各回の分野の配分は試験の配点どおり（第1分野 23 問、第2分野 20 問、第3分野 15 問、第4分野 9 問、第5分野 8 問）。
- **正解の基準は Well-Architected。** すべての問題で、正解は [Well-Architected Generative AI Lens](https://docs.aws.amazon.com/ja_jp/wellarchitected/latest/generative-ai-lens/generative-ai-lens.html) のベストプラクティスに沿っているかどうかで決めています。各回で 6 つの柱の 50 のベストプラクティスをすべて扱います。
- **実際のユースケースが前提で、問うのはアーキテクチャの構成。** 業界や業務の状況と、技術的な要件・制約（件数、レイテンシ、復旧の目標、閉域網、運用の体制など）を示し、最も適切な AWS の構成を選ぶ問題です。選択肢はすべて具体的な構成案で、「手作業で対応する」「機能をやめる」のようなビジネスの判断は選択肢にしていません。
- **重複は不可。** 問われるサービスの重複は許容しますが、同じ内容の問題は入れていません（検査スクリプトで問題文の類似度も確かめています）。
- **選択肢の長さで正解が分からないように**しています。正解が一番長い選択肢になる問題はなく、一番短い問題が多くなりすぎないようにもしています。
- **不正解の選択肢も解説する。** 解答後の解説には、正解の理由だけでなく、不正解の選択肢がそれぞれなぜ誤りか（問題文のどの要件や制約に合わないか、何をすべきだったか）を載せています。
- 問題はすべて公開情報をもとにしたオリジナル問題で、実際の試験問題ではありません。

## 使い方

ビルドは不要です。`index.html` をブラウザで開くだけで動きます。学習記録とテーマ設定はブラウザ（localStorage）に保存されます。

AWS にデプロイすると、ログインして学習記録をクラウドに保存できます（どの端末からでも同じ記録を見られます）。→「[AWS で学習記録を保存する](#aws-で学習記録を保存する)」

問題集では、回（第1回〜第6回）と出題する分野を選んで解きます。結果は分野別と Well-Architected の柱別に表示します。

出題方式は 2 つあります。

- **選んだ範囲をすべて解く：** 選んだ回と分野の問題を通しで解きます。
- **10 問ずつ演習する：** 次の 2 つから選びます。
  - **範囲を選ぶ：** 問題番号の順に 10 問ずつ区切った範囲（1〜10 問目、11〜20 問目、…）を選びます。範囲ごとに解答済みの数と正解の数を表示します。結果の画面の「次の 10 問へ」で次の範囲に進みます。
  - **おまかせ：** まだ解いていない問題、前回間違えた問題を優先して 10 問を選びます。結果の画面の「次の 10 問へ」で、新しく 10 問を選びます。

  「前回間違えた問題だけ解く」も 10 問ずつになります。選んだ出題方式は、次に開いたときも同じになります。

## 問題の追加・修正

問題は `data/set<回>-<a〜d>.js` に、`addQuestions(回, [ ... ])` の形で書きます。

| キー | 内容 |
| --- | --- |
| `d` | 試験分野（1〜5） |
| `t` | タスク（例：`"1.5 検索メカニズムの設計"`） |
| `topic` | 知識分野（例：`"RAG の検索とアクセス制御"`） |
| `wa` | 判断基準とした Well-Architected のベストプラクティスの ID（例：`"GENSEC02-BP01"`）。一覧は `data/meta.js` の `WA` |
| `svc` | 関連するサービス |
| `q` | 問題文 |
| `c` | 選択肢（4 つ。複数選択の問題は 5 つ） |
| `a` | 正解の選択肢の番号（0 始まり）。複数選択の問題は配列 |
| `why` | 選択肢ごとの正誤の理由（`c` と同じ順番）。不正解の選択肢は、問題文の要件や制約に照らして何が問題か、代わりに何をすべきかを 30〜120 文字で書く |
| `exp` | 解説。Well-Architected のベストプラクティスに沿う理由を含める |
| `ref` | 根拠のドキュメントのキーの配列。一覧は `data/meta.js` の `DOCS` |

選択肢は画面に表示するとき、問題ごとに決まった順番に並べ替えます（シャッフルを切っても正解の位置が偏りません）。

追加・修正したら、次のコマンドでデータを検査します。

```
node tools/check-questions.js
```

検査する内容：

- 各回が 75 問で、分野の配分が配点どおりか
- 各回で 50 のベストプラクティスをすべて扱っているか
- 選択肢と理由の数、正解の番号、ベストプラクティスの ID、ドキュメントのキーが正しいか
- 不正解の選択肢の理由が短すぎないか（30 文字以上）
- 正解が一番長い選択肢になっていないか、一番短い問題が多すぎないか
- 問題文が重複・類似していないか

作成の途中で分野の配分などの検査を省くときは `--partial` を、1 回分だけを検査するときは `--set <回>` を付けます。`node tools/lint-architecture.js <回>` で、業務の判断のように見える選択肢（手作業、周知など）を一覧にできます（目安）。補助として、`node tools/show-choices.js 1-01 1-02` で選択肢の文字数を確認できます。

## AWS で学習記録を保存する

サーバーレスの構成で、ログインした利用者ごとに学習記録を保存します。API がない環境（GitHub Pages やファイルを直接開いた場合）では、これまでどおりブラウザに保存します。

### 構成

```
ブラウザ ── CloudFront ─┬─ /*      → S3（サイトのファイル。OAC 経由のみ）
                        └─ /api/*  → API Gateway（HTTP API）→ Lambda ─┬─ DynamoDB（学習記録 / セッション）
                                                                     └─ Cognito（ログイン画面・トークン発行）
```

| サービス | 役割 |
| --- | --- |
| Amazon CloudFront | サイトと API を同じドメインで配信。セキュリティヘッダー（CSP、HSTS など）を付ける |
| Amazon S3 | サイトのファイル。公開アクセスはすべてブロックし、CloudFront（OAC）からだけ読める |
| Amazon Cognito | ユーザープールとログイン画面（認可コードフロー + PKCE）。MFA（TOTP）を任意で使える |
| Amazon API Gateway（HTTP API） | `/api/*` の入口。スロットリング（毎秒 10 件、バースト 20）とアクセスログ |
| AWS Lambda（Node.js 24、arm64） | `AuthFunction`：ログイン・ログアウト／`RecordsFunction`：学習記録の API。関数ごとに最小権限の IAM ロール |
| Amazon DynamoDB | `RecordsTable`：問題ごとの記録と演習の結果（PITR、削除保護）／`SessionsTable`：ログインのセッション（TTL で自動削除） |
| AWS Systems Manager パラメータストア | サイトの URL、Cognito の値（Lambda が起動時に読む） |

### API

| メソッドとパス | 内容 |
| --- | --- |
| `GET /api/auth/login` → `GET /api/auth/callback` | Cognito でログインし、セッションの Cookie を発行する |
| `POST /api/auth/logout` | セッションを消し、Cognito からもログアウトする |
| `GET /api/me` | ログインしているか |
| `GET /api/history` | 問題ごとの解答回数・正解回数・前回の正誤 |
| `POST /api/answers` | 解答を記録する（1 回に 50 件まで。同じ解答の再送は数えない） |
| `POST /api/import` | ブラウザの記録をクラウドに取り込む |
| `GET /api/sessions` / `POST /api/sessions` | 演習 1 回ごとの結果（400 日で自動削除） |
| `DELETE /api/records` | 自分の記録をすべて消す |

### セキュリティの対策

- **トークンをブラウザに渡さない（BFF 方式）。** 認可コードとトークンの交換は Lambda が行い、ブラウザには `HttpOnly`・`Secure`・`SameSite=Lax`・`__Host-` 付きの Cookie でセッション ID だけを渡します。XSS があってもトークンは盗めません。
- **セッション ID はハッシュで保存。** DynamoDB にはセッション ID の SHA-256 だけを置きます。ログインのたびに新しい ID を発行し（セッション固定攻撃の対策）、期限は既定 12 時間です。
- **ログインの検証。** `state`（CSRF 対策）、PKCE（S256）、`nonce` を使い、ID トークンの発行者・宛先・用途・期限を確かめます。
- **CSRF 対策。** 記録を変える要求は、`Origin` がサイトと同じで `Content-Type: application/json` のものだけを受け付けます。CORS は許可していません。
- **入力の検証。** 問題 ID・件数・時刻・文字列の長さと文字種を厳密に確かめ、知らないキーは拒否します。本文は 16 KB まで。
- **本人の記録だけ。** 記録のキーは Cognito の `sub` から作り、画面には `sub` を返しません。メールアドレスや選んだ選択肢は保存しません。
- **最小権限と暗号化。** Lambda ごとに必要な DynamoDB の操作と表だけを許可。S3・DynamoDB は保存時に暗号化し、S3 は TLS 以外を拒否します。
- **ログイン画面。** 既定では管理者だけが利用者を作れます（`AllowSelfSignUp=false`）。パスワードは 12 文字以上で英大小文字・数字・記号が必須、MFA（認証アプリ）を任意で設定できます。
- **依存を増やさない。** Lambda は Node.js ランタイムに同梱の AWS SDK だけを使い、npm パッケージは使いません。画面も外部の CDN やインラインスクリプトを使いません。

### デプロイ（cdkd）

AWS の構成は AWS CDK（`aws/cdk/`）で定義し、[cdkd](https://github.com/go-to-k/cdkd) でデプロイします。cdkd は CloudFormation を通さずに AWS の API を直接呼ぶツールです。**開発・検証向けで、本番利用は推奨されていません**。ここでは個人の学習用サイトとして使います。定義は標準の CDK なので、`cdk deploy` に切り替えることもできます。

前提：Node.js 22.12 以降、AWS CLI v2、デプロイ用の一時的な認証情報（IAM Identity Center の `aws sso login` など。アクセスキーをファイルに書かない）。

1. 初回だけ、依存を入れて、cdkd の状態を置く S3 バケットなどを作ります（アカウントとリージョンごとに 1 回）。

   ```bash
   cd aws/cdk
   npm ci
   npx --no-install cdkd bootstrap --region ap-northeast-1
   cd ../..
   ```

2. 作られるものを確認します（AWS は変更しません）。

   ```bash
   aws/scripts/deploy-cdkd.sh <Cognito ドメインの接頭辞（例: aip-study-7f3k）> ap-northeast-1 --dry-run
   ```

3. デプロイします。既存のリソースを変えるときは、内容を表示して確認を求めます。続けてサイトのファイル（`index.html` などと `css/`・`js/`・`data/`）だけを S3 に送り、CloudFront のキャッシュを消します。

   ```bash
   aws/scripts/deploy-cdkd.sh <同じ接頭辞> ap-northeast-1
   ```

4. 最後に表示されるコマンドで利用者を作ります（仮のパスワードがメールで届きます）。
5. 表示された `https://xxxx.cloudfront.net/` を開き、「ログイン」を押します。CloudFront の配信が始まるまで数分かかることがあります。

2 回目以降も、接頭辞とリージョンは同じ値を指定してください。接頭辞を変えるとログイン画面のドメインが作り直されます。

設定は、スクリプトの最後に `-c` で渡します：`-c allowSelfSignUp=true`（自分で登録できるようにする。既定 `false`）、`-c sessionHours=12`（ログインの有効時間）、`-c logRetentionDays=30`（ログの保存日数）。こちらも毎回同じ値を渡します。

cdkd はスタックの状態を S3 バケット（`cdkd-state-<アカウント ID>`）に保存します。消すと、作ったリソースを cdkd で管理できなくなります。

**削除：** `aws/cdk` で次を実行します。学習記録の表（`RecordsTable`）、ユーザープール、サイトの S3 バケットは、誤って消えないように残ります。不要なら削除保護を外してから手動で消してください。

```bash
npx --no-install cdkd destroy aip-study -c cognitoDomainPrefix=<同じ接頭辞>
```

**依存の更新：** 版は `package.json` と `package-lock.json` で固定しています。上げるときは公開から 7 日以上たった版を選び、`npm install --before=<7 日前の日付>` で入れます。

#### SAM で作る場合

以前の SAM 版（`aws/template.yaml` と `aws/scripts/deploy.sh`）も残しています。リソース名が重なるので、**同じアカウントとリージョンで cdkd 版と両方はデプロイしないでください**。

### 費用の目安

個人の学習で使う量なら、ほとんどが無料利用枠か月数十円程度に収まります（CloudFront、API Gateway、Lambda、DynamoDB のオンデマンド、Cognito の Essentials は利用量に応じた課金）。DynamoDB のポイントインタイムリカバリは保存量に応じて課金されます。

### ローカルでの確認とテスト

```bash
node --test aws/test/*.test.mjs
```

```bash
cd aws/cdk && npm ci && npm test   # AWS の構成（AWS には接続しない）
```

```bash
node aws/local/dev-server.mjs
```

`http://localhost:8788/` で、メモリ上の API を使って画面の動きを確かめられます（「ログイン」は Cognito を使わず、すぐに確認用の利用者でログインします。本番では使いません）。

## ファイル構成

```
LICENSE                   Apache License 2.0
NOTICE                    著作権表示
index.html                ホーム
quiz.html                 問題集
guide.html                アーキテクチャ説明ガイド
css/style.css             スタイル（ライト/ダーク、スマホ対応）
js/common.js              テーマ切替
js/quiz.js                出題・採点
js/sync.js                学習記録の保存先（ブラウザ / クラウド）の切り替えと送信
js/records.js             学習記録のページ
records.html              学習記録
aws/cdk/                  AWS の構成（CDK の定義。cdkd でデプロイ）とテスト
aws/template.yaml         AWS の構成（以前の SAM 版）
aws/src/                  Lambda のコード（ログイン、学習記録の API）
aws/test/                 Lambda のテスト（node --test）
aws/local/dev-server.mjs  ローカル確認用のサーバー
aws/scripts/deploy-cdkd.sh  デプロイ（cdkd）
aws/scripts/deploy.sh     デプロイ（以前の SAM 版）
data/meta.js              分野、Well-Architected のベストプラクティス、参照ドキュメント、問題の登録関数
data/set1-a.js 〜 set6-d.js  問題データ（各回 4 ファイル）
tools/check-questions.js  問題データの検査
tools/show-choices.js     選択肢と文字数の表示
tools/lint-architecture.js  構成を問う問題になっているかの目安
tools/near-shortest.js    正解が一番短い問題の一覧
tools/replace.py          文字列の一括置換
```

## GitHub Pages での公開

Settings → Pages で Branch を `main`、フォルダを `/ (root)` にして保存します（`.nojekyll` を配置済み）。

## 出典

- [AIP-C01 試験ガイド](https://docs.aws.amazon.com/ja_jp/aws-certification/latest/ai-professional-01/ai-professional-01.html)
- [In-Scope AWS Services](https://docs.aws.amazon.com/ja_jp/aws-certification/latest/ai-professional-01/aip-01-in-scope-services.html)
- [Well-Architected Generative AI Lens](https://docs.aws.amazon.com/ja_jp/wellarchitected/latest/generative-ai-lens/generative-ai-lens.html)

## ライセンス

[Apache License 2.0](LICENSE) で公開しています。コード、問題、解説、ガイドの文章のすべてが対象です。著作権表示は [NOTICE](NOTICE) にあります。

```
Copyright 2026 Masaki Okuda
```

## 免責事項

- このサイトは個人が作成した学習用の教材です。Amazon Web Services（AWS）の公式の教材ではなく、AWS が承認・提供しているものでもありません。
- 「AWS」「Amazon Bedrock」などのサービス名は、Amazon.com, Inc. またはその関連会社の商標です。
- 問題と解説は正確さに努めていますが、誤りを含む可能性があります。最新の仕様は AWS の公式ドキュメントで確認してください。
