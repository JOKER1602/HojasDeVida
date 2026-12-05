import type { Request, Response, NextFunction } from "express";
import { SignJWT, jwtVerify } from "jose";
import { config } from "../config.js";
import { q } from "../db/index.js";

export const COOKIE_SESION = "hdv_sesion";
// secure en producción (HTTPS); sameSite=lax mitiga CSRF junto con verificarOrigen
const opcionesCookie = { httpOnly: true, sameSite: "lax" as const, secure: config.produccion, path: "/" };

export async function crearSesion(res: Response, usuarioId: number) {
  const token = await new SignJWT({ uid: usuarioId })
    .setProtectedHeader({ alg: "HS256" }).setIssuedAt().setExpirationTime("8h").sign(config.sessionSecret);
  res.cookie(COOKIE_SESION, token, { ...opcionesCookie, maxAge: 8 * 3600 * 1000 });
}

export function cerrarSesion(res: Response) {
  res.clearCookie(COOKIE_SESION, opcionesCookie);
}

export interface Usuario {
  id: number; sub: string; ci: string; id_ciudadano: string; nombres: string; apellidos: string;
  email: string | null; celular: string | null; wallet: string | null; wallet_onchain: boolean;
}

declare global {
  namespace Express { interface Request { usuario?: Usuario } }
}

export async function cargarUsuario(req: Request, _res: Response, next: NextFunction) {
  const token = req.cookies?.[COOKIE_SESION];
  if (token) {
    try {
      const { payload } = await jwtVerify(token, config.sessionSecret);
      const [u] = await q<Usuario>("SELECT * FROM usuarios WHERE id = $1", [payload.uid]);
      if (u) req.usuario = u;
    } catch { /* sesión inválida o expirada */ }
  }
  next();
}

export function requiereSesion(req: Request, res: Response, next: NextFunction) {
  if (!req.usuario) return res.status(401).json({ error: "Inicia sesión con Ciudadanía Digital" });
  next();
}

export function requiereWallet(req: Request, res: Response, next: NextFunction) {
  if (!req.usuario) return res.status(401).json({ error: "Inicia sesión con Ciudadanía Digital" });
  if (!req.usuario.wallet) return res.status(403).json({ error: "Vincula tu billetera Ethereum primero" });
  next();
}
