import { config } from "../config.js";
import { q, transaccion } from "../db/index.js";

/**
 * RF16: notificación interna. Cada fila es además un mensaje del OUTBOX: el worker `entregarBuzon`
 * la envía al Buzón Ciudadano de Ciudadanía Digital (notificaciones electrónicas oficiales).
 */
export async function notificar(usuarioId: number, tipo: string, mensaje: string, hojaVidaId?: number | null) {
  await q("INSERT INTO notificaciones (usuario_id, tipo, mensaje, hoja_vida_id) VALUES ($1,$2,$3,$4)",
    [usuarioId, tipo, mensaje, hojaVidaId ?? null]);
}

const ASUNTOS: Record<string, string> = {
  invitacion: "Invitación para avalar una hoja de vida",
  aval: "Nuevo aval recibido",
  certificada: "Hoja de vida certificada",
  contratacion: "Contratación registrada",
  evaluacion: "Resultado de evaluación",
  impugnacion: "Evaluación impugnada",
  voto: "Voto del panel arbitral",
  resolucion: "Controversia resuelta",
  liberacion: "Fondos disponibles para retiro",
  penalizacion: "Penalización ejecutada",
  certificado: "Certificado de competencias emitido",
  reemplazo: "Cambio de garante",
  actualizacion: "Hoja de vida modificada",
};

const MAX_INTENTOS = 6;

/**
 * Worker del outbox: toma notificaciones pendientes (SKIP LOCKED → seguro con varias réplicas),
 * las envía al buzón y marca el resultado. Con fallos aplica reintentos hasta MAX_INTENTOS.
 */
export async function entregarBuzon(lote = 20) {
  const basic = Buffer.from(`${encodeURIComponent(config.oidc.clientId)}:${encodeURIComponent(config.oidc.clientSecret)}`).toString("base64");
  await transaccion(async (c) => {
    const { rows } = await c.query(
      `SELECT n.id, n.tipo, n.mensaje, u.sub FROM notificaciones n JOIN usuarios u ON u.id = n.usuario_id
       WHERE n.buzon_estado = 'pendiente' ORDER BY n.id LIMIT $1 FOR UPDATE OF n SKIP LOCKED`, [lote]);
    for (const n of rows) {
      try {
        const r = await fetch(`${config.oidc.issuer}/api/buzon`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Basic ${basic}` },
          body: JSON.stringify({ sub: n.sub, asunto: ASUNTOS[n.tipo] ?? "Notificación", mensaje: n.mensaje }),
          signal: AbortSignal.timeout(5000),
        });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const { id } = (await r.json()) as { id: string };
        await c.query("UPDATE notificaciones SET buzon_estado = 'entregada', buzon_id = $2 WHERE id = $1", [n.id, id]);
      } catch {
        await c.query(
          `UPDATE notificaciones SET buzon_intentos = buzon_intentos + 1,
             buzon_estado = CASE WHEN buzon_intentos + 1 >= $2 THEN 'fallida' ELSE 'pendiente' END
           WHERE id = $1`, [n.id, MAX_INTENTOS]);
      }
    }
  });
}
