const PRIVATE_KEY_PATTERN =
  /-----BEGIN [A-Z0-9 ]{0,40}PRIVATE KEY-----(?:[^-]|-(?!----)){0,65536}(?:-----END [A-Z0-9 ]{0,40}PRIVATE KEY-----)?/gu;
const AUTH_HEADER_PATTERN = /\b(?:Bearer|Basic)\s+[A-Za-z0-9._~+/-]{8,}={0,2}\b/giu;
const PREFIXED_KEY_PATTERN = /\b(?:sk|rk|pk|api|key|token)[-_][A-Za-z0-9_-]{12,}\b/giu;
const GITHUB_TOKEN_PATTERN = /\b(?:gh[pousr]_[A-Za-z0-9]{20,255}|github_pat_[A-Za-z0-9_]{20,255})\b/gu;
const AWS_KEY_PATTERN = /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/gu;
const GOOGLE_KEY_PATTERN = /\bAIza[0-9A-Za-z_-]{30,}/gu;
const PROVIDER_KEY_PATTERN = /\b(?:xai-|gsk_)[A-Za-z0-9]{20,}/gu;
const SLACK_TOKEN_PATTERN = /\bxox[abeoprs]-[A-Za-z0-9-]{10,255}/gu;
const ENV_KEY_PATTERN =
  /\b(?:ANTHROPIC_API_KEY|OPENAI_API_KEY|API_KEY|ACCESS_TOKEN|AUTH_TOKEN|aws_secret_access_key|aws_session_token)\s*[:=]\s*[^\s,;]+/giu;
const JSON_SECRET_PATTERN =
  /("(?:[A-Za-z0-9_-]{0,40}[_-])?(?:api[_-]?key|token|secret|password|passwd)"\s{0,8}:\s{0,8})"[^"\n]{0,4096}"/giu;
const URL_CREDENTIALS_PATTERN = /(\b[a-z][a-z0-9+.-]{0,20}:\/\/[^\s:@/]{1,256}:)[^\s@/]{1,256}@/giu;

const ANY_WHITESPACE_PATTERN = /\s/u;

export function containsDesktopCredential(value: string): boolean {
  const text = value.replace(/[\p{Cc}\p{Cf}]/gu, " ");
  if (redactCredentialText(text) === text) return false;
  const paths = text.replace(/\b(?:api|key|token)(?:[-_][a-z]{2,15}){1,4}(?=\.[a-z]{1,6}\b)|(?<=\/)api(?:[-_][a-z]{2,15}){1,4}(?=[/?#\s]|$)/gu, "path");
  return redactCredentialText(paths) !== paths;
}

export function redactCredentialText(value: string): string {
  let text = value;
  if (text.includes("PRIVATE KEY")) {
    text = text.replace(PRIVATE_KEY_PATTERN, "[redacted]");
  }
  if (ANY_WHITESPACE_PATTERN.test(text)) {
    text = text.replace(AUTH_HEADER_PATTERN, "[redacted]");
  }
  const hasDashOrUnderscore = text.includes("-") || text.includes("_");
  if (hasDashOrUnderscore) {
    text = text.replace(PREFIXED_KEY_PATTERN, "[redacted]");
  }
  if (text.includes("gh") || text.includes("github_pat_")) {
    text = text.replace(GITHUB_TOKEN_PATTERN, "[redacted]");
  }
  if (text.includes("AKIA") || text.includes("ASIA")) {
    text = text.replace(AWS_KEY_PATTERN, "[redacted]");
  }
  if (text.includes("AIza")) {
    text = text.replace(GOOGLE_KEY_PATTERN, "[redacted]");
  }
  if (text.includes("xai-") || text.includes("gsk_")) {
    text = text.replace(PROVIDER_KEY_PATTERN, "[redacted]");
  }
  if (text.includes("xox")) {
    text = text.replace(SLACK_TOKEN_PATTERN, "[redacted]");
  }
  const hasColon = text.includes(":");
  if (hasColon || text.includes("=")) {
    text = text.replace(ENV_KEY_PATTERN, "[redacted]");
  }
  if (hasColon && text.includes("\"")) {
    text = text.replace(JSON_SECRET_PATTERN, "$1\"[redacted]\"");
  }
  if (text.includes("://") && text.includes("@")) {
    text = text.replace(URL_CREDENTIALS_PATTERN, "$1[redacted]@");
  }
  return text;
}
