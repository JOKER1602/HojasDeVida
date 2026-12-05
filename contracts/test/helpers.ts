import { ethers } from "hardhat";
import { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers";
import { HojasDeVida } from "../typechain-types";

export const DIA = 24 * 60 * 60;
export const X = ethers.parseEther("0.3"); // depósito del postulante (ejemplo de la práctica)
export const AVAL = X / 3n; // 0.1 ETH por garante
export const TARIFA = ethers.parseEther("0.01");
export const FIANZA = ethers.parseEther("0.05");

export const PARAMS = {
  depositoMinimo: ethers.parseEther("0.03"),
  tarifaContratacion: TARIFA,
  fianzaDenuncia: FIANZA,
  plazoCertificacion: 30 * DIA,
  plazoEvaluacionMin: 1 * DIA,
  plazoEvaluacionMax: 180 * DIA,
  plazoImpugnacion: 7 * DIA,
  plazoArbitraje: 30 * DIA,
  maxBonoBps: 10_000,
  maxAvalesActivos: 5,
  quorum: 2,
};

export enum Estado {
  Registrada,
  GarantiaDepositada,
  PendienteAvales,
  Certificada,
  Contratada,
  EnEvaluacion,
  EnControversia,
  Aprobada,
  NoApta,
  Fraudulenta,
  Liquidada,
  Cancelada,
}

export enum Resultado {
  Ninguno,
  Satisfactoria,
  NoApta,
  Fraude,
  SinEvaluacion,
}

export const sha256Json = (obj: unknown) => ethers.sha256(ethers.toUtf8Bytes(JSON.stringify(obj)));
export const idCiudadano = (ci: string) => ethers.keccak256(ethers.toUtf8Bytes(`CI:${ci}`));
export const competencias = (lista: string[]) => ethers.keccak256(ethers.toUtf8Bytes(lista.join("|")));

export async function dominio(c: HojasDeVida) {
  const { chainId } = await ethers.provider.getNetwork();
  return { name: "HojasDeVida", version: "1", chainId, verifyingContract: await c.getAddress() };
}

/** Atestación EIP-712 que el backend (registrador) emite tras el login con Ciudadanía Digital. */
export async function atestacion(
  c: HojasDeVida,
  registrador: HardhatEthersSigner,
  wallet: string,
  idC: string,
  expira?: number
) {
  const exp = expira ?? (await ethers.provider.getBlock("latest"))!.timestamp + 3600;
  const firma = await registrador.signTypedData(
    await dominio(c),
    { VinculoIdentidad: [
      { name: "wallet", type: "address" },
      { name: "idCiudadano", type: "bytes32" },
      { name: "expira", type: "uint256" },
    ] },
    { wallet, idCiudadano: idC, expira: exp }
  );
  return { idC, exp, firma };
}

export async function vincular(c: HojasDeVida, registrador: HardhatEthersSigner, s: HardhatEthersSigner, ci: string) {
  const a = await atestacion(c, registrador, s.address, idCiudadano(ci));
  await c.connect(s).vincularWallet(a.idC, a.exp, a.firma);
}

export async function firmarAval(
  c: HojasDeVida,
  garante: HardhatEthersSigner,
  hojaId: bigint,
  version: bigint | number,
  hashDocumento: string,
  comps: string
) {
  return garante.signTypedData(
    await dominio(c),
    { AvalCompetencias: [
      { name: "hojaId", type: "uint256" },
      { name: "version", type: "uint32" },
      { name: "hashDocumento", type: "bytes32" },
      { name: "competencias", type: "bytes32" },
    ] },
    { hojaId, version, hashDocumento, competencias: comps }
  );
}

export async function avalar(c: HojasDeVida, g: HardhatEthersSigner, id: bigint) {
  const hv = await c.obtenerHojaVida(id);
  const comps = competencias(["Solidity", "TypeScript", "Sistemas distribuidos"]);
  const firma = await firmarAval(c, g, id, hv.version, hv.hashDocumento, comps);
  await c.connect(g).certificarCompetencias(id, comps, firma);
  await c.connect(g).depositarAval(id, { value: hv.deposito / 3n });
}
