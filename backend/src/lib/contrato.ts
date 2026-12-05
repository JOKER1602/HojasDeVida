import fs from "node:fs";
import path from "node:path";
import { Contract, Interface, Wallet, ethers } from "ethers";
import { config } from "../config.js";
import { RpcPool } from "./rpc.js";

export interface Despliegue {
  network: string;
  chainId: number;
  address: string;
  deployBlock: number;
  params: Record<string, any> & { arbitros?: string[]; certificado?: string };
  abi: any[];
  certificadoAbi?: any[];
}

let despliegue: Despliegue | null = null;
export function cargarDespliegue(): Despliegue {
  if (!despliegue) {
    const ruta = path.resolve(config.contractDeployment);
    if (!fs.existsSync(ruta)) {
      throw new Error(`No existe ${ruta}. Despliega el contrato (cd contracts && npm run deploy:local).`);
    }
    despliegue = JSON.parse(fs.readFileSync(ruta, "utf8")) as Despliegue;
  }
  return despliegue;
}

let rpc: RpcPool | null = null;
export const rpcPool = () => (rpc ??= new RpcPool(config.rpcUrls, cargarDespliegue().chainId));

export const interfaz = () => new Interface(cargarDespliegue().abi);
export const contratoLectura = () => {
  const d = cargarDespliegue();
  return new Contract(d.address, d.abi, rpcPool().actual);
};

/** Panel arbitral configurado en el despliegue (en minúsculas). */
export const arbitros = (): string[] => {
  const p = cargarDespliegue().params;
  return (p.arbitros ?? (p.arbitro ? [p.arbitro] : [])).map((a: string) => a.toLowerCase());
};
export const esArbitro = (wallet?: string | null) => !!wallet && arbitros().includes(wallet.toLowerCase());

export const contratoCertificado = () => {
  const d = cargarDespliegue();
  if (!d.params.certificado || !d.certificadoAbi || d.params.certificado === ethers.ZeroAddress) return null;
  return new Contract(d.params.certificado, d.certificadoAbi, rpcPool().actual);
};

export const ESTADOS = [
  "Registrada", "GarantiaDepositada", "PendienteAvales", "Certificada", "Contratada", "EnEvaluacion",
  "EnControversia", "Aprobada", "NoApta", "Fraudulenta", "Liquidada", "Cancelada",
] as const;
export const RESULTADOS = ["Ninguno", "Satisfactoria", "NoApta", "Fraude", "SinEvaluacion"] as const;

export const dominioEIP712 = () => {
  const d = cargarDespliegue();
  return { name: "HojasDeVida", version: "1", chainId: d.chainId, verifyingContract: d.address };
};

export const TIPOS_AVAL = {
  AvalCompetencias: [
    { name: "hojaId", type: "uint256" },
    { name: "version", type: "uint32" },
    { name: "hashDocumento", type: "bytes32" },
    { name: "competencias", type: "bytes32" },
  ],
};

/** El registrador atestigua que `wallet` pertenece a la identidad `idCiudadano` (verificada por OIDC). */
export async function firmarAtestacion(wallet: string, idCiudadano: string, expira: number) {
  if (!config.registradorKey) throw new Error("REGISTRADOR_PRIVATE_KEY no configurada");
  const registrador = new Wallet(config.registradorKey);
  const firma = await registrador.signTypedData(
    dominioEIP712(),
    { VinculoIdentidad: [
      { name: "wallet", type: "address" },
      { name: "idCiudadano", type: "bytes32" },
      { name: "expira", type: "uint256" },
    ] },
    { wallet, idCiudadano, expira }
  );
  return { firma, registrador: registrador.address };
}

export function verificarFirmaAval(
  firma: string, hojaId: bigint | number, version: number, hashDocumento: string, competencias: string
) {
  return ethers.verifyTypedData(dominioEIP712(), TIPOS_AVAL, { hojaId, version, hashDocumento, competencias }, firma);
}
