import crypto from "node:crypto";
import { Router } from "express";
import { ethers } from "ethers";
import { createRemoteJWKSet, jwtVerify } from "jose";
import { z } from "zod";
import { config } from "../config.js";
import { q } from "../db/index.js";
import { hashCompetencias } from "../lib/hash.js";
import { obtenerDiscovery } from "../lib/oidc.js";
import { requiereWallet } from "../lib/sesion.js";

/**
 * Integración con el servicio de APROBACIÓN DE DOCUMENTOS de Ciudadanía Digital.
 * Antes de firmar su aval con la wallet, el garante aprueba la declaración con su identidad
 * digital (validez legal). El IdP devuelve un JWT RS256 firmado que se verifica con su JWKS.
 */
export const aprobacion = Router();

const texto = z.string().trim().min(1).max(500);
let jwks: ReturnType<typeof createRemoteJWKSet> | null = null;

/** Hash que el ciudadano aprueba: liga hoja, versión, contenido del CV y competencias. */
export const hashDeclaracion = (hojaOnchainId: string | number, version: number, hashCv: string, compHash: string) =>
  ethers.solidityPackedKeccak256(["string", "uint256", "uint32", "bytes32", "bytes32"],
    ["AVAL-HDV", BigInt(hojaOnchainId), version, hashCv, compHash]);

aprobacion.post("/solicitar", requiereWallet, async (req, res) => {
  const { hojaVidaId, competencias } = z.object({ hojaVidaId: z.number().int(), competencias: z.array(texto).min(1).max(30) }).parse(req.body);
  const [h] = await q("SELECT id, onchain_id, version, hash FROM hojas_vida WHERE id = $1", [hojaVidaId]);
  if (!h || h.onchain_id == null) return res.status(404).json({ error: "Hoja de vida no registrada on-chain" });
  const [a] = await q("SELECT 1 FROM avales WHERE hoja_vida_id = $1 AND garante = $2", [h.id, req.usuario!.wallet]);
  if (!a) return res.status(403).json({ error: "No fuiste invitado como garante" });

  const compHash = hashCompetencias(competencias);
  const hashAprobado = hashDeclaracion(h.onchain_id, h.version, h.hash, compHash);
  const state = crypto.randomBytes(24).toString("base64url");
  await q(
    `INSERT INTO aprobaciones (usuario_id, hoja_vida_id, version, hash_documento, competencias, competencias_hash, hash_aprobado, state)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [req.usuario!.id, h.id, h.version, h.hash, JSON.stringify(competencias), compHash, hashAprobado, state]);

  const d = await obtenerDiscovery();
  const url = new URL(`${d.issuer}/aprobacion`);
  url.search = new URLSearchParams({
    client_id: config.oidc.clientId,
    redirect_uri: `${config.backendUrl}/api/aprobacion/callback`,
    state, hash: hashAprobado, sub: req.usuario!.sub,
    descripcion: `Declaro que conozco al titular de la hoja de vida #${h.onchain_id} (versión ${h.version}) y avalo: ${competencias.join(", ")}`,
  }).toString();
  res.json({ url: url.toString(), hashAprobado });
});

aprobacion.get("/callback", async (req, res) => {
  const volver = (p: string, hoja?: number) => res.redirect(`${config.frontendUrl}${hoja ? `/hojas/${hoja}` : "/invitaciones"}?${p}`);
  try {
    const d = await obtenerDiscovery();
    jwks ??= createRemoteJWKSet(new URL(d.jwks_uri));
    const { payload } = await jwtVerify(String(req.query.resultado ?? ""), jwks, { issuer: d.issuer, audience: config.oidc.clientId });
    if (payload.typ !== "aprobacion_documento") throw new Error("Tipo de resultado inválido");
    const [ap] = await q(
      `SELECT a.*, u.sub FROM aprobaciones a JOIN usuarios u ON u.id = a.usuario_id WHERE a.state = $1 AND a.estado = 'pendiente'`,
      [payload.state]);
    if (!ap) throw new Error("Solicitud de aprobación desconocida o ya resuelta");
    if (ap.sub !== payload.sub) throw new Error("La aprobación la emitió otro ciudadano");
    if (ap.hash_aprobado !== payload.hash) throw new Error("El hash aprobado no coincide");
    await q("UPDATE aprobaciones SET estado = $2, jti = $3, resuelto_en = now() WHERE id = $1",
      [ap.id, payload.aprobado ? "aprobada" : "rechazada", payload.jti]);
    volver(`aprobacion=${payload.aprobado ? "ok" : "rechazada"}`, ap.hoja_vida_id);
  } catch (e) {
    volver(`aprobacion=error&mensaje=${encodeURIComponent((e as Error).message)}`);
  }
});

/** Estado de la última aprobación del usuario para una hoja (para la interfaz). */
aprobacion.get("/estado/:hojaId", requiereWallet, async (req, res) => {
  const [ap] = await q(
    `SELECT a.id, a.estado, a.version, a.competencias, a.competencias_hash, a.hash_aprobado, a.resuelto_en
     FROM aprobaciones a JOIN hojas_vida h ON h.id = a.hoja_vida_id
     WHERE a.usuario_id = $1 AND a.hoja_vida_id = $2 AND a.version = h.version AND a.hash_documento = h.hash
     ORDER BY a.id DESC LIMIT 1`, [req.usuario!.id, Number(req.params.hojaId)]);
  res.json(ap ?? null);
});
