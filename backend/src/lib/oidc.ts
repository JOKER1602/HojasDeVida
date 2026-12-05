import crypto from "node:crypto";
import { createRemoteJWKSet, jwtVerify, type JWTPayload } from "jose";
import { config } from "../config.js";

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
    const r = await fetch(`${config.oidc.issuer}/.well-known/openid-configuration`);
    if (!r.ok) throw new Error(`No se pudo leer la configuración OIDC (${r.status})`);
    discovery = (await r.json()) as Discovery;
    jwks = createRemoteJWKSet(new URL(discovery.jwks_uri));
  }
  return discovery;
}

const aleatorio = () => crypto.randomBytes(32).toString("base64url");

/** Genera state, nonce y PKCE, y construye la URL de autorización. */
export async function iniciarLogin() {
  const d = await obtenerDiscovery();
  const state = aleatorio();
  const nonce = aleatorio();
  const codeVerifier = aleatorio();
  const codeChallenge = crypto.createHash("sha256").update(codeVerifier).digest("base64url");
  const url = new URL(d.authorization_endpoint);
  url.search = new URLSearchParams({
    response_type: "code",
    client_id: config.oidc.clientId,
    redirect_uri: config.oidc.redirectUri,
    scope: config.oidc.scopes,
    state,
    nonce,
    code_challenge: codeChallenge,
    code_challenge_method: "S256",
  }).toString();
  return { url: url.toString(), state, nonce, codeVerifier };
}

export interface ClaimsCiudadania extends JWTPayload {
  documento_identidad?: { tipo_documento: string; numero_documento: string; complemento?: string };
  nombre?: { nombres: string; primer_apellido: string; segundo_apellido?: string };
  fecha_nacimiento?: string;
  email?: string;
  celular?: string;
}

/** Intercambia el código por tokens, valida el id_token (firma, iss, aud, exp, nonce) y lee /me. */
export async function completarLogin(code: string, codeVerifier: string, nonce: string) {
  const d = await obtenerDiscovery();
  const r = await fetch(d.token_endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: config.oidc.redirectUri,
      client_id: config.oidc.clientId,
      client_secret: config.oidc.clientSecret,
      code_verifier: codeVerifier,
    }),
  });
  const tokens = (await r.json()) as { id_token?: string; access_token?: string; error?: string };
  if (!r.ok || !tokens.id_token || !tokens.access_token) throw new Error(`Error en /token: ${tokens.error ?? r.status}`);

  const { payload } = await jwtVerify<ClaimsCiudadania>(tokens.id_token, jwks!, {
    issuer: d.issuer,
    audience: config.oidc.clientId,
  });
  if (payload.nonce !== nonce) throw new Error("nonce inválido");

  const ui = await fetch(d.userinfo_endpoint, { headers: { Authorization: `Bearer ${tokens.access_token}` } });
  const userinfo = ui.ok ? ((await ui.json()) as ClaimsCiudadania) : {};
  if (userinfo.sub && userinfo.sub !== payload.sub) throw new Error("sub de /me no coincide con el id_token");
  return { claims: { ...payload, ...userinfo } as ClaimsCiudadania, idToken: tokens.id_token };
}
