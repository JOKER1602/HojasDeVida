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
    // Scopes públicos oficiales: profile = CI + nombre completo (nombre y documento_identidad están deprecados)
    scopes: req("OIDC_SCOPES", "openid profile email celular fecha_nacimiento"),
    /** Método registrado en el portal: "client_secret_post" (Post) o "client_secret_basic" (Basic). */
    tokenAuth: req("OIDC_TOKEN_AUTH", "client_secret_post") as "client_secret_post" | "client_secret_basic",
    /** PKCE S256: obligatorio solo para apps móviles, pero el proveedor lo admite y protege el código. */
    pkce: req("OIDC_PKCE", "1") !== "0",
    postLogoutUri: req("OIDC_POST_LOGOUT_URI", "http://localhost:5173/"),
  },
  /** Mecanismo «Aprobación de documentos» (Aprobador). Datos de la configuración del portal developer. */
  aprobador: {
    url: req("APROBADOR_URL", "http://localhost:4000/aprobador"),            // «URL de servidor»
    token: req("APROBADOR_TOKEN", "token-aprobador-dev"),                     // «Token de aprobador»
    tokenNotificacion: req("APROBADOR_TOKEN_NOTIFICACION", "token-notificacion-dev"), // lo eliges tú al registrar
  },
  /** Servicio «Avisos» (push / correo, sin validez legal). */
  avisos: {
    url: req("AVISOS_URL", "http://localhost:4000/avisos"),                   // «URL» del registro
    token: req("AVISOS_TOKEN", "token-avisos-dev"),                           // «Token» del registro
    plantilla: req("AVISOS_PLANTILLA", "6f1c2b3a-0000-4000-8000-000000000001"), // «Código» de la plantilla
    // El portal exige una URL base pública: si no es el frontend, se fija el sufijo en vez de la ruta interna
    redireccionFija: process.env.AVISOS_REDIRECCION_FIJA || undefined,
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
