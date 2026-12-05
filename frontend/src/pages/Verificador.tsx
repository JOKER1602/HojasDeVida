import { useState } from "react";
import { api } from "../api";
import { mensajeError, useApp } from "../app-context";
import { Boton, Campo, Card, Estado, Hash } from "../ui";

interface Resultado {
  encontrado: boolean; hojaOnchainId?: string; version?: number; versionVigente?: number; vigente?: boolean;
  coincideBlockchain?: boolean; hashEnBlockchain?: string | null; estado?: string; profesion?: string; avalesVigentes?: number;
  esEvidencia?: boolean; evidencia?: { hash: string; creado_en: string } | null;
}

/**
 * Verificador público de autenticidad (mejora): un reclutador sin cuenta pega el hash de una hoja de vida
 * —o el JSON completo— y comprueba contra la blockchain si está registrada, en qué versión y si sigue vigente.
 */
export default function Verificador() {
  const { notificar } = useApp();
  const [hash, setHash] = useState("");
  const [json, setJson] = useState("");
  const [res, setRes] = useState<(Resultado & { hash: string }) | null>(null);

  async function verificarHash(h = hash.trim()) {
    try {
      setRes({ ...(await api<Resultado>(`/verificar/${h}`)), hash: h });
    } catch (e) { notificar("error", mensajeError(e)); }
  }
  async function verificarJson() {
    try {
      const datos = JSON.parse(json);
      const { hash: h } = await api<{ hash: string }>("/verificar/documento", { body: { datos } });
      setHash(h);
      await verificarHash(h);
    } catch (e) { notificar("error", e instanceof SyntaxError ? "El texto no es JSON válido" : mensajeError(e)); }
  }

  return (
    <>
      <h1>Verificar un documento</h1>
      <p className="muted">¿Te enviaron una hoja de vida? Comprueba su autenticidad contra Ethereum, sin cuenta y sin confiar en nosotros.</p>

      <div className="grid-2">
        <Card titulo="Por huella (hash)">
          <Campo etiqueta="SHA-256 del documento" ayuda="0x seguido de 64 caracteres hexadecimales.">
            <input className="mono" value={hash} placeholder="0x…" onChange={(e) => setHash(e.target.value)} onKeyDown={(e) => e.key === "Enter" && verificarHash()} />
          </Campo>
          <Boton style={{ marginTop: 14 }} disabled={!/^0x[0-9a-fA-F]{64}$/.test(hash.trim())} onClick={() => verificarHash()}>Consultar la cadena</Boton>
        </Card>
        <Card titulo="Por contenido (JSON)">
          <Campo etiqueta="Contenido de la hoja de vida" ayuda="Se recalcula el SHA-256 del JSON canónico (claves ordenadas): basta un espacio distinto en un valor para que no coincida.">
            <textarea className="mono" value={json} placeholder='{"personal": {...}, "formacion": [...]}' onChange={(e) => setJson(e.target.value)} />
          </Campo>
          <Boton variante="secundario" style={{ marginTop: 14 }} disabled={!json.trim()} onClick={verificarJson}>Calcular huella y verificar</Boton>
        </Card>
      </div>

      {res && (
        <div className="resultado-verif">
          {res.encontrado ? (
            <>
              <span className={`badge sello-grande ${res.vigente ? "badge-verde" : "badge-ambar"}`}>{res.vigente ? "Auténtico y vigente" : "Versión superada"}</span>
              <h2 style={{ fontSize: "1.6rem" }}>Hoja de vida #{res.hojaOnchainId}</h2>
              <p className="muted">{res.profesion}</p>
              <div className="grid-3" style={{ textAlign: "left", margin: "18px 0" }}>
                <div className="stat"><b>v{res.version}</b><span>versión del documento</span></div>
                <div className="stat"><b>v{res.versionVigente}</b><span>versión vigente</span></div>
                <div className="stat"><b>{res.avalesVigentes}/3</b><span>avales vigentes</span></div>
              </div>
              <p>Estado on-chain: <Estado estado={res.estado ?? ""} /></p>
              <p className="muted" style={{ marginTop: 10 }}>
                {res.coincideBlockchain
                  ? <>La huella coincide exactamente con la registrada en el contrato.</>
                  : <>El documento existió, pero el contrato hoy registra otra huella: <Hash valor={res.hashEnBlockchain ?? ""} />. Pide la versión actual: los avales anteriores ya no valen.</>}
              </p>
            </>
          ) : (
            <>
              <span className="badge sello-grande badge-rojo">No registrado</span>
              <h2 style={{ fontSize: "1.5rem" }}>Sin coincidencias</h2>
              <p className="muted">
                {res.esEvidencia ? "La huella corresponde a una evidencia de evaluación/impugnación registrada, no a una hoja de vida."
                  : "Ninguna hoja de vida registrada en el contrato tiene esta huella. El documento fue alterado o nunca se publicó."}
              </p>
            </>
          )}
          <p className="mono muted" style={{ marginTop: 12, wordBreak: "break-all" }}>{res.hash}</p>
        </div>
      )}
    </>
  );
}
