// 学習記録をログインした利用者ごとに保存する構成
//   CloudFront ─┬─ /*     → S3（OAC 経由のみ）
//               └─ /api/* → API Gateway（HTTP API）→ Lambda ─┬─ DynamoDB
//                                                            └─ Cognito
import { fileURLToPath } from "node:url";
import { CfnOutput, Duration, RemovalPolicy, Stack } from "aws-cdk-lib";
import * as apigw from "aws-cdk-lib/aws-apigatewayv2";
import { HttpLambdaIntegration } from "aws-cdk-lib/aws-apigatewayv2-integrations";
import * as cloudfront from "aws-cdk-lib/aws-cloudfront";
import * as origins from "aws-cdk-lib/aws-cloudfront-origins";
import * as cognito from "aws-cdk-lib/aws-cognito";
import * as dynamodb from "aws-cdk-lib/aws-dynamodb";
import * as iam from "aws-cdk-lib/aws-iam";
import * as lambda from "aws-cdk-lib/aws-lambda";
import * as logs from "aws-cdk-lib/aws-logs";
import * as s3 from "aws-cdk-lib/aws-s3";
import * as ssm from "aws-cdk-lib/aws-ssm";

const SRC = fileURLToPath(new URL("../../src", import.meta.url));

const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

export class AipStudyStack extends Stack {
  constructor(scope, id, { settings, ...props }) {
    super(scope, id, props);
    const { stackName, cognitoDomainPrefix, allowSelfSignUp, sessionHours, logRetentionDays } = settings;

    // ---------------- データ ----------------
    const sessionsTable = new dynamodb.Table(this, "SessionsTable", {
      partitionKey: { name: "pk", type: dynamodb.AttributeType.STRING },
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      timeToLiveAttribute: "exp",
      encryption: dynamodb.TableEncryption.AWS_MANAGED,
      removalPolicy: RemovalPolicy.DESTROY, // 消えても再ログインで済む
    });

    const recordsTable = new dynamodb.Table(this, "RecordsTable", {
      partitionKey: { name: "pk", type: dynamodb.AttributeType.STRING },
      sortKey: { name: "sk", type: dynamodb.AttributeType.STRING },
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      timeToLiveAttribute: "ttl",
      encryption: dynamodb.TableEncryption.AWS_MANAGED,
      pointInTimeRecoverySpecification: { pointInTimeRecoveryEnabled: true },
      deletionProtection: true,
      removalPolicy: RemovalPolicy.RETAIN, // 学習記録はスタックを消しても残す
    });

    // ---------------- API ----------------
    const configName = `/${stackName}/config`;
    const fn = (name, handler, description, environment = {}) => {
      const logGroup = new logs.LogGroup(this, `${name}Logs`, {
        retention: logRetentionDays,
        removalPolicy: RemovalPolicy.DESTROY,
      });
      // 管理ポリシー（AWSLambdaBasicExecutionRole）は全ロググループに書けるので使わず、自分のロググループだけを許可する
      const role = new iam.Role(this, `${name}Role`, {
        assumedBy: new iam.ServicePrincipal("lambda.amazonaws.com"),
      });
      logGroup.grantWrite(role);
      role.addToPolicy(new iam.PolicyStatement({
        actions: ["ssm:GetParameter"],
        resources: [this.formatArn({ service: "ssm", resource: "parameter", resourceName: `${stackName}/config` })],
      }));
      return new lambda.Function(this, `${name}Function`, {
        runtime: lambda.Runtime.NODEJS_24_X,
        architecture: lambda.Architecture.ARM_64,
        handler,
        description,
        code: lambda.Code.fromAsset(SRC),
        memorySize: 256,
        timeout: Duration.seconds(10),
        role,
        logGroup,
        loggingFormat: lambda.LoggingFormat.JSON,
        environment: {
          CONFIG_PARAMETER: configName,
          SESSIONS_TABLE: sessionsTable.tableName,
          SESSION_HOURS: String(sessionHours),
          ...environment,
        },
      });
    };

    const authFunction = fn("Auth", "index.auth", "Login / logout (authorization code + PKCE, server-side session)");
    sessionsTable.grant(authFunction, "dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:DeleteItem");

    const recordsFunction = fn("Records", "index.records", "Learning records API", {
      RECORDS_TABLE: recordsTable.tableName,
    });
    sessionsTable.grant(recordsFunction, "dynamodb:GetItem");
    recordsTable.grant(recordsFunction, "dynamodb:Query", "dynamodb:PutItem", "dynamodb:UpdateItem", "dynamodb:BatchWriteItem");

    const api = new apigw.HttpApi(this, "HttpApi", { createDefaultStage: false });
    const accessLogs = new logs.LogGroup(this, "ApiAccessLogs", {
      retention: logRetentionDays,
      removalPolicy: RemovalPolicy.DESTROY,
    });
    const stage = new apigw.HttpStage(this, "DefaultStage", {
      httpApi: api,
      stageName: "$default",
      autoDeploy: true,
      throttle: { rateLimit: 10, burstLimit: 20 },
    });
    stage.node.defaultChild.accessLogSettings = {
      destinationArn: accessLogs.logGroupArn,
      format: JSON.stringify({
        requestId: "$context.requestId",
        ip: "$context.identity.sourceIp",
        time: "$context.requestTime",
        routeKey: "$context.routeKey",
        status: "$context.status",
        latency: "$context.responseLatency",
        error: "$context.integrationErrorMessage",
      }),
    };

    const { GET, POST, DELETE } = apigw.HttpMethod;
    const auth = new HttpLambdaIntegration("AuthIntegration", authFunction);
    const records = new HttpLambdaIntegration("RecordsIntegration", recordsFunction);
    for (const [method, path, integration] of [
      [GET, "/api/auth/login", auth],
      [GET, "/api/auth/callback", auth],
      [POST, "/api/auth/logout", auth],
      [GET, "/api/me", records],
      [GET, "/api/history", records],
      [POST, "/api/answers", records],
      [POST, "/api/import", records],
      [GET, "/api/sessions", records],
      [POST, "/api/sessions", records],
      [DELETE, "/api/records", records],
    ]) {
      api.addRoutes({ path, methods: [method], integration });
    }

    // ---------------- サイト ----------------
    const siteBucket = new s3.Bucket(this, "SiteBucket", {
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      objectOwnership: s3.ObjectOwnership.BUCKET_OWNER_ENFORCED,
      encryption: s3.BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      versioned: true,
      lifecycleRules: [{
        id: "expire-old-versions",
        noncurrentVersionExpiration: Duration.days(30),
        abortIncompleteMultipartUploadAfter: Duration.days(1),
      }],
      removalPolicy: RemovalPolicy.RETAIN,
    });

    const headers = new cloudfront.ResponseHeadersPolicy(this, "SecurityHeaders", {
      responseHeadersPolicyName: `${stackName}-security-headers`,
      securityHeadersBehavior: {
        contentSecurityPolicy: { contentSecurityPolicy: CSP, override: true },
        contentTypeOptions: { override: true },
        frameOptions: { frameOption: cloudfront.HeadersFrameOption.DENY, override: true },
        referrerPolicy: {
          referrerPolicy: cloudfront.HeadersReferrerPolicy.STRICT_ORIGIN_WHEN_CROSS_ORIGIN,
          override: true,
        },
        strictTransportSecurity: {
          accessControlMaxAge: Duration.days(730),
          includeSubdomains: true,
          override: true,
        },
      },
      customHeadersBehavior: {
        customHeaders: [
          { header: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=()", override: true },
          { header: "Cross-Origin-Opener-Policy", value: "same-origin", override: true },
        ],
      },
    });

    const distribution = new cloudfront.Distribution(this, "Distribution", {
      comment: `${stackName} AIP study site`,
      defaultRootObject: "index.html",
      httpVersion: cloudfront.HttpVersion.HTTP2_AND_3,
      priceClass: cloudfront.PriceClass.PRICE_CLASS_200,
      defaultBehavior: {
        origin: origins.S3BucketOrigin.withOriginAccessControl(siteBucket),
        viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        allowedMethods: cloudfront.AllowedMethods.ALLOW_GET_HEAD,
        cachePolicy: cloudfront.CachePolicy.CACHING_OPTIMIZED,
        responseHeadersPolicy: headers,
      },
      additionalBehaviors: {
        "/api/*": {
          origin: new origins.HttpOrigin(`${api.apiId}.execute-api.${this.region}.${this.urlSuffix}`, {
            protocolPolicy: cloudfront.OriginProtocolPolicy.HTTPS_ONLY,
            originSslProtocols: [cloudfront.OriginSslPolicy.TLS_V1_2],
          }),
          viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.HTTPS_ONLY,
          allowedMethods: cloudfront.AllowedMethods.ALLOW_ALL,
          cachePolicy: cloudfront.CachePolicy.CACHING_DISABLED,
          originRequestPolicy: cloudfront.OriginRequestPolicy.ALL_VIEWER_EXCEPT_HOST_HEADER,
          responseHeadersPolicy: headers,
        },
      },
    });
    const siteOrigin = `https://${distribution.distributionDomainName}`;

    // ---------------- 認証 ----------------
    const userPool = new cognito.UserPool(this, "UserPool", {
      userPoolName: `${stackName}-users`,
      signInAliases: { email: true },
      autoVerify: { email: true },
      signInCaseSensitive: false,
      selfSignUpEnabled: allowSelfSignUp,
      passwordPolicy: {
        minLength: 12,
        requireLowercase: true,
        requireUppercase: true,
        requireDigits: true,
        requireSymbols: true,
        tempPasswordValidity: Duration.days(3),
      },
      mfa: cognito.Mfa.OPTIONAL,
      mfaSecondFactor: { sms: false, otp: true },
      accountRecovery: cognito.AccountRecovery.EMAIL_ONLY,
      deletionProtection: true,
      removalPolicy: RemovalPolicy.RETAIN, // 消すと sub が変わり、学習記録とひも付かなくなる
    });
    userPool.addDomain("UserPoolDomain", {
      cognitoDomain: { domainPrefix: cognitoDomainPrefix },
      managedLoginVersion: cognito.ManagedLoginVersion.CLASSIC_HOSTED_UI,
    });
    const client = userPool.addClient("UserPoolClient", {
      userPoolClientName: `${stackName}-web`,
      generateSecret: false, // PKCE を使う。シークレットを持たない
      oAuth: {
        flows: { authorizationCodeGrant: true },
        scopes: [cognito.OAuthScope.OPENID],
        callbackUrls: [`${siteOrigin}/api/auth/callback`],
        logoutUrls: [`${siteOrigin}/`],
      },
      supportedIdentityProviders: [cognito.UserPoolClientIdentityProvider.COGNITO],
      preventUserExistenceErrors: true,
      enableTokenRevocation: true,
      idTokenValidity: Duration.minutes(5),
      accessTokenValidity: Duration.minutes(5),
      refreshTokenValidity: Duration.minutes(60),
    });
    // 未指定だと SRP などのフローも有効になるので、更新トークンだけに絞る
    client.node.defaultChild.explicitAuthFlows = ["ALLOW_REFRESH_TOKEN_AUTH"];

    // Lambda → CloudFront → API の循環参照を避けるため、Lambda は実行時にこの値を読む（機密情報は含まない）
    new ssm.StringParameter(this, "ConfigParameter", {
      parameterName: configName,
      stringValue: this.toJsonString({
        siteOrigin,
        cognitoDomain: `${cognitoDomainPrefix}.auth.${this.region}.amazoncognito.com`,
        clientId: client.userPoolClientId,
        issuer: `https://cognito-idp.${this.region}.amazonaws.com/${userPool.userPoolId}`,
      }),
    });

    new CfnOutput(this, "SiteUrl", { value: `${siteOrigin}/` });
    new CfnOutput(this, "SiteBucketName", { value: siteBucket.bucketName });
    new CfnOutput(this, "DistributionId", { value: distribution.distributionId });
    new CfnOutput(this, "UserPoolId", { value: userPool.userPoolId });
  }
}
