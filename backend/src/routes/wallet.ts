import crypto from "node:crypto";
import { Router } from "express";
import { ethers } from "ethers";
import { z } from "zod";
import { q } from "../db/index.js";
import { cargarDespliegue, firmarAtestacion } from "../lib/contrato.js";
import { requiereSesion } from "../lib/sesion.js";

export const wallet = Router();
wallet.use(requiereSesion);

const direccion = z.string().refine(ethers.isAddress, "Dirección inválida").transform((a) => ethers.getAddress(a));

/** RF02 paso 1: el backend emite un desafío único que la wallet debe firmar. */
wallet.post("/desafio", async (req, res) => {
  const { address } = z.object({ address: direccion }).parse(req.body);
  const u = req.usuario!;
  const nonce = crypto.randomBytes(16).toString("hex");
  const emitido = new Date();
  const expira = new Date(emitido.getTime() + 5 * 60_000);
  const mensaje = [
    "Plataforma de Hojas de Vida — vinculación de billetera",
    `Ciudadano: ${u.nombres} ${u.apellidos}`,
    `Wallet: ${address}`,
    `Red (chainId): ${cargarDespliegue().chainId}`,
    `Nonce: ${nonce}`,
    `Emitido: ${emitido.toISOString()}`,
    `Expira: ${expira.toISOString()}`,
  ].join("\n");
  await q("INSERT INTO desafios_wallet (nonce, usuario_id, mensaje, expira_en) VALUES ($1,$2,$3,$4)", [nonce, u.id, mensaje, expira]);
  res.json({ nonce, mensaje });
});

/**
 * RF02 paso 2: verifica que quien firmó el desafío controla la wallet y emite la atestación EIP-712
 * con la que la propia wallet llama a vincularWallet() en el contrato.
 */
wallet.post("/vincular", async (req, res) => {
  const { address, nonce, firma } = z.object({ address: direccion, nonce: z.string(), firma: z.string() }).parse(req.body);
  const u = req.usuario!;
  const [d] = await q("SELECT * FROM desafios_wallet WHERE nonce = $1 AND usuario_id = $2", [nonce, u.id]);
  if (!d || d.usado) return res.status(400).json({ error: "Desafío inválido o ya usado" });
  if (new Date(d.expira_en) < new Date()) return res.status(400).json({ error: "Desafío expirado" });
  if (!d.mensaje.includes(`Wallet: ${address}`)) return res.status(400).json({ error: "El desafío no corresponde a esta wallet" });

  let firmante: string;
  try { firmante = ethers.verifyMessage(d.mensaje, firma); } catch { return res.status(400).json({ error: "Firma inválida" }); }
  if (firmante !== address) return res.status(403).json({ error: "La firma no corresponde a la wallet: no puedes vincular una billetera ajena" });

  const lower = address.toLowerCase();
  if (u.wallet && u.wallet !== lower) return res.status(409).json({ error: "Tu identidad ya tiene otra wallet vinculada" });
  const [otro] = await q("SELECT id FROM usuarios WHERE wallet = $1 AND id <> $2", [lower, u.id]);
  if (otro) return res.status(409).json({ error: "Esa wallet ya pertenece a otra identidad" });

  await q("UPDATE desafios_wallet SET usado = TRUE WHERE nonce = $1", [nonce]);
  await q("UPDATE usuarios SET wallet = $1 WHERE id = $2", [lower, u.id]);
  const expira = Math.floor(Date.now() / 1000) + 3600;
  const { firma: atestacion } = await firmarAtestacion(address, u.id_ciudadano, expira);
  res.json({ idCiudadano: u.id_ciudadano, expira, firma: atestacion, contrato: cargarDespliegue().address });
});
