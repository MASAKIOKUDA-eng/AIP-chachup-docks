#!/usr/bin/env bash
# cdkd でのデプロイ（インフラ + サイトのファイル）
#   使い方: aws/scripts/deploy-cdkd.sh <Cognito ドメインの接頭辞> [リージョン] [cdkd deploy に渡す引数...]
#   例:     aws/scripts/deploy-cdkd.sh aip-study-7f3k ap-northeast-1 --dry-run
# 前提: Node.js 22.12 以降、AWS CLI v2、一時的な認証情報（aws sso login など）。初回だけ cdkd bootstrap が必要（README を参照）。
set -euo pipefail

DOMAIN_PREFIX="${1:?Cognito ドメインの接頭辞を指定してください}"
REGION="${2:-ap-northeast-1}"
shift $(( $# < 2 ? $# : 2 ))
STACK="aip-study"
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
export AWS_REGION="$REGION" AWS_DEFAULT_REGION="$REGION"

DRY_RUN=false
for a in "$@"; do if [[ "$a" == "--dry-run" ]]; then DRY_RUN=true; fi; done

cd "$ROOT/aws/cdk"
npm ci --no-fund --no-audit
npm test
rm -f outputs.json
# 変更の内容を表示し、確認を求めてから反映する
npx --no-install cdkd deploy "$STACK" \
  -c "cognitoDomainPrefix=$DOMAIN_PREFIX" -c "region=$REGION" \
  --strict-getatt --no-lookups \
  --require-approval any-change \
  --outputs-file outputs.json "$@"

if [[ "$DRY_RUN" == true ]]; then
  echo "--dry-run のため、サイトのファイルは送っていません"
  exit 0
fi

out() {
  node -e '
    const [stack, key] = process.argv.slice(1);
    const v = JSON.parse(require("fs").readFileSync("outputs.json", "utf8"))[stack]?.[key];
    if (typeof v !== "string" || !v) { console.error("出力が見つかりません: " + key); process.exit(1); }
    process.stdout.write(v);
  ' "$STACK" "$1"
}
BUCKET="$(out SiteBucketName)"
DIST="$(out DistributionId)"
POOL="$(out UserPoolId)"
URL="$(out SiteUrl)"

# 公開するファイルだけを送る（tools/、aws/、.claude/ などは送らない）
cd "$ROOT"
for f in index.html quiz.html guide.html records.html; do
  aws s3 cp "$f" "s3://$BUCKET/$f" --content-type "text/html; charset=utf-8" --only-show-errors
done
for d in css js data; do
  aws s3 sync "$d" "s3://$BUCKET/$d" --delete --only-show-errors
done
aws cloudfront create-invalidation --distribution-id "$DIST" --paths "/*" --query "Invalidation.Id" --output text

echo "サイト: $URL"
echo "利用者の作成: aws cognito-idp admin-create-user --region $REGION --user-pool-id $POOL --username <メールアドレス>"
