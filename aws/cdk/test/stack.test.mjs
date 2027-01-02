// node --test（AWS には接続しない）。合成したテンプレートで、セキュリティの設定が外れていないかを確かめる
import assert from "node:assert/strict";
import { test } from "node:test";
import { App } from "aws-cdk-lib";
import { Match, Template } from "aws-cdk-lib/assertions";
import { AipStudyStack } from "../lib/aip-study-stack.mjs";
import { readSettings } from "../lib/settings.mjs";

const from = (o) => readSettings((k) => o[k]);
const build = (o = {}) => {
  const settings = from({ cognitoDomainPrefix: "aip-study-test", ...o });
  const app = new App({ analyticsReporting: false });
  return Template.fromStack(new AipStudyStack(app, settings.stackName, { env: { region: settings.region }, settings }));
};
const t = build();
const byType = (type) => Object.values(t.findResources(type));

test("設定の検証", () => {
  assert.throws(() => from({}), /cognitoDomainPrefix/);
  for (const p of ["Aip", "-aip", "aip_1", "my-aws-app", "x'; rm -rf"]) assert.throws(() => from({ cognitoDomainPrefix: p }));
  const base = { cognitoDomainPrefix: "aip-study-test" };
  assert.throws(() => from({ ...base, allowSelfSignUp: "yes" }));
  assert.throws(() => from({ ...base, sessionHours: "999" }));
  assert.throws(() => from({ ...base, logRetentionDays: "31" }));
  assert.throws(() => from({ ...base, stackName: "../x" }));
  assert.deepEqual(from(base), {
    stackName: "aip-study", region: "ap-northeast-1", cognitoDomainPrefix: "aip-study-test",
    allowSelfSignUp: false, sessionHours: 12, logRetentionDays: 30,
  });
});

test("S3 は非公開で、TLS 以外を拒否し、読めるのは自分の CloudFront だけ", () => {
  t.hasResourceProperties("AWS::S3::Bucket", {
    PublicAccessBlockConfiguration: { BlockPublicAcls: true, BlockPublicPolicy: true, IgnorePublicAcls: true, RestrictPublicBuckets: true },
  });
  const st = byType("AWS::S3::BucketPolicy")[0].Properties.PolicyDocument.Statement;
  assert.ok(st.some((s) => s.Effect === "Deny" && s.Condition.Bool["aws:SecureTransport"] === "false"));
  const allow = st.filter((s) => s.Effect === "Allow");
  assert.equal(allow.length, 1);
  assert.equal(allow[0].Action, "s3:GetObject");
  assert.ok(allow[0].Condition.StringEquals["AWS:SourceArn"]);
});

test("IAM にワイルドカードと管理ポリシーがない", () => {
  for (const r of byType("AWS::IAM::Role")) assert.equal(r.Properties.ManagedPolicyArns, undefined);
  const policies = byType("AWS::IAM::Policy");
  assert.equal(policies.length, 2);
  for (const p of policies) {
    for (const s of p.Properties.PolicyDocument.Statement) {
      assert.ok(![s.Action].flat().some((a) => a.includes("*")), JSON.stringify(s.Action));
      assert.ok(!JSON.stringify(s.Resource).includes("*"), JSON.stringify(s.Resource));
    }
  }
});

test("学習記録とユーザープールは、誤って消えない", () => {
  t.hasResource("AWS::DynamoDB::Table", {
    DeletionPolicy: "Retain",
    UpdateReplacePolicy: "Retain",
    Properties: Match.objectLike({
      DeletionProtectionEnabled: true,
      PointInTimeRecoverySpecification: { PointInTimeRecoveryEnabled: true },
      SSESpecification: { SSEEnabled: true },
    }),
  });
  t.hasResource("AWS::Cognito::UserPool", {
    DeletionPolicy: "Retain",
    Properties: Match.objectLike({ DeletionProtection: "ACTIVE" }),
  });
});

test("ログインの設定", () => {
  t.hasResourceProperties("AWS::Cognito::UserPool", {
    AdminCreateUserConfig: { AllowAdminCreateUserOnly: true },
    MfaConfiguration: "OPTIONAL",
    EnabledMfas: ["SOFTWARE_TOKEN_MFA"],
    Policies: { PasswordPolicy: Match.objectLike({ MinimumLength: 12 }) },
  });
  t.hasResourceProperties("AWS::Cognito::UserPoolClient", {
    AllowedOAuthFlows: ["code"],
    AllowedOAuthScopes: ["openid"],
    ExplicitAuthFlows: ["ALLOW_REFRESH_TOKEN_AUTH"],
    GenerateSecret: false,
    PreventUserExistenceErrors: "ENABLED",
  });
  build({ allowSelfSignUp: "true" }).hasResourceProperties("AWS::Cognito::UserPool", {
    AdminCreateUserConfig: { AllowAdminCreateUserOnly: false },
  });
});

test("API は決めた経路だけを、流量制限とアクセスログ付きで公開する", () => {
  assert.deepEqual(byType("AWS::ApiGatewayV2::Route").map((r) => r.Properties.RouteKey).sort(), [
    "DELETE /api/records", "GET /api/auth/callback", "GET /api/auth/login", "GET /api/history", "GET /api/me",
    "GET /api/sessions", "POST /api/answers", "POST /api/auth/logout", "POST /api/import", "POST /api/sessions",
  ]);
  assert.equal(byType("AWS::ApiGatewayV2::Api")[0].Properties.CorsConfiguration, undefined);
  t.hasResourceProperties("AWS::ApiGatewayV2::Stage", {
    DefaultRouteSettings: { ThrottlingBurstLimit: 20, ThrottlingRateLimit: 10 },
    AccessLogSettings: Match.objectLike({ DestinationArn: Match.anyValue() }),
  });
});

test("CloudFront は HTTPS とセキュリティヘッダーを付け、API をキャッシュしない", () => {
  const c = byType("AWS::CloudFront::Distribution")[0].Properties.DistributionConfig;
  assert.equal(c.DefaultCacheBehavior.ViewerProtocolPolicy, "redirect-to-https");
  assert.equal(c.CacheBehaviors[0].ViewerProtocolPolicy, "https-only");
  assert.equal(c.CacheBehaviors[0].CachePolicyId, "4135ea2d-6df8-44a3-9df3-4b5a84be39ad"); // CachingDisabled
  for (const b of [c.DefaultCacheBehavior, c.CacheBehaviors[0]]) assert.ok(b.ResponseHeadersPolicyId);
  const h = byType("AWS::CloudFront::ResponseHeadersPolicy")[0].Properties.ResponseHeadersPolicyConfig.SecurityHeadersConfig;
  const csp = h.ContentSecurityPolicy.ContentSecurityPolicy;
  assert.match(csp, /script-src 'self';/);
  assert.match(csp, /frame-ancestors 'none'/);
});

test("アカウント ID がテンプレートに入らない", () => {
  assert.doesNotMatch(JSON.stringify(t.toJSON()), /(?<![0-9a-f])\d{12}(?![0-9a-f])/);
});
