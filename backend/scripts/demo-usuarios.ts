/**
 * Prepara usuarios de demostración: inicia sesión con el IdP simulado y vincula la wallet Hardhat
 * correspondiente (garantes = cuentas 2-4, contratante = 5). Útil para grabar el video.
 *   npx tsx scripts/demo-usuarios.ts [ci:indice ...]
 */
import assert from "node:assert/strict";
import { Contract, HDNodeWallet, JsonRpcProvider, Mnemonic, NonceManager, ethers } from "ethers";
import { cargarDespliegue } from "../src/lib/contrato.js";

const API = process.env.BACKEND_URL ?? "http://localhost:3000";
const provider = new JsonRpcProvider("http://127.0.0.1:8545", 31337, { staticNetwork: true });
const d = cargarDespliegue();
const mnemonic = Mnemonic.fromPhrase("test test test test test test test test test test test junk");
const cuenta = (i: number) => new NonceManager(HDNodeWallet.fromMnemonic(mnemonic, `m/44'/60'/0'/0/${i}`).connect(provider));
const firmanteDe = (i: number) => HDNodeWallet.fromMnemonic(mnemonic, `m/44'/60'/0'/0/${i}`);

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


const pares = process.argv.slice(2).length ? process.argv.slice(2) : ["5678912:2", "6789123:3", "7891234:4", "8912345:5", "9123456:8", "1234567:10", "2345678:11"];
const c = new Contract(d.address, d.abi, provider);
for (const par of pares) {
  const [ci, idx] = par.split(":");
  const s = new Sesion(ci);
  const u = await s.login(ci);
  const w = u.walletOnchain ? u.wallet : await s.vincularWallet(Number(idx), c);
  console.log(`✔ ${u.nombres} ${u.apellidos} (CI ${ci}) → cuenta Hardhat #${idx} ${w}`);
}
provider.destroy();
