export type AppConfig = {
  nodeEnv: string;
  port: number;
  publicBaseUrl: string;
  publicBasePath: string;
  botEnabled: boolean;
  maxBotToken: string | null;
  storageMode: "sqlite";
  dataDir: string;
  databaseFile: string;
  adminInviteCode: string;
  localAdminPassword: string;
  authTokenSecret: string;
  maxBodyMb: number;
};

export function loadConfig(): AppConfig {
  const botEnabled = process.env.BOT_ENABLED !== "0";
  const nodeEnv = process.env.NODE_ENV ?? "development";
  const dataDir = process.env.DATA_DIR ?? "./data";
  if (nodeEnv === "production" && (!process.env.DATA_DIR?.trim() || dataDir === "./data" || dataDir === "data")) {
    throw new Error("DATA_DIR must be explicitly set outside the app directory in production");
  }

  return {
    nodeEnv,
    port: Number(process.env.PORT ?? "3080"),
    publicBaseUrl: process.env.PUBLIC_BASE_URL ?? "http://localhost:3080",
    publicBasePath: normalizeBasePath(process.env.PUBLIC_BASE_PATH),
    botEnabled,
    maxBotToken: readOptionalEnv("MAX_BOT_TOKEN"),
    storageMode: "sqlite",
    dataDir,
    databaseFile: process.env.DATABASE_FILE ?? "spravki-v2.db",
    adminInviteCode: botEnabled ? readRequiredEnv("ADMIN_INVITE_CODE") : (readOptionalEnv("ADMIN_INVITE_CODE") ?? "admin-dev"),
    localAdminPassword: readOptionalEnv("LOCAL_ADMIN_PASSWORD") ?? "admin-dev",
    authTokenSecret: readOptionalEnv("AUTH_TOKEN_SECRET") ?? readOptionalEnv("LOCAL_ADMIN_PASSWORD") ?? "dev-auth-secret",
    maxBodyMb: readPositiveNumberEnv("MAX_BODY_MB", 100),
  };
}

function readRequiredEnv(name: string): string {
  const value = readOptionalEnv(name);
  if (!value) {
    throw new Error(`${name} is required`);
  }
  return value;
}

function readOptionalEnv(name: string): string | null {
  const value = process.env[name]?.trim();
  return value ? value : null;
}

function readPositiveNumberEnv(name: string, fallback: number): number {
  const value = Number(process.env[name] ?? fallback);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

function normalizeBasePath(value: string | undefined): string {
  const trimmed = value?.trim();
  if (!trimmed || trimmed === "/") {
    return "";
  }

  const withLeadingSlash = trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
  return withLeadingSlash.replace(/\/+$/, "");
}
