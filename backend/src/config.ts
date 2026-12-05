import "dotenv/config";

const req = (k: string, def?: string) => {
  const v = process.env[k] ?? def;
  if (v === undefined) throw new Error(`Falta la variable de entorno ${k}`);
  return v;
};

export const config = {
  produccion: process.env.NODE_ENV === "production",
  port: Number(req("PORT", "3000")),
  frontendUrl: req("FRONTEND_URL", "http://localhost:5173"),
  backendUrl: req("BACKEND_URL", "http://localhost:3000"),
  databaseUrl: req("DATABASE_URL", "postgres://hdv:hdv@localhost:5434/hojasdevida"),
  sessionSecret: new TextEncoder().encode(req("SESSION_SECRET", "dev-session-secret-change-me")),
  identidadSecret: req("IDENTIDAD_SECRET", "dev-identidad-secret"),
  oidc: {
    issuer: req("OIDC_ISSUER", "http://localhost:4000"),
    clientId: req("OIDC_CLIENT_ID", "hojas-de-vida"),
    clientSecret: req("OIDC_CLIENT_SECRET", "secreto-dev"),
    redirectUri: req("OIDC_REDIRECT_URI", "http://localhost:3000/api/auth/callback"),
    scopes: req("OIDC_SCOPES", "openid nombre documento_identidad email celular fecha_nacimiento"),
  },
  contractDeployment: req("CONTRACT_DEPLOYMENT", "src/contracts/HojasDeVida.localhost.json"),
  rpcUrls: req("RPC_URLS", "http://127.0.0.1:8545").split(",").map((s) => s.trim()).filter(Boolean),
  confirmaciones: Number(req("CONFIRMACIONES", "1")),
  indexerIntervalMs: Number(req("INDEXER_INTERVAL_MS", "3000")),
  registradorKey: req("REGISTRADOR_PRIVATE_KEY", ""),
  /** Máximo de hojas de vida por persona (anti-spam). */
  maxHojasPorUsuario: Number(req("MAX_HOJAS_POR_USUARIO", "5")),
  /** Si es "0", la declaración de aval no exige aprobación de Ciudadanía Digital (solo pruebas). */
  exigirAprobacion: req("EXIGIR_APROBACION_CD", "1") !== "0",
};
