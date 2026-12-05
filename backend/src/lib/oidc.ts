import crypto from "node:crypto";
import { createRemoteJWKSet, jwtVerify, type JWTPayload } from "jose";
import { config } from "../config.js";

/**
 * Cliente OpenID Connect del mecanismo de AUTENTICACIÓN de Ciudadanía Digital, según
 * developer.ciudadaniadigital.bo (Mecanismos → Autenticación): discovery, /auth, /token (Basic o Post),
 * /me con el claim `profile`, /session/end con id_token_hint y client_credentials (b2b) para Avisos.
 */
interface Discovery {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  userinfo_endpoint: string;
  jwks_uri: string;
  end_session_endpoint?: string;
}

let discovery: Discovery | null = null;
let jwks: ReturnType<typeof createRemoteJWKSet> | null = null;

export async function obtenerDiscovery(): Promise<Discovery> {
  if (!discovery) {
    const r = await fetch(`${config.oidc.issuer}/.well-known/openid-configuration`, { signal: AbortSignal.timeout(8000) });
    if (!r.ok) throw new Error(`No se pudo leer la configuración OIDC (${r.status})`);
    discovery = (await r.json()) as Discovery;
    jwks = createRemoteJWKSet(new URL(discovery.jwks_uri)); // oficial: /certs
  }
  return discovery;
}

const aleatorio = () => crypto.randomBytes(32).toString("base64url"); // 43 caracteres (≥ 30 que pide la guía)

/** Genera state, nonce y (opcional) PKCE, y construye la URL de autorización. */
export async function iniciarLogin() {
  const d = await obtenerDiscovery();
  const state = aleatorio();
  const nonce = aleatorio();
  const codeVerifier = config.oidc.pkce ? aleatorio() : "";
  const params: Record<string, string> = {
    response_type: "code",
    client_id: config.oidc.clientId,
    redirect_uri: config.oidc.redirectUri,
    scope: config.oidc.scopes,
    state,
    nonce,
  };
  if (codeVerifier) {
    params.code_challenge = crypto.createHash("sha256").update(codeVerifier).digest("base64url");
    params.code_challenge_method = "S256";
  }
  const url = new URL(d.authorization_endpoint);
  url.search = new URLSearchParams(params).toString();
  return { url: url.toString(), state, nonce, codeVerifier };
}

/** Autenticación del cliente en /token según el método registrado en el portal (Basic o Post). */
function autenticacionCliente(body: URLSearchParams): Record<string, string> {
  if (config.oidc.tokenAuth === "client_secret_basic") {
    // La guía oficial pide el secret codificado con urlEncode dentro del esquema Basic
    const basic = Buffer.from(`${encodeURIComponent(config.oidc.clientId)}:${encodeURIComponent(config.oidc.clientSecret)}`).toString("base64");
    return { Authorization: `Basic ${basic}` };
  }
  body.set("client_id", config.oidc.clientId);
  body.set("client_secret", config.oidc.clientSecret);
  return {};
}

type Nombre = { nombres: string; primer_apellido: string; segundo_apellido?: string };
type Documento = { tipo_documento?: string; numero_documento: string; complemento?: string };

export interface ClaimsCiudadania extends JWTPayload {
  /** Scope `profile` (oficial): documento de identidad y nombre completo. */
  profile?: { documento_identidad?: Documento; nombre?: Nombre };
  /** Scopes deprecados (compatibilidad con integraciones antiguas). */
  documento_identidad?: Documento;
  nombre?: Nombre;
  fecha_nacimiento?: string;
  email?: string;
  celular?: string;
}

export interface Ciudadano {
  sub: string;
  ci: string;               // número + complemento ("1234567-1D") si corresponde
  nombres: string;
  apellidos: string;
  email: string | null;
  celular: string | null;
  fechaNacimiento: string | null; // ISO YYYY-MM-DD
}

/** El proveedor oficial entrega la fecha como DD/MM/YYYY; se normaliza a ISO. */
export function fechaIso(f?: string | null): string | null {
  if (!f) return null;
  const dmy = f.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (dmy) return `${dmy[3]}-${dmy[2]}-${dmy[1]}`;
  return /^\d{4}-\d{2}-\d{2}/.test(f) ? f.slice(0, 10) : null;
}

