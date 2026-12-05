import type { Interface, Log } from "ethers";
import { pool, q, transaccion } from "../db/index.js";
import type { RpcPool } from "../lib/rpc.js";
import { aplicarEvento, reproyectar } from "./proyecciones.js";

const BLOQUES_POR_LOTE = 2000;
const PROFUNDIDAD_MAX_REORG = 128;

export interface OpcionesIndexador {
  rpc: RpcPool;
  interfaz: Interface;
  direccion: string;
  bloqueInicial: number;
  confirmaciones: number;
  log?: (msg: string) => void;
}

/**
 * Sincroniza los eventos del contrato con PostgreSQL.
 *  - Solo procesa bloques con N confirmaciones.
 *  - Idempotente: UNIQUE(tx_hash, log_index) evita procesar dos veces el mismo evento.
 *  - Detecta reorganizaciones comparando el hash guardado del último bloque con el de la cadena;
 *    si difieren, retrocede hasta el último bloque común, borra lo posterior y reproyecta.
 *  - Usa el pool de RPC con conmutación por error.
 */
export class Indexador {
  private corriendo = false;
  private timer: NodeJS.Timeout | null = null;
  private log: (m: string) => void;

  constructor(private o: OpcionesIndexador) {
    this.log = o.log ?? ((m) => console.log(`[indexador] ${m}`));
  }

  private async leerUltimo(): Promise<number> {
    const [r] = await q("SELECT valor FROM indexador_estado WHERE clave = 'ultimo_bloque'");
    return r ? Number(r.valor) : this.o.bloqueInicial - 1;
  }

  private async hashEnCadena(n: number) {
    const b = await this.o.rpc.ejecutar((p) => p.getBlock(n));
    return b?.hash ?? null;
  }

  /** Devuelve el último bloque consistente (igual a `ultimo` si no hubo reorg). */
  private async verificarReorg(ultimo: number): Promise<number> {
    const guardados = await q<{ block_number: string; block_hash: string }>(
      "SELECT block_number, block_hash FROM bloques_procesados WHERE block_number <= $1 ORDER BY block_number DESC LIMIT $2",
      [ultimo, PROFUNDIDAD_MAX_REORG]);
    if (guardados.length === 0) return ultimo;
    if ((await this.hashEnCadena(Number(guardados[0].block_number))) === guardados[0].block_hash) return ultimo;

    let comun = this.o.bloqueInicial - 1;
    for (const g of guardados.slice(1)) {
      if ((await this.hashEnCadena(Number(g.block_number))) === g.block_hash) { comun = Number(g.block_number); break; }
    }
    this.log(`reorganización detectada: se revierte hasta el bloque ${comun}`);
    await transaccion(async (c) => {
      await c.query("DELETE FROM eventos WHERE block_number > $1", [comun]);
      await c.query("DELETE FROM bloques_procesados WHERE block_number > $1", [comun]);
      await c.query(
        `INSERT INTO indexador_estado (clave, valor) VALUES ('ultimo_bloque', $1)
         ON CONFLICT (clave) DO UPDATE SET valor = EXCLUDED.valor`, [String(comun)]);
      await reproyectar(c);
    });
    return comun;
  }

  /** Un ciclo de sincronización. Devuelve el número de eventos nuevos. */
  async sincronizar(): Promise<number> {
    const head = await this.o.rpc.ejecutar((p) => p.getBlockNumber());
    const objetivo = head - Math.max(this.o.confirmaciones, 1) + 1;
    let ultimo = await this.leerUltimo();
    if (ultimo >= this.o.bloqueInicial) ultimo = await this.verificarReorg(ultimo);
    let nuevos = 0;

    for (let desde = ultimo + 1; desde <= objetivo; desde += BLOQUES_POR_LOTE) {
      const hasta = Math.min(desde + BLOQUES_POR_LOTE - 1, objetivo);
      const logs = await this.o.rpc.ejecutar((p) => p.getLogs({ address: this.o.direccion, fromBlock: desde, toBlock: hasta }));
      const hashFin = await this.hashEnCadena(hasta);
      if (!hashFin) break;
      logs.sort((x, y) => x.blockNumber - y.blockNumber || x.index - y.index);

      nuevos += await transaccion(async (c) => {
        let n = 0;
        const bloques = new Map<number, string>([[hasta, hashFin]]);
        for (const log of logs) {
          const ev = this.decodificar(log);
          bloques.set(log.blockNumber, log.blockHash);
          if (!ev) continue;
          const r = await c.query(
            `INSERT INTO eventos (block_number, block_hash, tx_hash, log_index, nombre, hoja_id, args)
             VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (tx_hash, log_index) DO NOTHING RETURNING id`,
            [log.blockNumber, log.blockHash, log.transactionHash, log.index, ev.nombre, ev.hojaId, ev.args]);
          if (r.rowCount) { await aplicarEvento(c, ev, true); n++; }
        }
        for (const [num, hash] of bloques) {
          await c.query(
            `INSERT INTO bloques_procesados (block_number, block_hash) VALUES ($1,$2)
             ON CONFLICT (block_number) DO UPDATE SET block_hash = EXCLUDED.block_hash`, [num, hash]);
        }
        await c.query(
          `INSERT INTO indexador_estado (clave, valor) VALUES ('ultimo_bloque', $1)
           ON CONFLICT (clave) DO UPDATE SET valor = EXCLUDED.valor`, [String(hasta)]);
        return n;
      });
    }
    if (nuevos) this.log(`${nuevos} evento(s) nuevos hasta el bloque ${objetivo}`);
    return nuevos;
  }

  private decodificar(log: Log) {
    try {
      const p = this.o.interfaz.parseLog({ topics: [...log.topics], data: log.data });
      if (!p) return null;
      const args: Record<string, string> = {};
      p.fragment.inputs.forEach((inp, i) => { args[inp.name] = String(p.args[i]); });
      return { nombre: p.name, hojaId: args.id ?? null, args };
    } catch {
      return null;
    }
  }

  iniciar(intervaloMs: number) {
    const ciclo = async () => {
      if (this.corriendo) return;
      this.corriendo = true;
      try { await this.sincronizar(); } catch (e) { this.log(`error: ${(e as Error).message}`); }
      finally { this.corriendo = false; }
    };
    void ciclo();
    this.timer = setInterval(ciclo, intervaloMs);
  }

  detener() { if (this.timer) clearInterval(this.timer); }
}

/** Escenario 16: actualiza el estado de las transacciones enviadas desde el frontend. */
export async function rastrearTransacciones(rpc: RpcPool) {
  const pendientes = await q("SELECT hash, creado_en FROM transacciones WHERE estado = 'pendiente' LIMIT 100");
  for (const t of pendientes) {
    const recibo = await rpc.ejecutar((p) => p.getTransactionReceipt(t.hash));
    if (recibo) {
      await pool.query(
        "UPDATE transacciones SET estado = $2, block_number = $3, error = $4, actualizado_en = now() WHERE hash = $1",
        [t.hash, recibo.status === 1 ? "confirmada" : "fallida", recibo.blockNumber, recibo.status === 1 ? null : "La transacción fue revertida"]);
      continue;
    }
    const tx = await rpc.ejecutar((p) => p.getTransaction(t.hash));
    if (!tx && Date.now() - new Date(t.creado_en).getTime() > 10 * 60_000) {
      await pool.query("UPDATE transacciones SET estado = 'descartada', error = 'No se encontró en la red', actualizado_en = now() WHERE hash = $1", [t.hash]);
    }
  }
}
