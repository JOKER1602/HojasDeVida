import { ethers, network, artifacts } from "hardhat";
import fs from "fs";
import path from "path";

const DIA = 24 * 60 * 60;

async function main() {
  const signers = await ethers.getSigners();
  const deployer = signers[0];
  // En local usamos cuentas de Hardhat; en Sepolia, las direcciones del .env
  const registrador = process.env.REGISTRADOR_ADDRESS || signers[9]?.address || deployer.address;
  // Panel arbitral (quórum 2 de 3). En Sepolia: ARBITROS=0x..,0x..,0x..
  const arbitros = process.env.ARBITROS
    ? process.env.ARBITROS.split(",").map((a) => a.trim())
    : [signers[8], signers[10], signers[11]].filter(Boolean).map((s) => s.address);
  if (arbitros.length === 0) throw new Error("Define ARBITROS en .env");
  const quorum = Number(process.env.QUORUM || Math.min(2, arbitros.length));

  const esLocal = network.name === "hardhat" || network.name === "localhost";
  console.log(`Red: ${network.name} | deployer: ${deployer.address}`);
  const cert = await ethers.deployContract("CertificadoCompetencias");
  await cert.waitForDeployment();
  const certificado = await cert.getAddress();
  console.log(`CertificadoCompetencias (SBT) en ${certificado}`);

  const params = {
    registrador,
    arbitros,
    quorum,
    certificado,
    depositoMinimo: ethers.parseEther("0.003"),
    tarifaContratacion: ethers.parseEther("0.001"),
    fianzaDenuncia: ethers.parseEther("0.005"),
    plazoCertificacion: 30 * DIA,
    // En local/demo se permiten plazos cortos para poder mostrar vencimientos en el video
    plazoEvaluacionMin: esLocal ? 60 : 1 * DIA,
    plazoEvaluacionMax: 180 * DIA,
    plazoImpugnacion: esLocal ? 120 : 7 * DIA,
    plazoArbitraje: esLocal ? 300 : 30 * DIA,
    maxBonoBps: 10_000,
    maxAvalesActivos: 5,
  };

  const c = await ethers.deployContract("HojasDeVida", [params]);
  await c.waitForDeployment();
  const address = await c.getAddress();
  const tx = c.deploymentTransaction();
  console.log(`HojasDeVida desplegado en ${address} (tx ${tx?.hash})`);
  await (await cert.fijarEmisor(address)).wait();
  console.log("Emisor del certificado fijado (inmutable)");

  const { chainId } = await ethers.provider.getNetwork();
  const salida = {
    network: network.name,
    chainId: Number(chainId),
    address,
    deployBlock: (await tx?.wait())?.blockNumber ?? 0,
    params: Object.fromEntries(
      Object.entries(params).map(([k, v]) => [k, Array.isArray(v) ? v : v.toString()])
    ),
    abi: (await artifacts.readArtifact("HojasDeVida")).abi,
    certificadoAbi: (await artifacts.readArtifact("CertificadoCompetencias")).abi,
  };

  // Se copia el ABI + dirección para el backend y el frontend
  for (const dir of ["deployments", "../backend/src/contracts"]) {
    const destino = path.resolve(__dirname, "..", dir);
    fs.mkdirSync(destino, { recursive: true });
    fs.writeFileSync(path.join(destino, `HojasDeVida.${network.name}.json`), JSON.stringify(salida, null, 2));
  }
  console.log("ABI y dirección escritos en deployments/ y backend/ (el frontend los lee de /api/config)");
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
