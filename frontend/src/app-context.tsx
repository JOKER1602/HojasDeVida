import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { BrowserProvider, Contract, ethers, type Eip1193Provider } from "ethers";
import { api, type ConfigRed, type Usuario } from "./api";

declare global {
  interface Window { ethereum?: Eip1193Provider & { on?: (e: string, f: (...a: any[]) => void) => void; removeListener?: (e: string, f: (...a: any[]) => void) => void } }
}

export type EstadoTx = "firmando" | "pendiente" | "confirmada" | "fallida";
export interface Toast { id: number; tipo: "ok" | "error" | "info" | "tx"; texto: string; hash?: string; estadoTx?: EstadoTx }

interface Ctx {
  usuario: Usuario | null;
  cargando: boolean;
  config: ConfigRed | null;
  cuenta: string | null;
  chainIdMetamask: number | null;
  redCorrecta: boolean;
  cuentaCorrecta: boolean;
  esArbitro: boolean;
  toasts: Toast[];
  recargarUsuario: () => Promise<void>;
  conectar: () => Promise<string | null>;
  cambiarRed: () => Promise<void>;
  contrato: () => Promise<Contract>;
  firmante: () => Promise<ethers.JsonRpcSigner>;
  enviarTx: (tipo: string, fn: (c: Contract) => Promise<ethers.ContractTransactionResponse>, hojaVidaId?: number) => Promise<boolean>;
  notificar: (tipo: Toast["tipo"], texto: string) => void;
  salir: () => Promise<void>;
  version: number; // aumenta tras cada cambio para refrescar vistas
  refrescar: () => void;
}

const AppCtx = createContext<Ctx | null>(null);
export const useApp = () => useContext(AppCtx)!;

/** MetaMask 4100: la página no tiene permiso para esa cuenta o esa red (permisos por red de MetaMask ≥ 12). */
export const sinPermiso = (e: any) => [e?.code, e?.error?.code, e?.info?.error?.code].includes(4100) || /not been authorized/i.test(String(e?.message ?? ""));

/**
 * Fallo conocido de los permisos por red de MetaMask: si la página se conectó en otra red y después se cambió a
 * Hardhat, MetaMask responde 4100 a firmas y transacciones aunque la cuenta figure como permitida.
 * Solución: revocar el permiso y volver a conectar ya en la red local (MetaMask muestra «Conectar»).
 */
export async function reautorizar() {
  if (!window.ethereum) return;
  await window.ethereum.request({ method: "wallet_revokePermissions", params: [{ eth_accounts: {} }] }).catch(() => {});
  await window.ethereum.request({ method: "eth_requestAccounts" });
}

/** Traduce los errores de MetaMask/ethers a un mensaje legible (incluye el motivo del require). */
export function mensajeError(e: any): string {
  if (e?.code === "ACTION_REJECTED" || e?.code === 4001) return "Transacción rechazada en MetaMask";
  if (sinPermiso(e)) return "MetaMask no autorizó esta página en la red local: pulsa de nuevo y acepta «Conectar» en MetaMask";
  const razon = e?.reason ?? e?.revert?.args?.[0] ?? e?.info?.error?.data?.message ?? e?.error?.message;
  if (razon) return String(razon).replace(/^execution reverted:?\s*/i, "").replace(/^Error: VM Exception.*reverted with reason string '(.*)'$/, "$1");
  return e?.shortMessage ?? e?.message ?? "Error desconocido";
}

const RED_LOCAL = { chainId: 31337, nombre: "Hardhat Local", rpc: "http://127.0.0.1:8545" };

