/**
 * Prueba end-to-end del sistema distribuido completo:
 *   IdP simulado (OIDC) → backend → wallets → contrato en Hardhat → indexador → PostgreSQL.
 * Requiere: `npx hardhat node`, contrato desplegado en localhost, idp-mock y backend corriendo.
 *   npx tsx scripts/e2e.ts
 */
import assert from "node:assert/strict";
import { Contract, HDNodeWallet, JsonRpcProvider, Mnemonic, NonceManager, ethers } from "ethers";
import { cargarDespliegue } from "../src/lib/contrato.js";
import { hashCompetencias } from "../src/lib/hash.js";
import { pool } from "../src/db/index.js";

const API = process.env.BACKEND_URL ?? "http://localhost:3000";
const provider = new JsonRpcProvider("http://127.0.0.1:8545", 31337, { staticNetwork: true });
const d = cargarDespliegue();
const mnemonic = Mnemonic.fromPhrase("test test test test test test test test test test test junk");
const cuenta = (i: number) => new NonceManager(HDNodeWallet.fromMnemonic(mnemonic, `m/44'/60'/0'/0/${i}`).connect(provider));
const firmanteDe = (i: number) => HDNodeWallet.fromMnemonic(mnemonic, `m/44'/60'/0'/0/${i}`);

const paso = (m: string) => console.log(`\n▶ ${m}`);
const ok = (m: string) => console.log(`  ✔ ${m}`);

async function esperar<T>(fn: () => Promise<T | undefined | null | false>, desc: string, ms = 20_000): Promise<T> {
  const fin = Date.now() + ms;
  while (Date.now() < fin) {
    const r = await fn();
    if (r) return r as T;
    await new Promise((s) => setTimeout(s, 400));
  }
  throw new Error(`Tiempo agotado esperando: ${desc}`);
}

