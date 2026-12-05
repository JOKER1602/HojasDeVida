import { Router } from "express";
import { SignJWT, jwtVerify } from "jose";
import { config } from "../config.js";
import { q } from "../db/index.js";
import { idCiudadano } from "../lib/hash.js";
import { completarLogin, iniciarLogin, issValido, urlCierreSesion } from "../lib/oidc.js";
import { consumirIdToken, guardarTokens } from "../lib/tokensCd.js";
import { cerrarSesion, crearSesion, type Usuario } from "../lib/sesion.js";
import { rutaInternaSegura } from "../lib/seguridad.js";

export const auth = Router();
const COOKIE_OIDC = "hdv_oidc";

/** RF01: redirige a Ciudadanía Digital (Authorization Code + PKCE). */
auth.get("/login", async (req, res) => {
  const { url, state, nonce, codeVerifier } = await iniciarLogin();
  const volver = rutaInternaSegura(req.query.volver); // evita open redirect ("//sitio-malicioso")
  const transaccion = await new SignJWT({ state, nonce, codeVerifier, volver })
    .setProtectedHeader({ alg: "HS256" }).setExpirationTime("10m").sign(config.sessionSecret);
  res.cookie(COOKIE_OIDC, transaccion, { httpOnly: true, sameSite: "lax", secure: config.produccion, maxAge: 600_000, path: "/api/auth" });
  res.redirect(url);
});

auth.get("/callback", async (req, res) => {
  const fallo = (msg: string) => res.redirect(`${config.frontendUrl}/?error=${encodeURIComponent(msg)}`);
  const cookie = req.cookies?.[COOKIE_OIDC];
  res.clearCookie(COOKIE_OIDC, { path: "/api/auth" });
  if (!cookie) return fallo("Sesión de login expirada");
  const { payload: t } = await jwtVerify(cookie, config.sessionSecret).catch(() => ({ payload: null as any }));
  if (!t || t.state !== req.query.state) return fallo("state inválido");
  if (!(await issValido(req.query.iss))) return fallo("Emisor (iss) inesperado en la respuesta");
  if (typeof req.query.code !== "string") return fallo(String(req.query.error_description ?? req.query.error ?? "Falta el código"));

  try {
    const { ciudadano: c, accessToken, idToken, expiraEn } = await completarLogin(req.query.code, t.codeVerifier, t.nonce);
    // El CI es único: la misma persona siempre obtiene la misma cuenta (no hay identidades múltiples)
    const [u] = await q<Usuario>(
      `INSERT INTO usuarios (sub, ci, id_ciudadano, nombres, apellidos, email, celular, fecha_nacimiento)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
       ON CONFLICT (ci) DO UPDATE SET sub = EXCLUDED.sub, nombres = EXCLUDED.nombres, apellidos = EXCLUDED.apellidos,
         email = EXCLUDED.email, celular = EXCLUDED.celular,
         fecha_nacimiento = COALESCE(EXCLUDED.fecha_nacimiento, usuarios.fecha_nacimiento)
       RETURNING *`,
      [c.sub, c.ci, idCiudadano(config.identidadSecret, c.ci), c.nombres, c.apellidos, c.email, c.celular, c.fechaNacimiento]
    );
    await guardarTokens(u.id, accessToken, idToken, expiraEn);
    await crearSesion(res, u.id);
    res.redirect(`${config.frontendUrl}${rutaInternaSegura(t.volver)}`);
  } catch (e) {
    console.error("[auth] callback", e);
    fallo((e as Error).message);
  }
});

auth.get("/me", (req, res) => {
  const u = req.usuario;
  if (!u) return res.json({ usuario: null });
  res.json({
    usuario: {
      id: u.id, nombres: u.nombres, apellidos: u.apellidos, email: u.email, celular: u.celular,
      ci: u.ci.replace(/.(?=.{3})/g, "•"), // CI enmascarado
      idCiudadano: u.id_ciudadano, wallet: u.wallet, walletOnchain: u.wallet_onchain, sub: u.sub,
    },
  });
});

auth.post("/logout", async (req, res) => {
  cerrarSesion(res);
  // Cierre en el proveedor: /session/end exige id_token_hint y post_logout_redirect_uri registrada
  const idToken = req.usuario ? await consumirIdToken(req.usuario.id) : null;
  res.json({ ok: true, salir: await urlCierreSesion(idToken) });
});