export function AppProvider({ children }: { children: ReactNode }) {
  const [usuario, setUsuario] = useState<Usuario | null>(null);
  const [cargando, setCargando] = useState(true);
  const [config, setConfig] = useState<ConfigRed | null>(null);
  const [cuenta, setCuenta] = useState<string | null>(null);
  const [chainIdMetamask, setChainId] = useState<number | null>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [version, setVersion] = useState(0);
  const refrescar = useCallback(() => setVersion((v) => v + 1), []);

  const recargarUsuario = useCallback(async () => {
    const r = await api<{ usuario: Usuario | null }>("/auth/me").catch(() => ({ usuario: null }));
    setUsuario(r.usuario);
  }, []);

  useEffect(() => {
    Promise.all([recargarUsuario(), api<ConfigRed>("/config").then(setConfig).catch(() => null)]).finally(() => setCargando(false));
  }, [recargarUsuario]);

  // Estado de MetaMask: cuenta y red, con escucha de cambios
  useEffect(() => {
    const eth = window.ethereum;
    if (!eth) return;
    const alCambiarCuentas = (cs: string[]) => setCuenta(cs[0] ? ethers.getAddress(cs[0]) : null);
    const alCambiarRed = (id: string) => setChainId(Number(id));
    eth.request({ method: "eth_accounts" }).then(alCambiarCuentas).catch(() => {});
    eth.request({ method: "eth_chainId" }).then(alCambiarRed).catch(() => {});
    eth.on?.("accountsChanged", alCambiarCuentas);
    eth.on?.("chainChanged", alCambiarRed);
    return () => { eth.removeListener?.("accountsChanged", alCambiarCuentas); eth.removeListener?.("chainChanged", alCambiarRed); };
  }, []);

  const notificar = useCallback((tipo: Toast["tipo"], texto: string) => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t, { id, tipo, texto }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), tipo === "error" ? 9000 : 5000);
  }, []);

  const conectar = useCallback(async () => {
    if (!window.ethereum) { notificar("error", "Instala MetaMask para continuar"); return null; }
    const cs = (await window.ethereum.request({ method: "eth_requestAccounts" })) as string[];
    const c = cs[0] ? ethers.getAddress(cs[0]) : null;
    setCuenta(c);
    return c;
  }, [notificar]);

  const cambiarRed = useCallback(async () => {
    if (!window.ethereum || !config) return;
    const hex = "0x" + config.chainId.toString(16);
    try {
      await window.ethereum.request({ method: "wallet_switchEthereumChain", params: [{ chainId: hex }] });
    } catch (e: any) {
      if (e?.code === 4902 && config.chainId === RED_LOCAL.chainId) {
        await window.ethereum.request({
          method: "wallet_addEthereumChain",
          params: [{ chainId: hex, chainName: RED_LOCAL.nombre, rpcUrls: [RED_LOCAL.rpc], nativeCurrency: { name: "ETH", symbol: "ETH", decimals: 18 } }],
        });
      } else throw e;
    }
  }, [config]);

  const firmante = useCallback(async () => {
    if (!window.ethereum) throw new Error("MetaMask no está disponible");
    const provider = new BrowserProvider(window.ethereum);
    return provider.getSigner();
  }, []);

  const contrato = useCallback(async () => {
    if (!config) throw new Error("Configuración no cargada");
    return new Contract(config.address, config.abi, await firmante());
  }, [config, firmante]);

  const redCorrecta = !!config && chainIdMetamask === config.chainId;
  const cuentaCorrecta = !!cuenta && !!usuario?.wallet && cuenta.toLowerCase() === usuario.wallet.toLowerCase();
  const esArbitro = !!cuenta && !!config && (config.params.arbitros ?? []).includes(cuenta.toLowerCase());

  /**
   * Envía una transacción y sigue su ciclo de vida: firmando → pendiente → confirmada/fallida.
   * Se registra en el backend para que el rastreador mantenga el estado consistente (escenario 16).
   */
  const enviarTx = useCallback<Ctx["enviarTx"]>(async (tipo, fn, hojaVidaId) => {
    const id = Date.now() + Math.random();
    const actualizar = (p: Partial<Toast>) => setToasts((t) => t.map((x) => (x.id === id ? { ...x, ...p } : x)));
    setToasts((t) => [...t, { id, tipo: "tx", texto: tipo, estadoTx: "firmando" }]);
    const cerrar = (ms: number) => setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), ms);
    try {
      if (!redCorrecta) await cambiarRed();
      let tx;
      try {
        tx = await fn(await contrato());
      } catch (e) {
        if (!sinPermiso(e)) throw e;
        await reautorizar();
        tx = await fn(await contrato());
      }
      actualizar({ estadoTx: "pendiente", hash: tx.hash });
      api("/tx", { body: { hash: tx.hash, tipo, hojaVidaId } }).catch(() => {});
      const recibo = await tx.wait();
      const ok = recibo?.status === 1;
      actualizar({ estadoTx: ok ? "confirmada" : "fallida" });
      cerrar(6000);
      // Esperar a que el indexador procese el bloque antes de refrescar
      setTimeout(refrescar, 1500);
      setTimeout(refrescar, 4000);
      return ok;
    } catch (e) {
      actualizar({ estadoTx: "fallida", texto: `${tipo}: ${mensajeError(e)}` });
      cerrar(10000);
      return false;
    }
  }, [redCorrecta, cambiarRed, contrato, refrescar]);

  const salir = useCallback(async () => {
    const r = await api<{ salir: string | null }>("/auth/logout", { method: "POST" });
    setUsuario(null);
    if (r.salir) window.location.href = r.salir;
  }, []);

  const valor = useMemo<Ctx>(() => ({
    usuario, cargando, config, cuenta, chainIdMetamask, redCorrecta, cuentaCorrecta, esArbitro, toasts,
    recargarUsuario, conectar, cambiarRed, contrato, firmante, enviarTx, notificar, salir, version, refrescar,
  }), [usuario, cargando, config, cuenta, chainIdMetamask, redCorrecta, cuentaCorrecta, esArbitro, toasts,
    recargarUsuario, conectar, cambiarRed, contrato, firmante, enviarTx, notificar, salir, version, refrescar]);

  return <AppCtx.Provider value={valor}>{children}</AppCtx.Provider>;
}
