import { JsonRpcProvider } from "ethers";

/**
 * Pool de proveedores RPC con conmutación automática (escenario 15).
 * Si un proveedor falla por red/timeout se pasa al siguiente; los errores de lógica (revert) no conmutan.
 */
export class RpcPool {
  readonly providers: JsonRpcProvider[];
  private idx = 0;

  constructor(readonly urls: string[], chainId: number, private timeoutMs = 8000, private log = console.warn) {
    if (urls.length === 0) throw new Error("Se requiere al menos una URL RPC");
    this.providers = urls.map((u) => new JsonRpcProvider(u, chainId, { staticNetwork: true, batchMaxCount: 1 }));
  }

  get actual() { return this.providers[this.idx]; }
  get urlActual() { return this.urls[this.idx]; }

  async ejecutar<T>(fn: (p: JsonRpcProvider) => Promise<T>): Promise<T> {
    let ultimoError: unknown;
    for (let intento = 0; intento < this.providers.length; intento++) {
      const i = (this.idx + intento) % this.providers.length;
      try {
        const r = await conTimeout(fn(this.providers[i]), this.timeoutMs);
        if (i !== this.idx) {
          this.log(`[rpc] conmutado a ${this.urls[i]}`);
          this.idx = i;
        }
        return r;
      } catch (e) {
        if (!esErrorDeConexion(e)) throw e;
        ultimoError = e;
        this.log(`[rpc] fallo en ${this.urls[i]}: ${(e as Error).message?.slice(0, 120)}`);
      }
    }
    throw new Error(`Todos los proveedores RPC fallaron: ${(ultimoError as Error)?.message}`);
  }
}

function conTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(Object.assign(new Error("RPC timeout"), { code: "TIMEOUT" })), ms);
    p.then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
  });
}

export function esErrorDeConexion(e: unknown): boolean {
  const err = e as { code?: string; message?: string; cause?: { code?: string } };
  if (["NETWORK_ERROR", "TIMEOUT", "SERVER_ERROR", "ECONNREFUSED", "ECONNRESET", "ENOTFOUND"].includes(err?.code ?? "")) return true;
  if (["ECONNREFUSED", "ECONNRESET", "ENOTFOUND"].includes(err?.cause?.code ?? "")) return true;
  return /ECONNREFUSED|fetch failed|socket hang up|timeout|getaddrinfo/i.test(err?.message ?? "");
}
