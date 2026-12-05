import type { RequestHandler } from "express";
import { config } from "../config.js";

/**
 * Cabeceras de seguridad (equivalente mínimo a helmet, sin dependencias).
 * - nosniff, frame-ancestors none (clickjacking), referrer estricto, CSP para respuestas JSON.
 */
export const cabecerasSeguridad: RequestHandler = (_req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
  res.setHeader("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'");
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  if (config.produccion) res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  res.removeHeader("X-Powered-By");
  next();
};

/**
 * Limitador de peticiones en memoria por IP (ventana fija).
 * Suficiente para un único proceso; en producción con varias réplicas se usaría Redis.
 */
export function limitar(opts: { ventanaMs: number; max: number; nombre: string }): RequestHandler {
  const cubetas = new Map<string, { n: number; reinicio: number }>();
  setInterval(() => {
    const ahora = Date.now();
    for (const [k, v] of cubetas) if (v.reinicio < ahora) cubetas.delete(k);
  }, opts.ventanaMs).unref();
  return (req, res, next) => {
    const clave = `${req.ip}`;
    const ahora = Date.now();
    const c = cubetas.get(clave);
    if (!c || c.reinicio < ahora) {
      cubetas.set(clave, { n: 1, reinicio: ahora + opts.ventanaMs });
      return next();
    }
    c.n++;
    res.setHeader("RateLimit-Remaining", Math.max(0, opts.max - c.n));
    if (c.n > opts.max) {
      res.setHeader("Retry-After", Math.ceil((c.reinicio - ahora) / 1000));
      return res.status(429).json({ error: `Demasiadas solicitudes (${opts.nombre}). Intente más tarde.` });
    }
    next();
  };
}

/** Solo rutas relativas internas: bloquea "//evil.com", "/\\evil.com" y esquemas (open redirect). */
export function rutaInternaSegura(v: unknown): string {
  if (typeof v !== "string" || v.length > 200) return "/";
  if (!/^\/(?![\/\\])[\w\-./?=&%#]*$/.test(v)) return "/";
  return v;
}

/** Protección CSRF básica para métodos que cambian estado: exige el Origin del frontend. */
export const verificarOrigen: RequestHandler = (req, res, next) => {
  if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return next();
  const origen = req.get("origin");
  if (origen && origen !== config.frontendUrl && origen !== config.backendUrl) {
    return res.status(403).json({ error: "Origen no permitido" });
  }
  next();
};

/** En producción se niega a arrancar con secretos de desarrollo. */
export function validarSecretosProduccion() {
  if (!config.produccion) return;
  const debiles = [];
  if (process.env.SESSION_SECRET === undefined || process.env.SESSION_SECRET.length < 32) debiles.push("SESSION_SECRET");
  if (process.env.IDENTIDAD_SECRET === undefined || process.env.IDENTIDAD_SECRET.length < 32) debiles.push("IDENTIDAD_SECRET");
  if (!config.registradorKey) debiles.push("REGISTRADOR_PRIVATE_KEY");
  if (config.oidc.clientSecret === "secreto-dev") debiles.push("OIDC_CLIENT_SECRET");
  // El token de notificación protege el webhook del aprobador: debe ser largo y aleatorio
  if (config.aprobador.tokenNotificacion.length < 32) debiles.push("APROBADOR_TOKEN_NOTIFICACION");
  if (debiles.length) throw new Error(`Secretos débiles o ausentes en producción: ${debiles.join(", ")}`);
}
