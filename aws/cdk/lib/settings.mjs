// -c で渡された値を検査して、スタックの設定にする
const LOG_DAYS = [7, 14, 30, 60, 90, 180, 365];

function bool(name, v, fallback) {
  if (v === undefined) return fallback;
  if (v === true || v === "true") return true;
  if (v === false || v === "false") return false;
  throw new Error(`${name} は true か false で指定してください`);
}

function int(name, v, fallback, min, max) {
  if (v === undefined) return fallback;
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) throw new Error(`${name} は ${min}〜${max} の整数で指定してください`);
  return n;
}

export function readSettings(get) {
  const stackName = get("stackName") ?? "aip-study";
  if (!/^[a-z][a-z0-9-]{1,30}$/.test(stackName)) throw new Error("stackName は英小文字で始まる 2〜31 文字（英小文字・数字・ハイフン）で指定してください");

  const region = get("region") ?? "ap-northeast-1";
  if (!/^[a-z]{2}(-[a-z]+)+-\d$/.test(region)) throw new Error("region の形式が正しくありません");

  const cognitoDomainPrefix = get("cognitoDomainPrefix");
  if (typeof cognitoDomainPrefix !== "string" || !/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(cognitoDomainPrefix)) {
    throw new Error("-c cognitoDomainPrefix=<接頭辞> を指定してください（英小文字・数字・ハイフン。例: aip-study-7f3k）");
  }
  // Cognito はこれらの語を含むドメインを受け付けない
  if (/aws|amazon|cognito/.test(cognitoDomainPrefix)) throw new Error("cognitoDomainPrefix に aws・amazon・cognito は使えません");

  const logRetentionDays = int("logRetentionDays", get("logRetentionDays"), 30, 1, 365);
  if (!LOG_DAYS.includes(logRetentionDays)) throw new Error(`logRetentionDays は ${LOG_DAYS.join("・")} のどれかで指定してください`);

  return {
    stackName,
    region,
    cognitoDomainPrefix,
    allowSelfSignUp: bool("allowSelfSignUp", get("allowSelfSignUp"), false),
    sessionHours: int("sessionHours", get("sessionHours"), 12, 1, 168),
    logRetentionDays,
  };
}