/** Cliente HTTP con su propio "navegador" de cookies. */
class Sesion {
  cookies = new Map<string, string>();
  constructor(public nombre: string) {}
  private guardar(r: Response) {
    for (const c of r.headers.getSetCookie()) {
      const [kv] = c.split(";");
      const [k, ...v] = kv.split("=");
      if (/Expires=Thu, 01 Jan 1970/i.test(c) || v.join("=") === "") this.cookies.delete(k);
      else this.cookies.set(k, v.join("="));
    }
  }
  private get cabecera() { return [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; "); }
  async raw(url: string, init: RequestInit = {}) {
    const r = await fetch(url, { ...init, redirect: "manual", headers: { ...(init.headers ?? {}), Cookie: this.cabecera } });
    this.guardar(r);
    return r;
  }
  async api(method: string, ruta: string, body?: unknown) {
    const r = await this.raw(`${API}${ruta}`, {
      method, headers: body ? { "Content-Type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined,
    });
    const datos = await r.json().catch(() => ({}));
    return { status: r.status, datos };
  }

  /** RF01: flujo OIDC completo con el IdP simulado (Authorization Code + PKCE). */
  async login(ci: string) {
    const r1 = await this.raw(`${API}/api/auth/login`);
    assert.equal(r1.status, 302);
    const auth = new URL(r1.headers.get("location")!);
    const form = new URLSearchParams(Object.fromEntries(auth.searchParams));
    form.set("ci", ci);
    form.set("password", "123456");
    const r2 = await fetch(`${auth.origin}/auth/login`, { method: "POST", body: form, redirect: "manual" });
    assert.equal(r2.status, 302, "el IdP debe redirigir al callback");
    const r3 = await this.raw(r2.headers.get("location")!);
    assert.equal(r3.status, 302);
    assert.ok(!r3.headers.get("location")!.includes("error"), r3.headers.get("location")!);
    const me = await this.api("GET", "/api/auth/me");
    assert.ok(me.datos.usuario, "sesión creada");
    return me.datos.usuario;
  }

  /**
   * Mecanismo oficial «Aprobación de documentos»: POST /api/solicitudes → el ciudadano decide en el
   * enlace → el aprobador notifica al backend (Bearer) y redirige al navegador con requestUuid.
   */
  async aprobarDeclaracion(cvId: number, competencias: string[], ci: string, decision: "aprobar" | "rechazar" = "aprobar") {
    const r = await this.api("POST", "/api/aprobacion/solicitar", { hojaVidaId: cvId, competencias });
    assert.equal(r.status, 200, JSON.stringify(r.datos));
    const link: string = r.datos.url;
    const pag = await fetch(link);
    assert.ok((await pag.text()).includes(r.datos.sha256), "el aprobador muestra el SHA-256 del documento JSON");
    const form = new URLSearchParams({ ci, password: "123456", decision });
    const r2 = await fetch(link, { method: "POST", body: form, redirect: "manual" });
    assert.equal(r2.status, 302, "el aprobador redirige al sistema cliente");
    const retorno = new URL(r2.headers.get("location")!);
    assert.equal(retorno.searchParams.get("requestUuid"), r.datos.idTramite);
    const r3 = await this.raw(retorno.toString());
    return { ...r.datos, destino: r3.headers.get("location")! };
  }

  /** RF02: desafío firmado + atestación del registrador + vincularWallet() on-chain. */
  async vincularWallet(indice: number, c: Contract) {
    const w = firmanteDe(indice);
    const { datos: des } = await this.api("POST", "/api/wallet/desafio", { address: w.address });
    const firma = await w.signMessage(des.mensaje);
    const r = await this.api("POST", "/api/wallet/vincular", { address: w.address, nonce: des.nonce, firma });
    assert.equal(r.status, 200, JSON.stringify(r.datos));
    const tx = await (c.connect(cuenta(indice)) as Contract).vincularWallet(r.datos.idCiudadano, r.datos.expira, r.datos.firma);
    await this.api("POST", "/api/tx", { hash: tx.hash, tipo: "vincularWallet" });
    await tx.wait();
    await esperar(async () => (await this.api("GET", "/api/auth/me")).datos.usuario.walletOnchain, `wallet on-chain de ${this.nombre}`);
    return w.address;
  }
}

const CV = {
  personal: { nombres: "Juan Carlos", apellidos: "Mamani Quispe", profesion: "Ingeniero de Sistemas",
    especialidad: "Blockchain", ciudad: "La Paz", email: "juan.mamani@example.bo" },
  formacion: [{ titulo: "Licenciatura en Ingeniería de Sistemas", institucion: "UMSA", anio: 2019 }],
  experiencia: [{ empresa: "Banco XYZ", cargo: "Desarrollador Backend", anios: 3 }, { empresa: "Startup ABC", cargo: "Dev Web3", anios: 2 }],
  tecnologias: ["Solidity", "Node.js", "PostgreSQL"], lenguajes: ["TypeScript", "Go"],
  habilidades: ["Contratos inteligentes", "APIs REST", "Trabajo en equipo"],
  certificaciones: [{ nombre: "Certified Blockchain Developer", emisor: "Blockchain Council", anio: 2023 }],
  pretensionSalarial: { monto: 12000, moneda: "BOB" as const },
};

async function main() {
  const c = new Contract(d.address, d.abi, provider);
  const X = ethers.parseEther("0.03");

  paso("Login con Ciudadanía Digital (simulado) y vinculación de wallets");
  const personas = [
    { ci: "4567891", idx: 1, rol: "postulante" }, { ci: "5678912", idx: 2, rol: "garante1" },
    { ci: "6789123", idx: 3, rol: "garante2" }, { ci: "7891234", idx: 4, rol: "garante3" },
    { ci: "8912345", idx: 5, rol: "contratante" },
  ];
  const s: Record<string, Sesion> = {};
  const wallets: Record<string, string> = {};
  for (const p of personas) {
    s[p.rol] = new Sesion(p.rol);
    const u = await s[p.rol].login(p.ci);
    wallets[p.rol] = u.wallet ? ethers.getAddress(u.wallet) : await s[p.rol].vincularWallet(p.idx, c);
    ok(`${p.rol}: ${u.nombres} ${u.apellidos} (CI ${u.ci}) → ${wallets[p.rol]}`);
  }

  paso("Escenario 2: vinculación de billetera ajena");
  const extra = new Sesion("extra");
  await extra.login("3456789");
  const ajena = firmanteDe(1); // wallet del postulante
  const { datos: des } = await extra.api("POST", "/api/wallet/desafio", { address: ajena.address });
  const firmaFalsa = await firmanteDe(7).signMessage(des.mensaje); // firma con su propia wallet
  const r2 = await extra.api("POST", "/api/wallet/vincular", { address: ajena.address, nonce: des.nonce, firma: firmaFalsa });
  assert.equal(r2.status, 403);
  ok(`rechazado por el backend: "${r2.datos.error}"`);

  paso("Publicación de la hoja de vida (hash SHA-256 on-chain) y depósito X");
  const post = cuenta(1);
  const cP = c.connect(post) as Contract;
  const nuevo = await s.postulante.api("POST", "/api/cv", { datos: { ...CV, personal: { ...CV.personal, resumen: `e2e ${Date.now()}` } } });
  assert.equal(nuevo.status, 201, JSON.stringify(nuevo.datos));
  const cvId = nuevo.datos.id;
  await (await cP.registrarHojaVida(nuevo.datos.hash)).wait();
  const hv = await esperar(async () => {
    const r = await s.postulante.api("GET", `/api/cv/${cvId}`);
    return r.datos.onchainId ? r.datos : null;
  }, "onchainId");
  const onchainId = BigInt(hv.onchainId);
  ok(`CV #${cvId} → id on-chain ${onchainId}, hash ${hv.hash.slice(0, 18)}…, integridad ${hv.integridadOk}`);
  const txDep = await cP.depositarGarantia(onchainId, { value: X });
  await s.postulante.api("POST", "/api/tx", { hash: txDep.hash, tipo: "depositarGarantia", hojaVidaId: cvId });
  await txDep.wait();

  paso("Invitación de tres garantes por CI");
  for (const [rol, ci] of [["garante1", "5678912"], ["garante2", "6789123"], ["garante3", "7891234"]]) {
    const r = await s.postulante.api("POST", `/api/cv/${cvId}/garantes`, { ci });
    assert.equal(r.status, 200, JSON.stringify(r.datos));
    assert.equal(r.datos.garante, wallets[rol]);
    await (await cP.invitarGarante(onchainId, r.datos.garante)).wait();
  }
  await esperar(async () => (await s.postulante.api("GET", `/api/cv/${cvId}`)).datos.estado === "PendienteAvales", "PendienteAvales");
  ok("estado PendienteAvales");

  paso("Cada garante aprueba su declaración con Ciudadanía Digital, firma (EIP-712) y deposita X/3");
  const ciDe: Record<string, string> = { garante1: "5678912", garante2: "6789123", garante3: "7891234" };
  for (const [rol, idx] of [["garante1", 2], ["garante2", 3], ["garante3", 4]] as const) {
    const actual = (await s[rol].api("GET", `/api/cv/${cvId}`)).datos;
    const competencias = ["Solidity", "Contratos inteligentes", rol === "garante3" ? "Liderazgo" : "APIs REST"];
    const compHash = hashCompetencias(competencias);
    const firma = await firmanteDe(idx).signTypedData(
      { name: "HojasDeVida", version: "1", chainId: d.chainId, verifyingContract: d.address },
      { AvalCompetencias: [
        { name: "hojaId", type: "uint256" }, { name: "version", type: "uint32" },
        { name: "hashDocumento", type: "bytes32" }, { name: "competencias", type: "bytes32" }] },
      { hojaId: onchainId, version: actual.version, hashDocumento: actual.hash, competencias: compHash });
    if (rol === "garante1") {
      const sinAprobar = await s[rol].api("POST", `/api/cv/${cvId}/avales`, { competencias, firma });
      assert.equal(sinAprobar.status, 428, "sin aprobación de Ciudadanía Digital se rechaza");
      ok("sin aprobación de Ciudadanía Digital la declaración es rechazada (428)");
    }
    if (rol === "garante1") {
      // Rechazo en Ciudadanía Digital: no habilita el aval
      const rech = await s[rol].aprobarDeclaracion(cvId, competencias, ciDe[rol], "rechazar");
      assert.match(rech.destino, /aprobacion=rechazada/, rech.destino);
      const tras = await s[rol].api("POST", `/api/cv/${cvId}/avales`, { competencias, firma });
      assert.equal(tras.status, 428);
      ok("declaración rechazada en Ciudadanía Digital → aval bloqueado");
    }
    const ap = await s[rol].aprobarDeclaracion(cvId, competencias, ciDe[rol]);
    assert.match(ap.destino, /aprobacion=ok/, ap.destino);
    if (rol === "garante1") {
      ok("aprobación oficial: solicitud JSON → enlace → notificación al backend → redirección");
      // Seguridad del webhook: sin el token de notificación o con un hash distinto se rechaza
      const url = `${API}/api/aprobacion/notificacion`;
      const cuerpo = { aceptado: true, introducido: true, requestUuid: ap.idTramite, hashDatos: "00".repeat(32), ci: ciDe[rol] };
      const sinToken = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(cuerpo) });
      assert.equal(sinToken.status, 401, "webhook sin Bearer");
      const forjado = await s[rol].api("POST", "/api/aprobacion/solicitar", { hojaVidaId: cvId, competencias });
      const hashMalo = await fetch(url, {
        method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer token-notificacion-dev" },
        body: JSON.stringify({ ...cuerpo, requestUuid: forjado.datos.idTramite }),
      });
      assert.equal(hashMalo.status, 409, "webhook con hash distinto");
      // Respaldo: si la notificación no llega, /estado concilia con /api/documentos/verificar
      const est = (await s[rol].api("GET", `/api/aprobacion/estado/${cvId}`)).datos;
      assert.equal(est.estado, "pendiente", "la solicitud forjada sigue pendiente");
      ok("webhook protegido: sin token → 401, hash ajeno → 409");
    }
    const r = await s[rol].api("POST", `/api/cv/${cvId}/avales`, { competencias, firma });
    assert.equal(r.status, 200, JSON.stringify(r.datos));
    const cG = c.connect(cuenta(idx)) as Contract;
    await (await cG.certificarCompetencias(onchainId, compHash, firma)).wait();
    await (await cG.depositarAval(onchainId, { value: X / 3n })).wait();
    ok(`${rol} avaló: ${competencias.join(", ")}`);
  }
  const cert = await esperar(async () => {
    const r = (await s.contratante.api("GET", `/api/cv/${cvId}`)).datos;
    return r.estado === "Certificada" && r.avales.filter((a: any) => a.vigente).length === 3 ? r : null;
  }, "Certificada");
  ok(`estado ${cert.estado}, ${cert.avales.length} avales vigentes, custodia total ${ethers.formatEther(await provider.getBalance(d.address))} ETH en el contrato`);

  paso("Buscador de profesionales (RF10)");
  const busq = await s.contratante.api("GET", "/api/profesionales?tecnologia=solidity&soloCertificadas=1&experienciaMin=4&competencia=liderazgo");
  const encontrado = busq.datos.find((p: any) => p.id === cvId);
  assert.ok(encontrado, "el CV certificado aparece en la búsqueda");
  ok(`${encontrado.nombres} ${encontrado.apellidos} — ${encontrado.aniosExperiencia} años, ${encontrado.avales} avales, garantía ${encontrado.garantiaEth} ETH`);

  paso("Verificador público y privacidad del contacto");
  const ver = await new Sesion("anónimo").api("GET", `/api/verificar/${cert.hash}`);
  assert.equal(ver.datos.coincideBlockchain, true);
  ok(`hash ${cert.hash.slice(0, 12)}… coincide con la blockchain (versión ${ver.datos.version}, ${ver.datos.avalesVigentes} avales)`);
  const ajeno = new Sesion("extra"); await ajeno.login("3456789");
  const vistaAjena = (await ajeno.api("GET", `/api/cv/${cvId}`)).datos;
  assert.equal(vistaAjena.contactoOculto, true);
  assert.equal(vistaAjena.datos.personal.email, undefined);
  ok("un usuario sin relación con la hoja no ve el correo ni el teléfono");

  paso("Contratación, evaluación satisfactoria y liquidación");
  const cC = c.connect(cuenta(5)) as Contract;
  const tarifa = BigInt(d.params.tarifaContratacion);
  await (await cC.contratarProfesional(onchainId, 3600, 0, { value: tarifa })).wait();
  const ev = await s.contratante.api("POST", "/api/evidencias", { descripcion: "Informe de evaluación: cumple todas las competencias", hojaVidaId: cvId });
  await (await cC.evaluarProfesional(onchainId, 1, ev.datos.hash)).wait();
  await (await cC.liberarGarantias(onchainId)).wait();
  await esperar(async () => (await s.postulante.api("GET", `/api/cv/${cvId}`)).datos.estado === "Liquidada", "Liquidada");
  const saldo = await c.saldos(wallets.postulante);
  ok(`estado Liquidada; saldo del postulante ${ethers.formatEther(saldo)} ETH`);
  const notifs = (await s.postulante.api("GET", "/api/notificaciones")).datos;
  assert.ok(notifs.some((n: any) => n.tipo === "liberacion"));
  ok(`notificaciones del postulante: ${notifs.length} (incluye la liberación de fondos)`);
  const hist = (await s.postulante.api("GET", `/api/cv/${cvId}/historial`)).datos;
  const buzon = await esperar(async () => {
    const { rows } = await pool.query("SELECT COUNT(*)::int AS n FROM notificaciones WHERE buzon_estado = 'entregada'");
    return rows[0].n > 0 ? rows[0].n : null;
  }, "entrega al buzón ciudadano");
  ok(`${buzon} avisos entregados por el servicio Avisos de Ciudadanía Digital (outbox + client_credentials)`);
  const certs = (await s.postulante.api("GET", `/api/certificados/${wallets.postulante}`)).datos;
  assert.ok(certs.length >= 1, "certificado Soulbound proyectado");
  ok(`certificado Soulbound #${certs.at(-1).token_id} emitido al profesional`);
  ok(`historial de auditoría: ${hist.length} eventos (${[...new Set(hist.map((h: any) => h.nombre))].join(", ")})`);

  paso("Escenario 16: transacción fallida → estado consistente");
  // No tiene saldo: revierte on-chain. Hardhat mina la tx pero responde con error; tomamos su hash.
  const txMala = await cC.retirarFondos({ gasLimit: 100_000 })
    .then((tx: any) => ({ hash: tx.hash as string }))
    .catch((e: any) => ({ hash: (e?.error?.data?.txHash ?? e?.receipt?.hash) as string }));
  assert.ok(txMala.hash, "hash de la tx fallida");
  await s.contratante.api("POST", "/api/tx", { hash: txMala.hash, tipo: "retirarFondos" });
  const t = await esperar(async () => {
    const r = (await s.contratante.api("GET", `/api/tx/${txMala.hash}`)).datos;
    return r.estado !== "pendiente" ? r : null;
  }, "tx fallida");
  assert.equal(t.estado, "fallida");
  ok(`tx ${txMala.hash.slice(0, 12)}… marcada como "${t.estado}"`);

  paso("Reorganización de bloques: el indexador revierte eventos que ya no están en la cadena");
  const snap = await provider.send("evm_snapshot", []);
  await (await (c.connect(cuenta(1)) as Contract).financiarFondo({ value: 12345n })).wait();
  const rec = await esperar(async () => {
    const { rows } = await pool.query("SELECT tx_hash FROM eventos WHERE nombre = 'FondoFinanciado' AND args->>'monto' = '12345'");
    return rows[0];
  }, "evento indexado antes del reorg");
  ok(`evento FondoFinanciado indexado (${rec.tx_hash.slice(0, 12)}…)`);
  await provider.send("evm_revert", [snap]);
  for (let i = 0; i < 3; i++) await provider.send("evm_mine", []);
  await esperar(async () => {
    const { rows } = await pool.query("SELECT 1 FROM eventos WHERE tx_hash = $1", [rec.tx_hash]);
    return rows.length === 0;
  }, "evento eliminado tras el reorg");
  const sigue = await esperar(async () => (await s.postulante.api("GET", `/api/cv/${cvId}`)).datos.estado === "Liquidada", "proyección consistente");
  ok(`evento eliminado y proyección reconstruida (CV sigue ${sigue ? "Liquidada" : "?"})`);

  console.log("\n✅ Prueba end-to-end completada");
}

main()
  .catch((e) => { console.error("\n❌", e); process.exitCode = 1; })
  .finally(() => { pool.end(); provider.destroy(); });
