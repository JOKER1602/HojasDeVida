import crypto from "node:crypto";
import { config } from "../config.js";
import { q } from "../db/index.js";

/**
 * Tokens de Ciudadanía Digital de cada usuario, guardados SOLO en el servidor y cifrados con
 * AES-256-GCM (nunca en la cookie ni en el navegador). Se necesitan para:
 *  - accessToken → solicitar una Aprobación de documentos en nombre del ciudadano;
 *  - idToken     → cerrar sesión en el proveedor (id_token_hint).
 */
const clave = crypto.createHash("sha256").update(`tokens-cd|${config.identidadSecret}`).digest();

function cifrar(texto: string) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", clave, iv);
  const datos = Buffer.concat([c.update(texto, "utf8"), c.final()]);
  return [iv, c.getAuthTag(), datos].map((b) => b.toString("base64url")).join(".");
}

function descifrar(s: string) {
  const [iv, tag, datos] = s.split(".").map((p) => Buffer.from(p, "base64url"));
  const d = crypto.createDecipheriv("aes-256-gcm", clave, iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(datos), d.final()]).toString("utf8");
}

export async function guardarTokens(usuarioId: number, accessToken: string, idToken: string, expiraEnSeg: number) {
  await q(
    `INSERT INTO tokens_cd (usuario_id, access_token, id_token, expira) VALUES ($1,$2,$3, now() + make_interval(secs => $4))
     ON CONFLICT (usuario_id) DO UPDATE SET access_token = EXCLUDED.access_token, id_token = EXCLUDED.id_token, expira = EXCLUDED.expira`,
    [usuarioId, cifrar(accessToken), cifrar(idToken), expiraEnSeg]);
}

/** access_token vigente (null si expiró: el usuario debe volver a iniciar sesión). */
export async function accessTokenVigente(usuarioId: number): Promise<string | null> {
  const [t] = await q("SELECT access_token FROM tokens_cd WHERE usuario_id = $1 AND expira > now() + interval '30 seconds'", [usuarioId]);
  try { return t ? descifrar(t.access_token) : null; } catch { return null; }
}

/** Devuelve el id_token (para id_token_hint) y borra los tokens del usuario. */
export async function consumirIdToken(usuarioId: number): Promise<string | null> {
  const [t] = await q("DELETE FROM tokens_cd WHERE usuario_id = $1 RETURNING id_token", [usuarioId]);
  try { return t ? descifrar(t.id_token) : null; } catch { return null; }
}
