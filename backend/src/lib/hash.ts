import crypto from "node:crypto";
import { ethers } from "ethers";

/** JSON canónico: claves ordenadas recursivamente → el mismo CV siempre produce el mismo hash. */
export function jsonCanonico(v: unknown): string {
  if (v === null || typeof v !== "object") return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(jsonCanonico).join(",")}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o).filter((k) => o[k] !== undefined).sort()
    .map((k) => `${JSON.stringify(k)}:${jsonCanonico(o[k])}`).join(",")}}`;
}

/** SHA-256 en formato bytes32 (0x…) listo para registrarse on-chain. */
export const sha256Hex = (data: string | Buffer) => "0x" + crypto.createHash("sha256").update(data).digest("hex");
export const hashDocumento = (datos: unknown) => sha256Hex(jsonCanonico(datos));

/** Hash de la lista de competencias que avala un garante (igual que en las pruebas del contrato). */
export const hashCompetencias = (lista: string[]) => ethers.keccak256(ethers.toUtf8Bytes(lista.join("|")));

/** idCiudadano = HMAC-SHA256(secreto, CI). El CI tiene poca entropía: un hash simple sería reversible. */
export const idCiudadano = (secreto: string, ci: string) =>
  "0x" + crypto.createHmac("sha256", secreto).update(`CI:${ci.trim().toUpperCase()}`).digest("hex");
