import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { hashDocumento, idCiudadano, jsonCanonico } from "../src/lib/hash.js";
import { RpcPool } from "../src/lib/rpc.js";

test("JSON canónico: el orden de las claves no cambia el hash", () => {
  const a = { personal: { nombres: "Ana", apellidos: "Vargas" }, habilidades: ["x"] };
  const b = { habilidades: ["x"], personal: { apellidos: "Vargas", nombres: "Ana" } };
  assert.equal(jsonCanonico(a), jsonCanonico(b));
  assert.equal(hashDocumento(a), hashDocumento(b));
  assert.match(hashDocumento(a), /^0x[0-9a-f]{64}$/);
});

test("Cualquier cambio en el CV cambia el hash (escenario 7)", () => {
  assert.notEqual(hashDocumento({ habilidades: ["Solidity"] }), hashDocumento({ habilidades: ["Solidity", "Rust"] }));
});

test("idCiudadano: determinista, depende del secreto y no expone el CI", () => {
  const id = idCiudadano("s1", "4567891");
  assert.equal(id, idCiudadano("s1", " 4567891 "));
  assert.notEqual(id, idCiudadano("s2", "4567891"));
  assert.ok(!id.includes("4567891"));
});

/** Servidor JSON-RPC mínimo que responde eth_blockNumber. */
function rpcFalso(bloque: number) {
  const srv = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const { id, method } = JSON.parse(body);
      const result = method === "eth_blockNumber" ? "0x" + bloque.toString(16) : method === "eth_chainId" ? "0x7a69" : null;
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({ jsonrpc: "2.0", id, result }));
    });
  });
  return new Promise<{ url: string; cerrar: () => void }>((ok) =>
    srv.listen(0, "127.0.0.1", () => ok({ url: `http://127.0.0.1:${(srv.address() as AddressInfo).port}`, cerrar: () => srv.close() })));
}

test("Escenario 15: si el proveedor RPC principal cae, se reconecta con el de respaldo", async () => {
  const respaldo = await rpcFalso(1234);
  const logs: string[] = [];
  const pool = new RpcPool(["http://127.0.0.1:1", respaldo.url], 31337, 3000, (m) => logs.push(m));
  try {
    assert.equal(await pool.ejecutar((p) => p.getBlockNumber()), 1234);
    assert.equal(pool.urlActual, respaldo.url);
    assert.ok(logs.some((l) => l.includes("conmutado")));
    // Las siguientes llamadas van directo al proveedor que funciona
    assert.equal(await pool.ejecutar((p) => p.getBlockNumber()), 1234);
  } finally {
    respaldo.cerrar();
    pool.providers.forEach((p) => p.destroy());
  }
});

test("Si todos los proveedores RPC fallan se informa el error", async () => {
  const pool = new RpcPool(["http://127.0.0.1:1", "http://127.0.0.1:2"], 31337, 2000, () => {});
  await assert.rejects(pool.ejecutar((p) => p.getBlockNumber()), /Todos los proveedores RPC fallaron/);
  pool.providers.forEach((p) => p.destroy());
});

test("Un error de lógica (no de red) no provoca conmutación", async () => {
  const a = await rpcFalso(1);
  const pool = new RpcPool([a.url, "http://127.0.0.1:2"], 31337, 2000, () => {});
  await assert.rejects(pool.ejecutar(async () => { throw new Error("execution reverted: Sin saldo disponible"); }), /reverted/);
  assert.equal(pool.urlActual, a.url);
  a.cerrar();
  pool.providers.forEach((p) => p.destroy());
});

test("Open redirect: solo se aceptan rutas internas", async () => {
  const { rutaInternaSegura } = await import("../src/lib/seguridad.js");
  assert.equal(rutaInternaSegura("/mis-hojas"), "/mis-hojas");
  assert.equal(rutaInternaSegura("/cv/3?tab=avales"), "/cv/3?tab=avales");
  for (const malo of ["//evil.com", "/\\evil.com", "https://evil.com", "javascript:alert(1)", "evil", 42, undefined]) {
    assert.equal(rutaInternaSegura(malo), "/", String(malo));
  }
});

test("El hash aprobado en Ciudadanía Digital liga hoja, versión, CV y competencias", async () => {
  const { hashDeclaracion } = await import("../src/routes/aprobacion.js");
  const h = "0x" + "11".repeat(32), c = "0x" + "22".repeat(32);
  const base = hashDeclaracion(1, 1, h, c);
  assert.notEqual(base, hashDeclaracion(1, 2, h, c));
  assert.notEqual(base, hashDeclaracion(2, 1, h, c));
  assert.notEqual(base, hashDeclaracion(1, 1, h, "0x" + "33".repeat(32)));
});

test("Ciudadanía Digital: claims oficiales (profile) y deprecados se normalizan igual", async () => {
  const { normalizarClaims, fechaIso } = await import("../src/lib/oidc.js");
  const oficial = normalizarClaims({
    sub: "748d0f6f-90ff-4ab7-835f-107036399176",
    profile: {
      documento_identidad: { numero_documento: "0000000", tipo_documento: "CI" },
      nombre: { nombres: "NOMBRE", primer_apellido: "PRIMER", segundo_apellido: "SEGUNDO" },
    },
    email: "email@correo.com", celular: "7000000", fecha_nacimiento: "09/02/2002",
  });
  assert.deepEqual(oficial, {
    sub: "748d0f6f-90ff-4ab7-835f-107036399176", ci: "0000000", nombres: "NOMBRE", apellidos: "PRIMER SEGUNDO",
    email: "email@correo.com", celular: "7000000", fechaNacimiento: "2002-02-09",
  });
  const antiguo = normalizarClaims({
    sub: "x", documento_identidad: { numero_documento: "123", complemento: "1D" }, nombre: { nombres: "A", primer_apellido: "B" },
  });
  assert.equal(antiguo.ci, "123-1D");
  assert.equal(fechaIso("1996-04-12"), "1996-04-12");
  assert.equal(fechaIso("basura"), null);
  assert.throws(() => normalizarClaims({ sub: "x" }), /profile/);
});
