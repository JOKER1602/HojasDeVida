import { expect } from "chai";
import { ethers } from "hardhat";
import { loadFixture, time } from "@nomicfoundation/hardhat-toolbox/network-helpers";
import type { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers";
import type { HojasDeVida } from "../typechain-types";
import {
  AVAL, DIA, Estado, FIANZA, PARAMS, Resultado, TARIFA, X,
  atestacion, avalar, competencias, firmarAval, idCiudadano, sha256Json, vincular,
} from "./helpers";

const CV = {
  nombre: "Juan Pérez", profesion: "Ingeniero de Sistemas",
  experiencia: [{ empresa: "ACME", cargo: "Backend Dev", anios: 3 }],
  tecnologias: ["Solidity", "TypeScript", "PostgreSQL"],
};
const HASH_CV = sha256Json(CV);
type Culpables = [boolean, boolean, boolean, boolean];
const NADIE: Culpables = [false, false, false, false];

async function desplegar(paramsExtra: Partial<typeof PARAMS> = {}) {
  const s = await ethers.getSigners();
  const [deployer, postulante, g1, g2, g3, contratante, otro, extra, arb1, registrador, arb2, arb3, g4] = s;
  const cert = await ethers.deployContract("CertificadoCompetencias");
  const c = (await ethers.deployContract("HojasDeVida", [{
    ...PARAMS, ...paramsExtra,
    registrador: registrador.address,
    arbitros: [arb1.address, arb2.address, arb3.address],
    certificado: await cert.getAddress(),
  }])) as unknown as HojasDeVida;
  await cert.fijarEmisor(await c.getAddress());
  for (const [u, ci] of [[postulante, "1001"], [g1, "2001"], [g2, "2002"], [g3, "2003"], [g4, "2004"], [contratante, "3001"], [otro, "4001"]] as const) {
    await vincular(c, registrador, u, ci);
  }
  return { c, cert, deployer, postulante, g1, g2, g3, g4, contratante, otro, extra, arb1, arb2, arb3, registrador };
}
const desplegarBase = () => desplegar();

/** Hoja de vida registrada, depósito hecho y tres garantes invitados. */
async function conGarantes() {
  const f = await desplegar();
  const { c, postulante, g1, g2, g3 } = f;
  await c.connect(postulante).registrarHojaVida(HASH_CV);
  await c.connect(postulante).depositarGarantia(1, { value: X });
  for (const g of [g1, g2, g3]) await c.connect(postulante).invitarGarante(1, g.address);
  return { ...f, id: 1n };
}

async function certificada() {
  const f = await conGarantes();
  for (const g of [f.g1, f.g2, f.g3]) await avalar(f.c, g, f.id);
  return f;
}

async function contratada() {
  const f = await certificada();
  await f.c.connect(f.contratante).contratarProfesional(f.id, 90 * DIA, 0, { value: TARIFA });
  return f;
}

/** Dos árbitros del panel (quórum 2) emiten el mismo veredicto. */
async function resolver(c: HojasDeVida, arbitros: HardhatEthersSigner[], id: bigint, v: Resultado, culp: Culpables = NADIE) {
  for (const a of arbitros) await c.connect(a).resolverControversia(id, v, culp);
}

describe("HojasDeVida — escenarios obligatorios de la práctica", () => {
  it("1. Registro de postulante: identidad autenticada y vinculada", async () => {
    const { c, postulante } = await loadFixture(desplegarBase);
    expect(await c.identidadDe(postulante.address)).to.equal(idCiudadano("1001"));
    expect(await c.walletDe(idCiudadano("1001"))).to.equal(postulante.address);
    await expect(c.connect(postulante).registrarHojaVida(HASH_CV))
      .to.emit(c, "HojaVidaRegistrada").withArgs(1, postulante.address, HASH_CV);
  });

  it("1b. Una wallet sin identidad no puede registrar hojas de vida", async () => {
    const { c, extra } = await loadFixture(desplegarBase);
    await expect(c.connect(extra).registrarHojaVida(HASH_CV)).to.be.revertedWith("Identidad no verificada");
  });

  it("2. Vinculación de billetera ajena: rechazada", async () => {
    const { c, registrador, extra, otro } = await loadFixture(desplegarBase);
    const a = await atestacion(c, registrador, otro.address, idCiudadano("9999"));
    await expect(c.connect(extra).vincularWallet(a.idC, a.exp, a.firma)).to.be.revertedWith("Atestacion invalida");
    const falsa = await atestacion(c, extra, extra.address, idCiudadano("9999"));
    await expect(c.connect(extra).vincularWallet(falsa.idC, falsa.exp, falsa.firma)).to.be.revertedWith("Atestacion invalida");
  });

  it("2b. Anti-Sybil: una identidad no puede vincular una segunda wallet; atestación con caducidad", async () => {
    const { c, registrador, extra } = await loadFixture(desplegarBase);
    const a = await atestacion(c, registrador, extra.address, idCiudadano("1001"));
    await expect(c.connect(extra).vincularWallet(a.idC, a.exp, a.firma)).to.be.revertedWith("Identidad ya vinculada a otra wallet");
    const vieja = await atestacion(c, registrador, extra.address, idCiudadano("7777"), (await time.latest()) - 1);
    await expect(c.connect(extra).vincularWallet(vieja.idC, vieja.exp, vieja.firma)).to.be.revertedWith("Atestacion expirada");
  });

  it("3. Depósito inicial de ETH: fondos bajo custodia", async () => {
    const { c, postulante } = await loadFixture(desplegarBase);
    await c.connect(postulante).registrarHojaVida(HASH_CV);
    await expect(c.connect(postulante).depositarGarantia(1, { value: X })).to.changeEtherBalances([postulante, c], [-X, X]);
    const hv = await c.obtenerHojaVida(1);
    expect(hv.estado).to.equal(Estado.GarantiaDepositada);
    expect(hv.custodiaPostulante).to.equal(X);
  });

  it("4. Certificación de tres garantes: hoja de vida avalada (T = 2X)", async () => {
    const { c, id } = await loadFixture(certificada);
    expect((await c.obtenerHojaVida(id)).estado).to.equal(Estado.Certificada);
    expect(await c.validarCertificacion(id)).to.equal(true);
    expect(await ethers.provider.getBalance(await c.getAddress())).to.equal(2n * X);
  });

  it("5. Certificación con solo dos garantes: publicación certificada bloqueada", async () => {
    const { c, id, g1, g2, contratante } = await loadFixture(conGarantes);
    await avalar(c, g1, id);
    await avalar(c, g2, id);
    expect((await c.obtenerHojaVida(id)).estado).to.equal(Estado.PendienteAvales);
    expect(await c.validarCertificacion(id)).to.equal(false);
    await expect(c.connect(contratante).contratarProfesional(id, 90 * DIA, 0, { value: TARIFA }))
      .to.be.revertedWith("Hoja de vida no certificada");
  });

  it("6. Un garante intenta avalar dos veces: rechazado", async () => {
    const { c, id, g1 } = await loadFixture(conGarantes);
    await avalar(c, g1, id);
    const hv = await c.obtenerHojaVida(id);
    const comps = competencias(["Solidity"]);
    const firma = await firmarAval(c, g1, id, hv.version, hv.hashDocumento, comps);
    await expect(c.connect(g1).certificarCompetencias(id, comps, firma)).to.be.revertedWith("Ya avalo esta version");
    await expect(c.connect(g1).depositarAval(id, { value: AVAL })).to.be.revertedWith("Aval ya depositado");
  });

  it("6b. La firma del aval debe ser del propio garante y sobre el hash actual", async () => {
    const { c, id, g1, g2 } = await loadFixture(conGarantes);
    const hv = await c.obtenerHojaVida(id);
    const comps = competencias(["Solidity"]);
    const firmaDeOtro = await firmarAval(c, g2, id, hv.version, hv.hashDocumento, comps);
    await expect(c.connect(g1).certificarCompetencias(id, comps, firmaDeOtro)).to.be.revertedWith("Firma de aval invalida");
    const firmaHashViejo = await firmarAval(c, g1, id, hv.version, ethers.ZeroHash.replace(/0$/, "1"), comps);
    await expect(c.connect(g1).certificarCompetencias(id, comps, firmaHashViejo)).to.be.revertedWith("Firma de aval invalida");
  });

  it("7. Modificación posterior de la hoja de vida: avales anteriores dejan de valer", async () => {
    const { c, id, postulante, g1, g2, g3 } = await loadFixture(certificada);
    const nuevoHash = sha256Json({ ...CV, tecnologias: [...CV.tecnologias, "Rust"] });
    await expect(c.connect(postulante).actualizarHojaVida(id, nuevoHash)).to.emit(c, "HojaVidaActualizada").withArgs(id, 2, nuevoHash);
    const hv = await c.obtenerHojaVida(id);
    expect(hv.estado).to.equal(Estado.PendienteAvales);
    expect(hv.version).to.equal(2);
    expect(await c.validarCertificacion(id)).to.equal(false);
    for (const g of [g1, g2, g3]) {
      expect(await c.saldos(g.address)).to.equal(AVAL);
      expect(await c.avalesActivos(g.address)).to.equal(0);
    }
    const comps = competencias(["Solidity"]);
    const firmaV1 = await firmarAval(c, g1, id, 1, HASH_CV, comps);
    await expect(c.connect(g1).certificarCompetencias(id, comps, firmaV1)).to.be.revertedWith("Firma de aval invalida");
    for (const g of [g1, g2, g3]) await avalar(c, g, id);
    expect((await c.obtenerHojaVida(id)).estado).to.equal(Estado.Certificada);
  });

  it("8. Contratación satisfactoria: devolución de garantías y certificado Soulbound", async () => {
    const { c, cert, id, postulante, g1, g2, g3, contratante } = await loadFixture(contratada);
    await c.connect(contratante).evaluarProfesional(id, Resultado.Satisfactoria, ethers.id("informe-ok"));
    await expect(c.liberarGarantias(id))
      .to.emit(c, "GarantiaLiberada").withArgs(id, postulante.address, X)
      .and.to.emit(c, "CertificadoEmitido").withArgs(id, postulante.address, 1);
    expect(await c.saldos(postulante.address)).to.equal(X);
    for (const g of [g1, g2, g3]) expect(await c.saldos(g.address)).to.equal(AVAL);
    await expect(c.connect(postulante).retirarFondos()).to.changeEtherBalance(postulante, X);
    expect((await c.obtenerHojaVida(id)).estado).to.equal(Estado.Liquidada);
    expect(await cert.ownerOf(1)).to.equal(postulante.address);
    expect(await cert.locked(1)).to.equal(true);
  });

  it("8b. Devolución del doble: la financia el contratante (+ subsidio del fondo ≤ tarifa)", async () => {
    const { c, id, postulante, g1, contratante, otro } = await loadFixture(certificada);
    await c.connect(otro).financiarFondo({ value: ethers.parseEther("1") });
    const bono = 2n * X; // 100 % de X + 3 × 100 % de X/3
    const aporte = bono - TARIFA; // el fondo subsidia exactamente la tarifa
    await c.connect(contratante).contratarProfesional(id, 90 * DIA, 10_000, { value: TARIFA + aporte });
    expect(await c.totalReservado()).to.equal(bono);
    await c.connect(contratante).evaluarProfesional(id, Resultado.Satisfactoria, ethers.ZeroHash);
    await c.liberarGarantias(id);
    expect(await c.saldos(postulante.address)).to.equal(2n * X);
    expect(await c.saldos(g1.address)).to.equal(2n * AVAL);
    expect(await c.totalReservado()).to.equal(0);
    expect(await c.fondoCompensacion()).to.equal(ethers.parseEther("1")); // tarifa entró y salió como subsidio
  });

  it("9. Evaluación negativa sin fraude: devolución tras el plazo de impugnación (y aporte devuelto)", async () => {
    const { c, id, postulante, g1, contratante } = await loadFixture(certificada);
    const aporte = ethers.parseEther("0.05");
    await c.connect(contratante).contratarProfesional(id, 90 * DIA, 1_000, { value: TARIFA + aporte });
    await c.connect(contratante).evaluarProfesional(id, Resultado.NoApta, ethers.id("no cumple el perfil"));
    expect((await c.obtenerHojaVida(id)).estado).to.equal(Estado.EnEvaluacion);
    await expect(c.aplicarVencimiento(id)).to.be.revertedWith("Sin vencimiento aplicable");
    await time.increase(7 * DIA + 1);
    await c.aplicarVencimiento(id);
    expect(await c.saldos(postulante.address)).to.equal(X);
    expect(await c.saldos(g1.address)).to.equal(AVAL);
    expect(await c.saldos(contratante.address)).to.equal(aporte);
    const hv = await c.obtenerHojaVida(id);
    expect(hv.estado).to.equal(Estado.Liquidada);
    expect(hv.resultado).to.equal(Resultado.NoApta);
  });

  it("10. Fraude demostrado: penalización de los responsables (decisión del panel)", async () => {
    const { c, id, postulante, g1, g2, g3, contratante, arb1, arb2 } = await loadFixture(contratada);
    await c.connect(contratante).evaluarProfesional(id, Resultado.Fraude, ethers.id("titulo falso"), { value: FIANZA });
    expect((await c.obtenerHojaVida(id)).estado).to.equal(Estado.EnControversia);
    await resolver(c, [arb1, arb2], id, Resultado.Fraude, [true, true, false, false]);
    const fondoAntes = await c.fondoCompensacion();
    await expect(c.ejecutarPenalizacion(id))
      .to.emit(c, "PenalizacionEjecutada").withArgs(id, postulante.address, X)
      .and.to.emit(c, "PenalizacionEjecutada").withArgs(id, g1.address, AVAL);
    expect(await c.fondoCompensacion()).to.equal(fondoAntes + X + AVAL);
    expect(await c.saldos(postulante.address)).to.equal(0);
    expect(await c.saldos(g1.address)).to.equal(0);
    expect(await c.saldos(g2.address)).to.equal(AVAL);
    expect(await c.saldos(g3.address)).to.equal(AVAL);
    expect(await c.saldos(contratante.address)).to.equal(FIANZA); // denuncia fundada: recupera fianza (y nada más)
  });

  it("10b. Fraude total (postulante y los tres garantes): 0.6 ETH penalizados", async () => {
    const { c, id, contratante, arb1, arb3 } = await loadFixture(contratada);
    await c.connect(contratante).evaluarProfesional(id, Resultado.Fraude, ethers.id("todo falso"), { value: FIANZA });
    await resolver(c, [arb1, arb3], id, Resultado.Fraude, [true, true, true, true]);
    const antes = await c.fondoCompensacion();
    await c.ejecutarPenalizacion(id);
    expect((await c.fondoCompensacion()) - antes).to.equal(ethers.parseEther("0.6"));
  });

  it("11. Retiro de fondos no autorizado: revertido; nadie fuera del panel puede resolver", async () => {
    const { c, extra, deployer, arb1, registrador } = await loadFixture(certificada);
    for (const s of [extra, deployer, arb1, registrador]) {
      await expect(c.connect(s).retirarFondos()).to.be.revertedWith("Sin saldo disponible");
    }
    await expect(c.connect(deployer).resolverControversia(1, Resultado.Fraude, [true, true, true, true]))
      .to.be.revertedWith("Solo un arbitro del panel");
  });

  it("12. Intento de doble retiro: revertido (y reentrancy bloqueada)", async () => {
    const { c, id, postulante, contratante, registrador } = await loadFixture(contratada);
    await c.connect(contratante).evaluarProfesional(id, Resultado.Satisfactoria, ethers.ZeroHash);
    await c.liberarGarantias(id);
    await expect(c.liberarGarantias(id)).to.be.revertedWith("Estado invalido para liberar");
    await c.connect(postulante).retirarFondos();
    await expect(c.connect(postulante).retirarFondos()).to.be.revertedWith("Sin saldo disponible");

    const atk = await ethers.deployContract("Atacante", [await c.getAddress()]);
    const a = await atestacion(c, registrador, await atk.getAddress(), idCiudadano("6666"));
    await atk.vincular(a.idC, a.exp, a.firma);
    await atk.prepararSaldo(sha256Json({ atk: true }), { value: X });
    const balAntes = await ethers.provider.getBalance(await c.getAddress());
    await atk.atacar();
    expect(await atk.reentradaExitosa()).to.equal(false);
    expect(balAntes - (await ethers.provider.getBalance(await c.getAddress()))).to.equal(X);
  });

  it("13. Contratante presenta una denuncia falsa: controversia y pierde la fianza", async () => {
    const { c, id, postulante, g1, contratante, arb2, arb3 } = await loadFixture(contratada);
    await expect(c.connect(contratante).evaluarProfesional(id, Resultado.Fraude, ethers.id("acusacion"), { value: 0 }))
      .to.be.revertedWith("Fianza de denuncia incorrecta");
    await c.connect(contratante).evaluarProfesional(id, Resultado.Fraude, ethers.id("acusacion"), { value: FIANZA });
    const fondoAntes = await c.fondoCompensacion();
    await resolver(c, [arb2, arb3], id, Resultado.Satisfactoria);
    expect(await c.fondoCompensacion()).to.equal(fondoAntes + FIANZA);
    expect(await c.saldos(contratante.address)).to.equal(0);
    await c.liberarGarantias(id);
    expect(await c.saldos(postulante.address)).to.equal(X);
    expect(await c.saldos(g1.address)).to.equal(AVAL);
  });

  it("13b. Impugnación de una evaluación NoApta por un garante", async () => {
    const { c, id, g2, contratante, arb1, arb2 } = await loadFixture(contratada);
    await c.connect(contratante).evaluarProfesional(id, Resultado.NoApta, ethers.id("motivo"));
    await expect(c.connect(g2).impugnarEvaluacion(id, ethers.id("contraevidencia"), { value: FIANZA })).to.emit(c, "EvaluacionImpugnada");
    await resolver(c, [arb1, arb2], id, Resultado.Satisfactoria);
    expect(await c.saldos(g2.address)).to.equal(FIANZA);
    expect((await c.obtenerHojaVida(id)).estado).to.equal(Estado.Aprobada);
  });

  it("14. Recompensa superior al saldo disponible: rechazada", async () => {
    const { c, id, contratante } = await loadFixture(certificada);
    expect(await c.fondoCompensacion()).to.equal(0);
    await expect(c.connect(contratante).contratarProfesional(id, 90 * DIA, 10_000, { value: TARIFA }))
      .to.be.revertedWith("Recompensa supera saldo disponible");
    await c.connect(contratante).contratarProfesional(id, 90 * DIA, 0, { value: TARIFA });
  });

  it("16. Transacción fallida: el estado on-chain no cambia (atomicidad)", async () => {
    const { c, id, contratante } = await loadFixture(certificada);
    const antes = await c.obtenerHojaVida(id);
    const balAntes = await ethers.provider.getBalance(await c.getAddress());
    await expect(c.connect(contratante).contratarProfesional(id, 90 * DIA, 0, { value: 1n })).to.be.reverted;
    const despues = await c.obtenerHojaVida(id);
    expect(despues.estado).to.equal(antes.estado);
    expect(despues.contratante).to.equal(ethers.ZeroAddress);
    expect(await ethers.provider.getBalance(await c.getAddress())).to.equal(balAntes);
  });

  it("17. Vencimiento del periodo de evaluación: devolución automática", async () => {
    const { c, id, postulante, g3, otro } = await loadFixture(contratada);
    await time.increase(90 * DIA + 1);
    await c.connect(otro).aplicarVencimiento(id);
    const hv = await c.obtenerHojaVida(id);
    expect(hv.estado).to.equal(Estado.Liquidada);
    expect(hv.resultado).to.equal(Resultado.SinEvaluacion);
    expect(await c.saldos(postulante.address)).to.equal(X);
    expect(await c.saldos(g3.address)).to.equal(AVAL);
  });

  it("17b. Certificación abandonada y arbitraje sin quórum también liberan fondos", async () => {
    const f = await loadFixture(conGarantes);
    await time.increase(30 * DIA + 1);
    await f.c.aplicarVencimiento(f.id);
    expect((await f.c.obtenerHojaVida(f.id)).estado).to.equal(Estado.Cancelada);
    expect(await f.c.saldos(f.postulante.address)).to.equal(X);

    const g = await loadFixture(contratada);
    await g.c.connect(g.contratante).evaluarProfesional(g.id, Resultado.Fraude, ethers.id("x"), { value: FIANZA });
    await g.c.connect(g.arb1).resolverControversia(g.id, Resultado.Fraude, [true, false, false, false]); // 1 voto: sin quórum
    await time.increase(30 * DIA + 1);
    await g.c.aplicarVencimiento(g.id);
    expect(await g.c.saldos(g.contratante.address)).to.equal(FIANZA);
    expect(await g.c.saldos(g.postulante.address)).to.equal(X);
  });
});

describe("HojasDeVida — mejoras de seguridad y reglas adicionales", () => {
  it("Panel arbitral: un voto no basta, votos distintos no suman, no se vota dos veces", async () => {
    const { c, id, contratante, arb1, arb2, arb3 } = await loadFixture(contratada);
    await c.connect(contratante).evaluarProfesional(id, Resultado.Fraude, ethers.id("x"), { value: FIANZA });
    await c.connect(arb1).resolverControversia(id, Resultado.Fraude, [true, false, false, false]);
    await expect(c.connect(arb1).resolverControversia(id, Resultado.Fraude, [true, false, false, false])).to.be.revertedWith("Ya voto");
    // Mismo veredicto pero distintos culpables: no forma quórum
    await c.connect(arb2).resolverControversia(id, Resultado.Fraude, [true, true, false, false]);
    expect((await c.obtenerHojaVida(id)).estado).to.equal(Estado.EnControversia);
    await expect(c.connect(arb3).resolverControversia(id, Resultado.Fraude, [true, false, false, false]))
      .to.emit(c, "ControversiaResuelta").withArgs(id, Resultado.Fraude);
    expect((await c.obtenerHojaVida(id)).culpables).to.deep.equal([true, false, false, false]);
  });

  it("Anti-colusión: el fondo no subsidia recompensas por encima de la tarifa", async () => {
    const { c, id, contratante, otro } = await loadFixture(certificada);
    await c.connect(otro).financiarFondo({ value: ethers.parseEther("5") });
    await expect(c.connect(contratante).contratarProfesional(id, 90 * DIA, 10_000, { value: TARIFA }))
      .to.be.revertedWith("Subsidio del fondo excede la tarifa");
    await expect(c.connect(contratante).contratarProfesional(id, 90 * DIA, 0, { value: TARIFA + 1n }))
      .to.be.revertedWith("Aporte excede la recompensa");
  });

  it("Reemplazo de garante: el anterior recupera su depósito y pierde el rol", async () => {
    const { c, id, postulante, g1, g4 } = await loadFixture(conGarantes);
    await avalar(c, g1, id);
    await expect(c.connect(postulante).reemplazarGarante(id, g1.address, g4.address))
      .to.emit(c, "GaranteReemplazado").withArgs(id, g1.address, g4.address);
    expect(await c.saldos(g1.address)).to.equal(AVAL);
    expect(await c.esGarante(id, g1.address)).to.equal(false);
    expect(await c.avalesActivos(g1.address)).to.equal(0);
    expect((await c.obtenerHojaVida(id)).avalesCompletos).to.equal(0);
    await avalar(c, g4, id);
  });

  it("Límite de avales activos por garante (anti fábrica de avales)", async () => {
    const f = await desplegar({ maxAvalesActivos: 1 });
    const { c, postulante, otro, g1, g2, g3, g4 } = f;
    for (const [p, gs] of [[postulante, [g1, g2, g3]], [otro, [g1, g4, g2]]] as const) {
      await c.connect(p).registrarHojaVida(sha256Json({ p: p.address }));
      const id = await c.totalHojasVida();
      await c.connect(p).depositarGarantia(id, { value: X });
      for (const g of gs) await c.connect(p).invitarGarante(id, g.address);
    }
    await avalar(c, g1, 1n);
    await expect(avalar(c, g1, 2n)).to.be.revertedWith("Limite de avales activos alcanzado");
  });

  it("Certificado Soulbound: no transferible y con metadatos on-chain", async () => {
    const { c, cert, id, postulante, contratante, otro } = await loadFixture(contratada);
    await c.connect(contratante).evaluarProfesional(id, Resultado.Satisfactoria, ethers.ZeroHash);
    await c.liberarGarantias(id);
    await expect(cert.connect(postulante).transferFrom(postulante.address, otro.address, 1)).to.be.revertedWith("Certificado no transferible");
    await expect(cert.emitir(otro.address, 1, HASH_CV, otro.address)).to.be.revertedWith("Solo el contrato de hojas de vida");
    await expect(cert.fijarEmisor(otro.address)).to.be.revertedWith("Emisor ya fijado");
    const uri = await cert.tokenURI(1);
    const meta = JSON.parse(Buffer.from(uri.split(",")[1], "base64").toString());
    expect(meta.attributes[1].value).to.equal(HASH_CV);
  });

  it("Configuración: el registrador no puede ser árbitro; quórum válido", async () => {
    const [a, b] = await ethers.getSigners();
    const base = { ...PARAMS, certificado: ethers.ZeroAddress };
    await expect(ethers.deployContract("HojasDeVida", [{ ...base, registrador: a.address, arbitros: [a.address], quorum: 1 }])).to.be.revertedWith("Arbitro invalido");
    await expect(ethers.deployContract("HojasDeVida", [{ ...base, registrador: a.address, arbitros: [b.address], quorum: 2 }])).to.be.revertedWith("Quorum invalido");
  });

  it("No se puede contratar sin certificación ni liquidar dos veces", async () => {
    const { c, id, contratante, arb1, arb2 } = await loadFixture(contratada);
    await expect(c.connect(contratante).contratarProfesional(id, 90 * DIA, 0, { value: TARIFA })).to.be.revertedWith("Hoja de vida no certificada");
    await c.connect(contratante).evaluarProfesional(id, Resultado.Fraude, ethers.id("x"), { value: FIANZA });
    await resolver(c, [arb1, arb2], id, Resultado.Fraude, [true, false, false, false]);
    await c.ejecutarPenalizacion(id);
    await expect(c.ejecutarPenalizacion(id)).to.be.revertedWith("No hay fraude declarado");
    await expect(c.liberarGarantias(id)).to.be.revertedWith("Estado invalido para liberar");
  });

  it("Conflicto de interés: postulante, garantes y árbitros no pueden contratar", async () => {
    const { c, id, postulante, g1 } = await loadFixture(certificada);
    for (const s of [postulante, g1]) {
      await expect(c.connect(s).contratarProfesional(id, 90 * DIA, 0, { value: TARIFA })).to.be.revertedWith("Conflicto de interes");
    }
  });

  it("Reglas de invitación: no auto-aval, no duplicados, máximo tres, solo identidades verificadas", async () => {
    const { c, postulante, g1, g2, g3, otro, extra, arb1 } = await loadFixture(desplegarBase);
    await c.connect(postulante).registrarHojaVida(HASH_CV);
    await expect(c.connect(postulante).invitarGarante(1, postulante.address)).to.be.revertedWith("No puede avalarse a si mismo");
    await expect(c.connect(postulante).invitarGarante(1, extra.address)).to.be.revertedWith("Garante sin identidad verificada");
    await c.connect(postulante).invitarGarante(1, g1.address);
    await expect(c.connect(postulante).invitarGarante(1, g1.address)).to.be.revertedWith("Garante ya invitado");
    await c.connect(postulante).invitarGarante(1, g2.address);
    await c.connect(postulante).invitarGarante(1, g3.address);
    await expect(c.connect(postulante).invitarGarante(1, otro.address)).to.be.revertedWith("Ya hay tres garantes");
    expect(await c.esArbitro(arb1.address)).to.equal(true);
  });

  it("Montos: depósito múltiplo de 3 y aval exacto X/3", async () => {
    const { c, id, g1, postulante } = await loadFixture(conGarantes);
    await c.connect(postulante).registrarHojaVida(HASH_CV);
    await expect(c.connect(postulante).depositarGarantia(2, { value: ethers.parseEther("0.1") + 1n }))
      .to.be.revertedWith("El deposito debe ser multiplo de 3 wei");
    const hv = await c.obtenerHojaVida(id);
    const comps = competencias(["Solidity"]);
    await c.connect(g1).certificarCompetencias(id, comps, await firmarAval(c, g1, id, hv.version, hv.hashDocumento, comps));
    await expect(c.connect(g1).depositarAval(id, { value: AVAL - 1n })).to.be.revertedWith("Monto de aval incorrecto");
  });

  it("Auditoría: el historial registra cada operación", async () => {
    const { c, id } = await loadFixture(contratada);
    const h = await c.consultarHistorial(id);
    expect(h.length).to.equal(1 + 1 + 3 + 6 + 1 + 1);
  });

  it("Solvencia: balance = saldos + fondo + reservas tras una liquidación con recompensa", async () => {
    const { c, id, contratante, otro, postulante, g1, g2, g3 } = await loadFixture(certificada);
    await c.connect(otro).financiarFondo({ value: ethers.parseEther("0.5") });
    const bono = X / 2n + 3n * (AVAL / 2n);
    await c.connect(contratante).contratarProfesional(id, 90 * DIA, 5_000, { value: TARIFA + bono - TARIFA });
    await c.connect(contratante).evaluarProfesional(id, Resultado.Satisfactoria, ethers.ZeroHash);
    await c.liberarGarantias(id);
    let saldos = 0n;
    for (const s of [postulante, g1, g2, g3, contratante]) saldos += await c.saldos(s.address);
    const bal = await ethers.provider.getBalance(await c.getAddress());
    expect(bal).to.equal(saldos + (await c.fondoCompensacion()) + (await c.totalReservado()));
  });
});