/** Normaliza los claims del formato oficial (`profile`) y del deprecado (claims sueltos). */
export function normalizarClaims(c: ClaimsCiudadania): Ciudadano {
  const doc = c.profile?.documento_identidad ?? c.documento_identidad;
  const nom = c.profile?.nombre ?? c.nombre;
  if (!c.sub || !doc?.numero_documento || !nom?.nombres) throw new Error("Ciudadanía Digital no entregó el perfil (scope profile)");
  const numero = String(doc.numero_documento).trim();
  const ci = doc.complemento && !numero.includes("-") ? `${numero}-${doc.complemento}` : numero;
  return {
    sub: c.sub,
    ci,
    nombres: nom.nombres,
    apellidos: [nom.primer_apellido, nom.segundo_apellido].filter(Boolean).join(" "),
    email: c.email ?? null,
    celular: c.celular ?? null,
    fechaNacimiento: fechaIso(c.fecha_nacimiento),
  };
}

/** Intercambia el código por tokens, valida el id_token (firma, iss, aud, exp, nonce) y lee /me. */
export async function completarLogin(code: string, codeVerifier: string, nonce: string) {
  const d = await obtenerDiscovery();
  const body = new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: config.oidc.redirectUri });
  if (codeVerifier) body.set("code_verifier", codeVerifier);
  const headers = { "Content-Type": "application/x-www-form-urlencoded", ...autenticacionCliente(body) };
  const r = await fetch(d.token_endpoint, { method: "POST", headers, body, signal: AbortSignal.timeout(10_000) });
  const tokens = (await r.json().catch(() => ({}))) as {
    id_token?: string; access_token?: string; refresh_token?: string; expires_in?: number; error?: string; message?: string;
  };
  if (!r.ok || !tokens.id_token || !tokens.access_token) throw new Error(`Error en /token: ${tokens.error ?? tokens.message ?? r.status}`);

  const { payload } = await jwtVerify<ClaimsCiudadania>(tokens.id_token, jwks!, {
    issuer: d.issuer,
    audience: config.oidc.clientId,
    algorithms: ["RS256", "PS256", "ES256"], // id_token_signing_alg_values_supported del proveedor
  });
  if (payload.nonce !== nonce) throw new Error("nonce inválido");

  const ui = await fetch(d.userinfo_endpoint, { headers: { Authorization: `Bearer ${tokens.access_token}` }, signal: AbortSignal.timeout(10_000) });
  if (!ui.ok) throw new Error(`Error en /me (${ui.status})`);
  const userinfo = (await ui.json()) as ClaimsCiudadania;
  if (userinfo.sub !== payload.sub) throw new Error("sub de /me no coincide con el id_token");
  return {
    ciudadano: normalizarClaims({ ...payload, ...userinfo }),
    idToken: tokens.id_token,
    accessToken: tokens.access_token,
    expiraEn: Number(tokens.expires_in ?? 3600),
  };
}

/** RFC 9207: si el proveedor envía `iss` en el retorno, debe ser el emisor esperado (evita mix-up). */
export async function issValido(iss: unknown) {
  if (iss === undefined) return true;
  const d = await obtenerDiscovery();
  return iss === d.issuer;
}

let tokenB2b: { valor: string; expira: number } | null = null;

/** Flujo Client Credentials (Autenticación b2b): token de la aplicación para el servicio de Avisos. */
export async function tokenAplicacion(): Promise<string> {
  if (tokenB2b && tokenB2b.expira > Date.now() + 30_000) return tokenB2b.valor;
  const d = await obtenerDiscovery();
  const body = new URLSearchParams({ grant_type: "client_credentials" });
  const headers = { "Content-Type": "application/x-www-form-urlencoded", ...autenticacionCliente(body) };
  const r = await fetch(d.token_endpoint, { method: "POST", headers, body, signal: AbortSignal.timeout(10_000) });
  const t = (await r.json().catch(() => ({}))) as { access_token?: string; expires_in?: number; message?: string; error?: string };
  if (!r.ok || !t.access_token) throw new Error(`client_credentials rechazado: ${t.message ?? t.error ?? r.status}`);
  tokenB2b = { valor: t.access_token, expira: Date.now() + Number(t.expires_in ?? 600) * 1000 };
  return t.access_token;
}

/** URL de cierre de sesión oficial: /session/end?id_token_hint&post_logout_redirect_uri. */
export async function urlCierreSesion(idToken: string | null) {
  const d = await obtenerDiscovery().catch(() => null);
  if (!d?.end_session_endpoint || !idToken) return null;
  const u = new URL(d.end_session_endpoint);
  u.search = new URLSearchParams({ id_token_hint: idToken, post_logout_redirect_uri: config.oidc.postLogoutUri }).toString();
  return u.toString();
}
