#!/usr/bin/env bash
# AWS へのデプロイ（インフラ + サイトのファイル）
#   使い方: aws/scripts/deploy.sh <スタック名> <Cognito ドメインの接頭辞> [リージョン]
#   例:     aws/scripts/deploy.sh aip-study aip-study-7f3k ap-northeast-1
# 前提: AWS CLI v2 と AWS SAM CLI。認証は AWS IAM Identity Center（aws sso login）などの一時的な認証情報を使う。
set -euo pipefail

STACK="${1:?スタック名を指定してください}"
DOMAIN_PREFIX="${2:?Cognito ドメインの接頭辞を指定してください}"
REGION="${3:-ap-northeast-1}"
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"

cd "$ROOT/aws"
sam validate --lint --region "$REGION"
sam build --region "$REGION"
sam deploy \
  --stack-name "$STACK" \
  --region "$REGION" \
  --resolve-s3 \
  --capabilities CAPABILITY_IAM \
  --no-fail-on-empty-changeset \
  --parameter-overrides "CognitoDomainPrefix=$DOMAIN_PREFIX"

out() {
  aws cloudformation describe-stacks --region "$REGION" --stack-name "$STACK" \
    --query "Stacks[0].Outputs[?OutputKey=='$1'].OutputValue" --output text
}
BUCKET="$(out SiteBucketName)"
DIST="$(out DistributionId)"

# 公開するファイルだけを送る（tools/、aws/、.claude/ などは送らない）
cd "$ROOT"
for f in index.html quiz.html guide.html records.html; do
  aws s3 cp "$f" "s3://$BUCKET/$f" --region "$REGION" --content-type "text/html; charset=utf-8" --only-show-errors
done
for d in css js data; do
  aws s3 sync "$d" "s3://$BUCKET/$d" --region "$REGION" --delete --only-show-errors
done
aws cloudfront create-invalidation --distribution-id "$DIST" --paths "/*" --query "Invalidation.Id" --output text

echo "サイト: $(out SiteUrl)"
echo "利用者の作成: aws cognito-idp admin-create-user --region $REGION --user-pool-id $(out UserPoolId) --username <メールアドレス>"
