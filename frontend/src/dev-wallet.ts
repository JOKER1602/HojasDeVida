/**
 * Billetera de DESARROLLO (solo `npm run dev` + nodo Hardhat local).
 * Sustituye a MetaMask usando las cuentas desbloqueadas del nodo Hardhat, para probar rápidamente
 * los distintos roles sin importar claves. Se activa desde la consola del navegador:
 *   localStorage.hdvDevWallet = "1"   // índice de cuenta Hardhat (1 = postulante, 2-4 = garantes, 5 = contratante, 8 = árbitro)
 *   delete localStorage.hdvDevWallet  // volver a MetaMask
 * Nunca se incluye en el build de producción.
 */
const RPC = "http://127.0.0.1:8545";

export function instalarBilleteraDev() {
  if (!import.meta.env.DEV) return;
  const indice = localStorage.getItem("hdvDevWallet");
  if (indice == null) return;
  let id = 0;
  const rpc = async (method: string, params: unknown[] = []) => {
    const r = await fetch(RPC, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }) });
    const j = await r.json();
    if (j.error) throw Object.assign(new Error(j.error.message), { code: j.error.code, data: j.error.data });
    return j.result;
  };
  let cuenta: string | null = null;
  const obtenerCuenta = async () => (cuenta ??= (await rpc("eth_accounts"))[Number(indice)]);
  (window as any).ethereum = {
    isDevWallet: true,
    async request({ method, params }: { method: string; params?: unknown[] }) {
      switch (method) {
        case "eth_requestAccounts":
        case "eth_accounts": return [await obtenerCuenta()];
        case "wallet_switchEthereumChain":
        case "wallet_addEthereumChain": return null;
        default: return rpc(method, params ?? []);
      }
    },
    on() {},
    removeListener() {},
  };
  console.info(`[dev-wallet] usando la cuenta Hardhat #${indice}`);
}
