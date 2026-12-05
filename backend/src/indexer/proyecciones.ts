import type { PoolClient } from "pg";
import { ethers } from "ethers";
import { ESTADOS, RESULTADOS } from "../lib/contrato.js";

export interface EventoIndexado {
  nombre: string;
  hojaId: string | null;
  args: Record<string, string>;
}

const eth = (wei: string) => `${ethers.formatEther(wei)} ETH`;

/**
 * Aplica un evento de la blockchain a las tablas de proyección (estado espejo off-chain).
 * Debe ser determinista: se reejecuta completo tras una reorganización de bloques.
 */
export async function aplicarEvento(c: PoolClient, ev: EventoIndexado, conNotificaciones: boolean) {
  const a = ev.args;
  const hoja = ev.hojaId != null
    ? (await c.query("SELECT id, usuario_id FROM hojas_vida WHERE onchain_id = $1", [ev.hojaId])).rows[0]
    : undefined;

  const notificarUsuario = async (usuarioId: number | undefined, tipo: string, mensaje: string) => {
    if (!conNotificaciones || !usuarioId) return;
    await c.query("INSERT INTO notificaciones (usuario_id, tipo, mensaje, hoja_vida_id) VALUES ($1,$2,$3,$4)",
      [usuarioId, tipo, mensaje, hoja?.id ?? null]);
  };
  const notificarWallet = async (wallet: string, tipo: string, mensaje: string) => {
    const u = (await c.query("SELECT id FROM usuarios WHERE wallet = $1", [wallet.toLowerCase()])).rows[0];
    await notificarUsuario(u?.id, tipo, mensaje);
  };
  const notificarParticipantes = async (tipo: string, mensaje: string) => {
    if (!hoja) return;
    await notificarUsuario(hoja.usuario_id, tipo, mensaje);
    const gs = (await c.query("SELECT garante FROM avales WHERE hoja_vida_id = $1", [hoja.id])).rows;
    for (const g of gs) await notificarWallet(g.garante, tipo, mensaje);
  };

  switch (ev.nombre) {
    case "WalletVinculada":
      await c.query(
        `UPDATE usuarios SET wallet = $2, wallet_onchain = TRUE
         WHERE id_ciudadano = $1 AND (wallet IS NULL OR wallet = $2)`,
        [a.idCiudadano.toLowerCase(), a.wallet.toLowerCase()]);
      break;

    case "HojaVidaRegistrada":
      if (!hoja) {
        const r = await c.query(
          `UPDATE hojas_vida SET onchain_id = $1, estado = 'Registrada', actualizado_en = now()
           WHERE id = (SELECT h.id FROM hojas_vida h JOIN usuarios u ON u.id = h.usuario_id
                       WHERE u.wallet = $2 AND h.hash = $3 AND h.onchain_id IS NULL ORDER BY h.id LIMIT 1)`,
          [ev.hojaId, a.postulante.toLowerCase(), a.hashDocumento]);
        if (r.rowCount === 0) console.warn(`[indexador] hoja ${ev.hojaId} registrada sin CV off-chain asociado`);
      }
      break;

    case "HojaVidaActualizada":
      if (!hoja) break;
      await c.query(
        `UPDATE hojas_vida h SET version = $2, hash = $3,
           datos = COALESCE((SELECT v.datos FROM versiones_hoja_vida v WHERE v.hoja_vida_id = h.id AND v.hash = $3
                             ORDER BY v.version DESC LIMIT 1), h.datos),
           actualizado_en = now()
         WHERE h.id = $1`, [hoja.id, Number(a.version), a.hashDocumento]);
      await c.query("UPDATE avales SET certificado = FALSE, monto_wei = 0 WHERE hoja_vida_id = $1", [hoja.id]);
      await notificarParticipantes("actualizacion", `La hoja de vida #${ev.hojaId} cambió (versión ${a.version}): los avales anteriores ya no son válidos`);
      break;

    case "EstadoCambiado":
      if (hoja) await c.query("UPDATE hojas_vida SET estado = $2, actualizado_en = now() WHERE id = $1", [hoja.id, ESTADOS[Number(a.nuevo)]]);
      break;

    case "GarantiaDepositada":
      if (hoja) await c.query("UPDATE hojas_vida SET deposito_wei = $2 WHERE id = $1", [hoja.id, a.monto]);
      break;

    case "GaranteInvitado":
      if (!hoja) break;
      await c.query("INSERT INTO avales (hoja_vida_id, garante) VALUES ($1,$2) ON CONFLICT DO NOTHING", [hoja.id, a.garante.toLowerCase()]);
      await notificarWallet(a.garante, "invitacion", `Fuiste registrado como garante de la hoja de vida #${ev.hojaId}`);
      break;

    case "GaranteReemplazado":
      if (!hoja) break;
      // El GaranteInvitado del nuevo garante llega en el mismo tx; aquí se retira al anterior
      await c.query("DELETE FROM avales WHERE hoja_vida_id = $1 AND garante = $2", [hoja.id, a.anterior.toLowerCase()]);
      await notificarWallet(a.anterior, "reemplazo", `Fuiste reemplazado como garante de la hoja #${ev.hojaId}; tu depósito quedó disponible para retiro`);
      break;

    case "CompetenciasCertificadas":
      if (hoja) await c.query(
        "UPDATE avales SET certificado = TRUE, version = $3, competencias_hash = $4 WHERE hoja_vida_id = $1 AND garante = $2",
        [hoja.id, a.garante.toLowerCase(), Number(a.version), a.competencias]);
      break;

    case "AvalRegistrado":
      if (!hoja) break;
      await c.query("UPDATE avales SET monto_wei = $3 WHERE hoja_vida_id = $1 AND garante = $2", [hoja.id, a.garante.toLowerCase(), a.monto]);
      await notificarUsuario(hoja.usuario_id, "aval", `Un garante depositó ${eth(a.monto)} para tu hoja de vida`);
      break;

    case "HojaVidaCertificada":
      await notificarUsuario(hoja?.usuario_id, "certificada", `¡Tu hoja de vida #${ev.hojaId} está certificada con tres avales!`);
      break;

    case "ProfesionalContratado":
      if (!hoja) break;
      await c.query("UPDATE hojas_vida SET contratante = $2 WHERE id = $1", [hoja.id, a.contratante.toLowerCase()]);
      await notificarParticipantes("contratacion", `La hoja de vida #${ev.hojaId} fue contratada; inicia el periodo de evaluación`);
      break;

    case "ProfesionalEvaluado":
      await notificarParticipantes("evaluacion", `Resultado de la evaluación de la hoja #${ev.hojaId}: ${RESULTADOS[Number(a.resultado)]}`);
      break;

    case "EvaluacionImpugnada":
      if (hoja) {
        const h = (await c.query("SELECT contratante FROM hojas_vida WHERE id = $1", [hoja.id])).rows[0];
        if (h?.contratante) await notificarWallet(h.contratante, "impugnacion", `La evaluación de la hoja #${ev.hojaId} fue impugnada`);
      }
      break;

    case "VotoArbitral":
      await c.query(
        `INSERT INTO votos_arbitrales (hoja_onchain_id, arbitro, veredicto, votos) VALUES ($1,$2,$3,$4)
         ON CONFLICT (hoja_onchain_id, arbitro) DO UPDATE SET veredicto = EXCLUDED.veredicto, votos = EXCLUDED.votos`,
        [ev.hojaId, a.arbitro.toLowerCase(), RESULTADOS[Number(a.veredicto)], Number(a.votos)]);
      await notificarParticipantes("voto", `Un árbitro del panel votó en la hoja #${ev.hojaId} (${Number(a.votos)} voto(s) coincidentes)`);
      break;

    case "CertificadoEmitido":
      await c.query("INSERT INTO certificados (token_id, hoja_onchain_id, profesional) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING",
        [a.tokenId, ev.hojaId, a.profesional.toLowerCase()]);
      await notificarUsuario(hoja?.usuario_id, "certificado", `Recibiste el certificado Soulbound #${a.tokenId} por la contratación satisfactoria`);
      break;

    case "ControversiaResuelta":
      await notificarParticipantes("resolucion", `El panel arbitral resolvió la controversia de la hoja #${ev.hojaId}: ${RESULTADOS[Number(a.veredicto)]}`);
      break;

    case "GarantiaLiberada":
      // Si el beneficiario es un garante, su depósito ya no está en custodia
      if (hoja) await c.query("UPDATE avales SET monto_wei = 0 WHERE hoja_vida_id = $1 AND garante = $2", [hoja.id, a.beneficiario.toLowerCase()]);
      await notificarWallet(a.beneficiario, "liberacion", `Se acreditaron ${eth(a.monto)} a tu saldo (hoja #${ev.hojaId}). Ya puedes retirarlos.`);
      break;

    case "PenalizacionEjecutada":
      if (hoja) await c.query("UPDATE avales SET monto_wei = 0 WHERE hoja_vida_id = $1 AND garante = $2", [hoja.id, a.participante.toLowerCase()]);
      await notificarWallet(a.participante, "penalizacion", `Se ejecutó una penalización de ${eth(a.monto)} (hoja #${ev.hojaId})`);
      break;
  }
}

/** Reinicia las proyecciones y vuelve a aplicar todos los eventos (tras una reorganización). */
export async function reproyectar(c: PoolClient) {
  await c.query(
    `UPDATE hojas_vida h SET onchain_id = NULL, estado = 'Borrador', deposito_wei = 0, contratante = NULL, version = 1,
       datos = v.datos, hash = v.hash
     FROM versiones_hoja_vida v WHERE v.hoja_vida_id = h.id AND v.version = 1`);
  await c.query("DELETE FROM avales");
  await c.query("DELETE FROM certificados");
  await c.query("DELETE FROM votos_arbitrales");
  await c.query("UPDATE usuarios SET wallet_onchain = FALSE");
  const { rows } = await c.query("SELECT nombre, hoja_id, args FROM eventos ORDER BY block_number, log_index");
  for (const r of rows) await aplicarEvento(c, { nombre: r.nombre, hojaId: r.hoja_id, args: r.args }, false);
}
