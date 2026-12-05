import { useCallback, useEffect, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { ethers } from "ethers";
import { api, type HojaOnchain, type HojaVida } from "../api";
import { mensajeError, useApp } from "../app-context";
import { Boton, Campo, Card, Estado, Hash, Vacio, corto, eth, fecha } from "../ui";

const ORDEN = ["Borrador", "Registrada", "GarantiaDepositada", "PendienteAvales", "Certificada"];
const RESULTADO_NUM = { Satisfactoria: 1, NoApta: 2, Fraude: 3 } as const;

const NOMBRE_EVENTO: Record<string, string> = {
  HojaVidaRegistrada: "Hash registrado", HojaVidaActualizada: "Nueva versión", EstadoCambiado: "Cambio de estado",
  GarantiaDepositada: "Depósito del postulante", GaranteInvitado: "Garante invitado", CompetenciasCertificadas: "Aval firmado",
  AvalRegistrado: "Depósito de garante", HojaVidaCertificada: "Hoja certificada", ProfesionalContratado: "Contratación",
  ProfesionalEvaluado: "Evaluación", EvaluacionImpugnada: "Impugnación", ControversiaResuelta: "Resolución del árbitro",
  GarantiaLiberada: "Fondos acreditados", PenalizacionEjecutada: "Penalización", GaranteReemplazado: "Garante reemplazado",
  VotoArbitral: "Voto del panel", CertificadoEmitido: "Certificado Soulbound",
};
const ESTADOS = ["Registrada", "GarantiaDepositada", "PendienteAvales", "Certificada", "Contratada", "EnEvaluacion",
  "EnControversia", "Aprobada", "NoApta", "Fraudulenta", "Liquidada", "Cancelada"];
const RESULTADOS = ["Ninguno", "Satisfactoria", "NoApta", "Fraude", "SinEvaluacion"];

function describirEvento(e: any) {
  const a = e.args;
  switch (e.nombre) {
    case "EstadoCambiado": return `${ESTADOS[a.anterior]} → ${ESTADOS[a.nuevo]}`;
    case "GarantiaDepositada": case "AvalRegistrado": case "GarantiaLiberada": case "PenalizacionEjecutada":
      return `${eth(a.monto)} ETH · ${corto(a.postulante ?? a.garante ?? a.beneficiario ?? a.participante)}`;
    case "GaranteInvitado": case "CompetenciasCertificadas": return corto(a.garante);
    case "ProfesionalContratado": return `por ${corto(a.contratante)}`;
    case "ProfesionalEvaluado": return RESULTADOS[a.resultado];
    case "ControversiaResuelta": return `veredicto: ${RESULTADOS[a.veredicto]}`;
    case "VotoArbitral": return `${corto(a.arbitro)} → ${RESULTADOS[a.veredicto]} (${a.votos} coincidente/s)`;
    case "GaranteReemplazado": return `${corto(a.anterior)} → ${corto(a.nuevo)}`;
    case "CertificadoEmitido": return `token #${a.tokenId}`;
    case "HojaVidaActualizada": return `versión ${a.version}`;
    default: return "";
  }
}

export default function DetalleCV() {
  const { id } = useParams();
  const app = useApp();
  const { usuario, config, enviarTx, firmante, notificar, version, esArbitro } = app;
  const [h, setH] = useState<HojaVida | null>(null);
  const [oc, setOc] = useState<HojaOnchain | null>(null);
  const [hist, setHist] = useState<any[]>([]);
  const [ahora, setAhora] = useState(Math.floor(Date.now() / 1000));
  const [error, setError] = useState<string | null>(null);
  const [qs, setQs] = useSearchParams();
  useEffect(() => {
    const a = qs.get("aprobacion");
    if (!a) return;
    const textos: Record<string, string> = {
      ok: "Declaración aprobada en Ciudadanía Digital. Ahora fírmala con tu wallet.",
      pendiente: "Ciudadanía Digital aún no confirma la aprobación; se actualizará en unos segundos.",
      rechazada: "Rechazaste la declaración en Ciudadanía Digital.",
      error: `No se pudo registrar la aprobación: ${qs.get("mensaje") ?? "vuelve a intentarlo"}`,
    };
    notificar(a === "ok" ? "ok" : a === "pendiente" ? "info" : "error", textos[a] ?? textos.error);
    setQs({}, { replace: true });
  }, []); // eslint-disable-line

  const cargar = useCallback(async () => {
    try {
      const hv = await api<HojaVida>(`/cv/${id}`);
      setH(hv);
      if (hv.onchainId) {
        setOc(await api<HojaOnchain>(`/onchain/hoja/${hv.onchainId}`));
        setHist(await api<any[]>(`/cv/${id}/historial`));
      }
      setAhora(Math.floor(Date.now() / 1000));
    } catch (e) { setError(mensajeError(e)); }
  }, [id]);
  useEffect(() => { cargar(); }, [cargar, version]);

  if (error) return <div className="aviso aviso-error">{error}</div>;
  if (!h) return <Vacio>Cargando…</Vacio>;

  const yo = usuario?.wallet?.toLowerCase() ?? "";
  const esPostulante = h.esDueno;
  const miAval = h.avales.find((a) => a.garante === yo);
  const esContratante = !!h.contratante && h.contratante === yo;
  const esParticipante = esPostulante || !!miAval;
  const idOn = h.onchainId ? BigInt(h.onchainId) : null;
  const p = config?.params ?? {};
  const estado = oc?.estado ?? h.estado;
  const integridadOnchain = oc ? oc.hashDocumento.toLowerCase() === h.hash.toLowerCase() : null;
  const avalesVigentes = h.avales.filter((a) => a.vigente).length;
  const tx = (tipo: string, fn: Parameters<typeof enviarTx>[1]) => enviarTx(tipo, fn, h.id);

  const vencido =
    (estado === "Contratada" && oc && ahora > oc.finEvaluacion) ||
    (estado === "EnEvaluacion" && oc && ahora > oc.finImpugnacion) ||
    (estado === "EnControversia" && oc && ahora > oc.finArbitraje) ||
    ((estado === "GarantiaDepositada" || estado === "PendienteAvales") && oc && ahora > oc.limiteCertificacion);

  return (
    <>
      <div className="topbar" style={{ marginBottom: 8 }}>
        <div>
          <div className="muted"><Link to={esPostulante ? "/hojas" : "/buscar"}>← Volver</Link></div>
          <h1>{h.datos.personal.nombres} {h.datos.personal.apellidos}</h1>
          <div className="muted">{h.datos.personal.profesion}{h.datos.personal.especialidad && ` · ${h.datos.personal.especialidad}`}{h.datos.personal.ciudad && ` · ${h.datos.personal.ciudad}`}</div>
        </div>
        <div style={{ textAlign: "right" }}>
          <Estado estado={estado} />
          <div className="muted" style={{ marginTop: 6 }}>{h.onchainId ? `ID on-chain #${h.onchainId} · v${h.version}` : "Aún no registrada en Ethereum"}</div>
        </div>
      </div>

      <div className="pasos" aria-label="Progreso de certificación">
        {["Registro", "Depósito X", "3 garantes", "3 avales"].map((t, i) => (
          <div key={t} className={`paso ${ORDEN.indexOf(estado) > i || ORDEN.indexOf(estado) === -1 ? "hecho" : ""}`} title={t} />
        ))}
      </div>

      <div className="grid-2" style={{ gridTemplateColumns: "minmax(0,1.3fr) minmax(0,1fr)" }}>
        <div>
          <Card titulo="Integridad del documento">
            <p>
              <Hash valor={h.hash} etiqueta="SHA-256" />{" "}
              {h.integridadOk ? <span className="badge badge-verde">Contenido íntegro</span> : <span className="badge badge-rojo">El contenido no coincide con su hash</span>}{" "}
              {integridadOnchain != null && (integridadOnchain
                ? <span className="badge badge-verde">Coincide con Ethereum</span>
                : <span className="badge badge-rojo">Distinto al registrado on-chain</span>)}
            </p>
            <p className="muted">El hash se calcula sobre el JSON canónico del CV; cualquier cambio produce un hash distinto.</p>
          </Card>

          <Card titulo="Hoja de vida">
            {h.datos.personal.resumen && <p style={{ fontFamily: "var(--f-titulo)", fontStyle: "italic", fontSize: "1.05rem" }}>{h.datos.personal.resumen}</p>}
            {h.contactoOculto
              ? <p className="muted">Contacto reservado: solo lo ven el titular, sus garantes, el contratante y el panel arbitral.</p>
              : (h.datos.personal.email || h.datos.personal.telefono) && <p className="mono">{h.datos.personal.email} {h.datos.personal.telefono && `· ${h.datos.personal.telefono}`}</p>}
            <h3>Formación académica</h3>
            <ul>{h.datos.formacion.map((f, i) => <li key={i}>{f.titulo} — {f.institucion} ({f.anio})</li>)}</ul>
            <h3>Experiencia laboral</h3>
            {h.datos.experiencia.length ? <ul>{h.datos.experiencia.map((x, i) => <li key={i}><b>{x.cargo}</b> en {x.empresa} · {x.anios} año(s){x.descripcion && <div className="muted">{x.descripcion}</div>}</li>)}</ul> : <p className="muted">Sin experiencia registrada</p>}
            <h3>Tecnologías y lenguajes</h3>
            <div className="chips">{[...h.datos.tecnologias, ...h.datos.lenguajes].map((t) => <span key={t} className="chip">{t}</span>)}</div>
            <h3>Habilidades y competencias</h3>
            <div className="chips">{h.datos.habilidades.map((t) => <span key={t} className="chip">{t}</span>)}</div>
            {h.datos.certificaciones.length > 0 && <><h3>Certificaciones</h3><ul>{h.datos.certificaciones.map((c, i) => <li key={i}>{c.nombre} — {c.emisor} ({c.anio})</li>)}</ul></>}
            {h.datos.documentos.length > 0 && <><h3>Documentos de respaldo</h3><ul>{h.datos.documentos.map((d, i) => <li key={i}>{d.nombre} <span className="mono muted">{corto(d.hash, 6)}</span></li>)}</ul></>}
            <h3>Pretensión salarial</h3>
            <p>{h.datos.pretensionSalarial.monto.toLocaleString("es-BO")} {h.datos.pretensionSalarial.moneda} / mes</p>
          </Card>

          <Card titulo={`Avales (${avalesVigentes}/3 vigentes)`}>
            {h.avales.length === 0 ? <Vacio>Aún no hay garantes invitados.</Vacio> : (
              <table className="tabla"><tbody>
                {h.avales.map((a) => (
                  <tr key={a.garante}>
                    <td><b>{a.nombres} {a.apellidos}</b><div className="mono muted">{corto(a.garante)}</div></td>
                    <td>
                      {a.vigente ? <div className="chips">{(a.competencias ?? []).map((c) => <span key={c} className="chip chip-ok">{c}</span>)}</div>
                        : a.certificado ? <span className="badge badge-gris">Aval de una versión anterior</span>
                        : <span className="badge badge-ambar">Pendiente de firma</span>}
                    </td>
                    <td>{BigInt(a.monto_wei) > 0n ? <span className="badge badge-verde">{eth(a.monto_wei)} ETH</span> : <span className="muted">sin depósito</span>}</td>
                  </tr>
                ))}
              </tbody></table>
            )}
          </Card>
        </div>

        <div>
          {oc && (
            <Card titulo="Garantía económica">
              <div className="grid-2">
                <div className="stat"><b>{eth(oc.deposito)} ETH</b><span>Depósito X del postulante</span></div>
                <div className="stat"><b>{eth(BigInt(oc.deposito) / 3n)} ETH</b><span>X/3 por garante</span></div>
                <div className="stat"><b>{eth(BigInt(oc.custodiaPostulante) + h.avales.reduce((s, a) => s + BigInt(a.monto_wei), 0n))} ETH</b><span>En custodia ahora</span></div>
                <div className="stat"><b>{eth(oc.bonoReservado)} ETH</b><span>Recompensa reservada{BigInt(oc.aporteBono ?? "0") > 0n && ` · ${eth(oc.aporteBono)} del contratante`}</span></div>
              </div>
              {oc.contratante !== ethers.ZeroAddress && (
                <p className="muted" style={{ marginTop: 10 }}>
                  Contratante {corto(oc.contratante)} · fin de evaluación {fecha(oc.finEvaluacion)}
                  {oc.resultado !== "Ninguno" && <> · resultado <b>{oc.resultado}</b></>}
                </p>
              )}
            </Card>
          )}

          {esPostulante && <PanelPostulante h={h} oc={oc} tx={tx} idOn={idOn} />}
          {miAval && idOn && <PanelGarante h={h} miAval={miAval} tx={tx} idOn={idOn} firmante={firmante} notificar={notificar} chainId={config!.chainId} contrato={config!.address} />}
          {!esParticipante && estado === "Certificada" && idOn && <PanelContratar tx={tx} idOn={idOn} params={p} deposito={BigInt(oc?.deposito ?? h.depositoWei)} />}
          {esContratante && estado === "Contratada" && idOn && <PanelEvaluar h={h} tx={tx} idOn={idOn} params={p} notificar={notificar} />}
          {esParticipante && estado === "EnEvaluacion" && idOn && oc && <PanelImpugnar h={h} oc={oc} tx={tx} idOn={idOn} params={p} notificar={notificar} />}
          {esArbitro && estado === "EnControversia" && idOn && oc && <PanelArbitro h={h} oc={oc} tx={tx} idOn={idOn} />}
          {!esArbitro && estado === "EnControversia" && idOn && <VotosPanel onchainId={h.onchainId!} />}

          {idOn && (estado === "Aprobada" || estado === "NoApta" || estado === "Fraudulenta" || vencido) && (
            <Card titulo="Liquidación">
              <p className="muted">Cualquier persona puede ejecutar la liquidación cuando se cumplen las condiciones; los fondos se acreditan al saldo de cada participante.</p>
              {(estado === "Aprobada" || estado === "NoApta") && <Boton onClick={() => tx("Liberar garantías", (c) => c.liberarGarantias(idOn))}>Liberar garantías</Boton>}
              {estado === "Fraudulenta" && <Boton variante="peligro" onClick={() => tx("Ejecutar penalización", (c) => c.ejecutarPenalizacion(idOn))}>Ejecutar penalización</Boton>}
              {vencido && <Boton variante="secundario" onClick={() => tx("Aplicar vencimiento", (c) => c.aplicarVencimiento(idOn))}>Aplicar regla de vencimiento</Boton>}
            </Card>
          )}

          <Card titulo="Historial en la blockchain">
            {hist.length === 0 ? <Vacio>Sin eventos indexados todavía.</Vacio> : (
              <ul className="timeline">
                {hist.map((e) => (
                  <li key={`${e.tx_hash}-${e.log_index}`}>
                    <b>{NOMBRE_EVENTO[e.nombre] ?? e.nombre}</b> <span className="muted">{describirEvento(e)}</span>
                    <div className="muted">bloque {e.block_number} · <span className="mono">{corto(e.tx_hash, 6)}</span></div>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>
    </>
  );
}

type Tx = (tipo: string, fn: (c: ethers.Contract) => Promise<ethers.ContractTransactionResponse>) => Promise<boolean>;

function PanelPostulante({ h, oc, tx, idOn }: { h: HojaVida; oc: HojaOnchain | null; tx: Tx; idOn: bigint | null }) {
  const { config, notificar } = useApp();
  const minimo = BigInt(config?.params.depositoMinimo ?? "0");
  const [x, setX] = useState(ethers.formatEther(minimo * 10n));
  const [ci, setCi] = useState("");
  const [anterior, setAnterior] = useState("");
  const [ciNuevo, setCiNuevo] = useState("");
  const estado = oc?.estado ?? h.estado;

  async function reemplazar() {
    try {
      const r = await api<{ garante: string; nombres: string; apellidos: string }>(`/cv/${h.id}/garantes`, { body: { ci: ciNuevo } });
      if (await tx(`Reemplazar garante por ${r.nombres}`, (c) => c.reemplazarGarante(idOn, ethers.getAddress(anterior), r.garante))) { setCiNuevo(""); setAnterior(""); }
    } catch (e) { notificar("error", mensajeError(e)); }
  }
  const editable = ["Borrador", "Registrada", "GarantiaDepositada", "PendienteAvales", "Certificada"].includes(estado);

  async function invitar() {
    try {
      const r = await api<{ garante: string; nombres: string; apellidos: string }>(`/cv/${h.id}/garantes`, { body: { ci } });
      if (await tx(`Invitar a ${r.nombres} ${r.apellidos}`, (c) => c.invitarGarante(idOn, r.garante))) setCi("");
    } catch (e) { notificar("error", mensajeError(e)); }
  }

  return (
    <Card titulo="Acciones del postulante">
      {estado === "Borrador" && (
        <>
          <p className="muted">Registra el hash SHA-256 de tu hoja de vida en Ethereum (RF04).</p>
          <Boton onClick={() => tx("Registrar hoja de vida", (c) => c.registrarHojaVida(h.hash))}>Registrar en la blockchain</Boton>
        </>
      )}
      {estado === "Registrada" && idOn && (
        <>
          <p className="muted">Deposita la garantía X para iniciar la certificación. Cada garante depositará X/3.</p>
          <div className="fila">
            <Campo etiqueta="Depósito X (ETH)" ayuda={`Mínimo ${ethers.formatEther(minimo)} ETH`}><input type="number" step="0.001" min={0} value={x} onChange={(e) => setX(e.target.value)} /></Campo>
            <Boton onClick={() => {
              let wei = ethers.parseEther(x || "0");
              wei -= wei % 3n; // múltiplo de 3 wei para que X/3 sea exacto
              return tx("Depositar garantía", (c) => c.depositarGarantia(idOn, { value: wei }));
            }}>Depositar</Boton>
          </div>
        </>
      )}
      {(estado === "Registrada" || estado === "GarantiaDepositada") && idOn && (oc?.numGarantes ?? 0) < 3 && (
        <>
          <h3>Invitar garante ({oc?.numGarantes ?? 0}/3)</h3>
          <div className="fila">
            <Campo etiqueta="CI del garante" ayuda="Debe haber ingresado con Ciudadanía Digital y vinculado su wallet"><input value={ci} onChange={(e) => setCi(e.target.value)} placeholder="5678912" /></Campo>
            <Boton disabled={!ci} onClick={invitar}>Invitar</Boton>
          </div>
        </>
      )}
      {estado === "PendienteAvales" && <p className="muted">Esperando que los tres garantes firmen su aval y depositen X/3.</p>}
      {["Registrada", "GarantiaDepositada", "PendienteAvales"].includes(estado) && idOn && h.avales.length > 0 && (
        <>
          <h3>Reemplazar a un garante</h3>
          <p className="muted">Si un garante no responde, cámbialo: recupera su depósito y el nuevo garante debe avalar desde cero.</p>
          <div className="fila">
            <Campo etiqueta="Garante a reemplazar">
              <select value={anterior} onChange={(e) => setAnterior(e.target.value)}>
                <option value="">— elegir —</option>
                {h.avales.map((a) => <option key={a.garante} value={a.garante}>{a.nombres ?? corto(a.garante)} {a.apellidos ?? ""}</option>)}
              </select>
            </Campo>
            <Campo etiqueta="CI del nuevo garante"><input value={ciNuevo} onChange={(e) => setCiNuevo(e.target.value)} /></Campo>
            <Boton variante="secundario" disabled={!anterior || !ciNuevo} onClick={reemplazar}>Reemplazar</Boton>
          </div>
        </>
      )}
      {estado === "Certificada" && <div className="aviso aviso-ok">Perfil certificado y visible para las empresas.</div>}

      {h.versionPendiente && idOn && editable && estado !== "Borrador" && (
        <div className="aviso" style={{ marginTop: 12 }}>
          Tienes la versión {h.versionPendiente.version} preparada.
          <Boton variante="secundario" onClick={() => tx(`Publicar versión ${h.versionPendiente!.version}`, (c) => c.actualizarHojaVida(idOn, h.versionPendiente!.hash))}>Publicar en la blockchain</Boton>
        </div>
      )}
      {editable && (
        <div className="fila" style={{ marginTop: 14 }}>
          <Link className="btn btn-secundario" to={`/hojas/${h.id}/editar`} style={{ textDecoration: "none" }}>Editar contenido</Link>
          {idOn && <Boton variante="fantasma" onClick={() => confirm("¿Cancelar la hoja de vida? Todos recuperarán su depósito.") && tx("Cancelar hoja de vida", (c) => c.cancelarHojaVida(idOn))}>Cancelar</Boton>}
        </div>
      )}
    </Card>
  );
}

function PanelGarante({ h, miAval, tx, idOn, firmante, notificar, chainId, contrato }: {
  h: HojaVida; miAval: HojaVida["avales"][number]; tx: Tx; idOn: bigint; firmante: () => Promise<ethers.JsonRpcSigner>;
  notificar: (t: "error", m: string) => void; chainId: number; contrato: string;
}) {
  const { version } = useApp();
  const opciones = [...new Set([...h.datos.habilidades, ...h.datos.tecnologias, ...h.datos.lenguajes])];
  const [sel, setSel] = useState<string[]>([]);
  const [aprob, setAprob] = useState<{ estado: string; competencias: string[]; link?: string; transaction_id?: string; mensaje?: string } | null>(null);
  const estado = h.estado;
  const firmadoVigente = miAval.certificado && miAval.version === h.version;
  const consultar = useCallback(() => api<typeof aprob>(`/aprobacion/estado/${h.id}`).then(setAprob).catch(() => setAprob(null)), [h.id]);
  useEffect(() => { consultar(); }, [consultar, h.version, version]);
  // Mientras está pendiente se consulta cada 5 s (la notificación del aprobador puede llegar después)
  useEffect(() => {
    if (aprob?.estado !== "pendiente") return;
    const t = setInterval(consultar, 5000);
    return () => clearInterval(t);
  }, [aprob?.estado, consultar]);
  const aprobada = aprob?.estado === "aprobada";

  /** Paso 1: aprobación del documento con la identidad digital (Ciudadanía Digital). */
  async function aprobar() {
    try {
      const r = await api<{ url: string }>("/aprobacion/solicitar", { body: { hojaVidaId: h.id, competencias: sel } });
      window.location.href = r.url;
    } catch (e) { notificar("error", mensajeError(e)); }
  }

  /** Paso 2: firma EIP-712 con la wallet de exactamente las competencias aprobadas. */
  async function certificar() {
    try {
      const lista = aprob!.competencias;
      const compHash = ethers.keccak256(ethers.toUtf8Bytes(lista.join("|")));
      const firma = await (await firmante()).signTypedData(
        { name: "HojasDeVida", version: "1", chainId, verifyingContract: contrato },
        { AvalCompetencias: [
          { name: "hojaId", type: "uint256" }, { name: "version", type: "uint32" },
          { name: "hashDocumento", type: "bytes32" }, { name: "competencias", type: "bytes32" }] },
        { hojaId: idOn, version: h.version, hashDocumento: h.hash, competencias: compHash });
      await api(`/cv/${h.id}/avales`, { body: { competencias: lista, firma } });
      await tx("Certificar competencias", (c) => c.certificarCompetencias(idOn, compHash, firma));
    } catch (e) { notificar("error", mensajeError(e)); }
  }

  return (
    <Card titulo="Tu aval como garante">
      {estado !== "PendienteAvales" && !firmadoVigente && <p className="muted">Podrás avalar cuando el postulante haya depositado su garantía y estén los tres garantes invitados.</p>}
      {estado === "PendienteAvales" && !firmadoVigente && (
        <ol className="lista-num">
          <li>
            <b>Elige y aprueba tu declaración</b> con Ciudadanía Digital (valor legal).
            {aprobada ? (
              <div className="aviso aviso-ok" style={{ marginTop: 8 }}>
                Aprobada: <div className="chips">{aprob!.competencias.map((c) => <span key={c} className="chip chip-ok">{c}</span>)}</div>
                {aprob!.transaction_id && <div className="mono muted" title="Registro de Orden Cronológico e Integridad de Datos">registro CD {aprob!.transaction_id.slice(0, 18)}…</div>}
                <Boton variante="fantasma" onClick={() => setAprob(null)}>Cambiar</Boton>
              </div>
            ) : aprob?.estado === "pendiente" ? (
              <div className="aviso" style={{ marginTop: 8 }}>
                Esperando tu decisión en Ciudadanía Digital…
                <div className="chips">{aprob.competencias.map((c) => <span key={c} className="chip">{c}</span>)}</div>
                {aprob.link && <a className="btn btn-cd" href={aprob.link}>Continuar en Ciudadanía Digital →</a>}
                <Boton variante="fantasma" onClick={() => setAprob(null)}>Empezar de nuevo</Boton>
              </div>
            ) : (
              <>
                {aprob?.estado === "rechazada" && <div className="aviso aviso-error">Rechazaste la última declaración. Puedes elegir otras competencias.</div>}
                {aprob?.estado === "error" && <div className="aviso aviso-error">Ciudadanía Digital no pudo registrar la aprobación ({aprob.mensaje}). Vuelve a solicitarla.</div>}
                <p className="muted">Marca solo lo que conoces de primera mano. Lo aprobado queda ligado a la versión {h.version} y a su hash.</p>
                {opciones.map((o) => (
                  <label key={o} className="check">
                    <input type="checkbox" checked={sel.includes(o)} onChange={(e) => setSel(e.target.checked ? [...sel, o] : sel.filter((x) => x !== o))} /> {o}
                  </label>
                ))}
                <Boton className="btn-cd" disabled={sel.length === 0} onClick={aprobar}>Aprobar con Ciudadanía Digital →</Boton>
              </>
            )}
          </li>
          <li>
            <b>Firma con tu wallet</b> (EIP-712) y registra el aval en el contrato.
            <div><Boton style={{ marginTop: 8 }} disabled={!aprobada} onClick={certificar}>Firmar y registrar aval</Boton></div>
          </li>
          <li><b>Deposita X/3</b> ({eth(BigInt(h.depositoWei) / 3n)} ETH) como garantía.</li>
        </ol>
      )}
      {estado === "PendienteAvales" && firmadoVigente && BigInt(miAval.monto_wei) === 0n && (
        <>
          <div className="aviso aviso-ok">Aval firmado. Falta tu depósito de garantía.</div>
          <Boton onClick={() => tx("Depositar aval", (c) => c.depositarAval(idOn, { value: BigInt(h.depositoWei) / 3n }))}>
            Depositar {eth(BigInt(h.depositoWei) / 3n)} ETH
          </Boton>
        </>
      )}
      {firmadoVigente && BigInt(miAval.monto_wei) > 0n && <div className="aviso aviso-ok">Tu aval y tu garantía de {eth(miAval.monto_wei)} ETH están registrados.</div>}
    </Card>
  );
}

function PanelContratar({ tx, idOn, params, deposito }: { tx: Tx; idOn: bigint; params: Record<string, string>; deposito: bigint }) {
  const min = Number(params.plazoEvaluacionMin ?? 60);
  const [minutos, setMinutos] = useState(String(Math.max(Math.ceil(min / 60), 5)));
  const [bono, setBono] = useState("0");
  const tarifa = BigInt(params.tarifaContratacion);
  const bps = BigInt(bono);
  // Igual que _bonoTotal en el contrato (misma aritmética entera)
  const total = (deposito * bps) / 10_000n + 3n * (((deposito / 3n) * bps) / 10_000n);
  const subsidio = total < tarifa ? total : tarifa; // el fondo subsidia como máximo la tarifa
  const aporte = total - subsidio;
  return (
    <Card titulo="Contratar a este profesional">
      <p className="muted">Se registra el inicio de la contratación y el periodo de evaluación (RF11). Tarifa: {eth(tarifa)} ETH (va al fondo de compensación).</p>
      <div className="fila">
        <Campo etiqueta="Periodo de evaluación (minutos)" ayuda={`Entre ${Math.ceil(min / 60)} y ${Math.floor(Number(params.plazoEvaluacionMax) / 60)} min`}>
          <input type="number" value={minutos} onChange={(e) => setMinutos(e.target.value)} />
        </Campo>
        <Campo etiqueta="Recompensa si es satisfactoria">
          <select value={bono} onChange={(e) => setBono(e.target.value)}>
            <option value="0">Sin recompensa</option><option value="2500">+25 % de cada depósito</option>
            <option value="5000">+50 % de cada depósito</option><option value="10000">Devolución del doble</option>
          </select>
        </Campo>
      </div>
      {total > 0n && (
        <div className="balanza" style={{ marginTop: 12 }}>
          <div><div className="mono muted">TÚ APORTAS</div><div className="cifra">{eth(aporte, 6)}<small>ETH</small></div></div>
          <div><div className="mono muted">EL FONDO SUBSIDIA (≤ TARIFA)</div><div className="cifra">{eth(subsidio, 6)}<small>ETH</small></div></div>
        </div>
      )}
      {total > 0n && <p className="muted" style={{ marginTop: 6 }}>Si el resultado no es satisfactorio, tu aporte se te devuelve íntegro. Regla anti-colusión: el fondo nunca paga recompensas mayores a la tarifa.</p>}
      <Boton style={{ marginTop: 10 }} onClick={() => tx("Contratar profesional", (c) => c.contratarProfesional(idOn, Number(minutos) * 60, Number(bono), { value: tarifa + aporte }))}>
        Contratar · pagar {eth(tarifa + aporte, 6)} ETH
      </Boton>
    </Card>
  );
}

async function crearEvidencia(descripcion: string, hojaVidaId: number, archivo?: File | null) {
  let archivoBase64: string | undefined;
  if (archivo) {
    const bytes = new Uint8Array(await archivo.arrayBuffer());
    let bin = "";
    bytes.forEach((b) => (bin += String.fromCharCode(b)));
    archivoBase64 = btoa(bin);
  }
  const r = await api<{ hash: string }>("/evidencias", { body: { descripcion, hojaVidaId, archivoNombre: archivo?.name, archivoBase64 } });
  return r.hash;
}

function PanelEvaluar({ h, tx, idOn, params, notificar }: { h: HojaVida; tx: Tx; idOn: bigint; params: Record<string, string>; notificar: (t: "error", m: string) => void }) {
  const [resultado, setResultado] = useState<keyof typeof RESULTADO_NUM>("Satisfactoria");
  const [desc, setDesc] = useState("");
  const [archivo, setArchivo] = useState<File | null>(null);
  async function evaluar() {
    try {
      const evidencia = desc.trim().length >= 5 ? await crearEvidencia(desc, h.id, archivo) : ethers.ZeroHash;
      const valor = resultado === "Fraude" ? BigInt(params.fianzaDenuncia) : 0n;
      await tx(`Evaluar: ${resultado}`, (c) => c.evaluarProfesional(idOn, RESULTADO_NUM[resultado], evidencia, { value: valor }));
    } catch (e) { notificar("error", mensajeError(e)); }
  }
  return (
    <Card titulo="Evaluar al profesional">
      <Campo etiqueta="Resultado">
        <select value={resultado} onChange={(e) => setResultado(e.target.value as any)}>
          <option value="Satisfactoria">Contratación satisfactoria</option>
          <option value="NoApta">No apto, sin fraude</option>
          <option value="Fraude">Denunciar competencias fraudulentas</option>
        </select>
      </Campo>
      {resultado === "NoApta" && <p className="muted">Los participantes tendrán un plazo para impugnar; si no lo hacen, se devuelven los depósitos.</p>}
      {resultado === "Fraude" && <div className="aviso">No decides tú: el árbitro resolverá. Debes adjuntar evidencia y depositar una fianza de {eth(params.fianzaDenuncia)} ETH que <b>perderás si la denuncia es falsa</b>.</div>}
      <div style={{ marginTop: 10 }}><Campo etiqueta={`Evidencia ${resultado === "Fraude" ? "(obligatoria)" : "(opcional)"}`}><textarea value={desc} onChange={(e) => setDesc(e.target.value)} placeholder="Describe el informe de evaluación…" /></Campo></div>
      <input type="file" aria-label="Archivo de evidencia" style={{ marginTop: 8 }} onChange={(e) => setArchivo(e.target.files?.[0] ?? null)} />
      <div className="fila" style={{ marginTop: 12 }}>
        <Boton disabled={resultado === "Fraude" && desc.trim().length < 5} variante={resultado === "Fraude" ? "peligro" : "primario"} onClick={evaluar}>Registrar evaluación</Boton>
        <Boton variante="fantasma" onClick={() => confirm("¿Cancelar la contratación? Se devuelven las garantías; la tarifa no.") && tx("Cancelar contratación", (c) => c.cancelarContratacion(idOn))}>Cancelar contratación</Boton>
      </div>
    </Card>
  );
}

function PanelImpugnar({ h, oc, tx, idOn, params, notificar }: { h: HojaVida; oc: HojaOnchain; tx: Tx; idOn: bigint; params: Record<string, string>; notificar: (t: "error", m: string) => void }) {
  const [desc, setDesc] = useState("");
  return (
    <Card titulo="Impugnar la evaluación">
      <p className="muted">El contratante declaró "No apto". Puedes impugnar hasta el {fecha(oc.finImpugnacion)} depositando una fianza de {eth(params.fianzaDenuncia)} ETH (se devuelve si el árbitro te da la razón).</p>
      <Campo etiqueta="Contraevidencia"><textarea value={desc} onChange={(e) => setDesc(e.target.value)} /></Campo>
      <Boton style={{ marginTop: 10 }} disabled={desc.trim().length < 5} onClick={async () => {
        try {
          const ev = await crearEvidencia(desc, h.id);
          await tx("Impugnar evaluación", (c) => c.impugnarEvaluacion(idOn, ev, { value: BigInt(params.fianzaDenuncia) }));
        } catch (e) { notificar("error", mensajeError(e)); }
      }}>Impugnar</Boton>
    </Card>
  );
}

/** Votos ya emitidos por el panel arbitral (proyección del evento VotoArbitral). */
function useVotos(onchainId: string) {
  const { version } = useApp();
  const [votos, setVotos] = useState<{ arbitro: string; veredicto: string; votos: number }[]>([]);
  useEffect(() => {
    api<any[]>("/controversias").then((l) => setVotos(l.find((c) => String(c.onchain_id) === String(onchainId))?.votos ?? [])).catch(() => {});
  }, [onchainId, version]);
  return votos;
}

function TablaVotos({ votos }: { votos: { arbitro: string; veredicto: string; votos: number }[] }) {
  const { config } = useApp();
  const panel = config?.params.arbitros ?? [];
  return (
    <div className="votos">
      {panel.map((a, i) => {
        const v = votos.find((x) => x.arbitro === a);
        return (
          <div key={a} className={`voto ${v ? "" : "vacio-voto"}`}>
            <b>Árbitro {i + 1}</b>{v ? v.veredicto : "sin votar"}<div className="mono muted">{corto(a)}</div>
          </div>
        );
      })}
    </div>
  );
}

function VotosPanel({ onchainId }: { onchainId: string }) {
  const { config } = useApp();
  const votos = useVotos(onchainId);
  return (
    <Card titulo="Panel arbitral">
      <p className="muted">Resuelve el panel de {config?.params.arbitros?.length ?? "—"} árbitros independientes: se necesitan {config?.params.quorum ?? 2} votos idénticos (veredicto y responsables).</p>
      <TablaVotos votos={votos} />
    </Card>
  );
}

function PanelArbitro({ h, oc, tx, idOn }: { h: HojaVida; oc: HojaOnchain; tx: Tx; idOn: bigint }) {
  const { cuenta, config } = useApp();
  const votos = useVotos(h.onchainId!);
  const yaVote = votos.some((v) => v.arbitro === cuenta?.toLowerCase());
  const [veredicto, setVeredicto] = useState<keyof typeof RESULTADO_NUM>("Satisfactoria");
  const [culpables, setCulpables] = useState([false, false, false, false]);
  const nombres = [`Postulante (${h.postulante.nombres})`, ...oc.garantes.map((g, i) => {
    const a = h.avales.find((x) => x.garante === g.toLowerCase());
    return `Garante ${i + 1} (${a?.nombres ?? corto(g)})`;
  })];
  return (
    <Card titulo="Voto del panel arbitral">
      <p className="muted">Quórum: {config?.params.quorum ?? 2} votos idénticos. Fin del plazo: {fecha(oc.finArbitraje)}. Revisa las evidencias en «Panel arbitral».</p>
      <TablaVotos votos={votos} />
      {yaVote ? <div className="aviso aviso-info" style={{ marginTop: 12 }}>Ya emitiste tu voto. Esperando al resto del panel.</div> : (
        <div style={{ marginTop: 14 }}>
          <Campo etiqueta="Veredicto">
            <select value={veredicto} onChange={(e) => setVeredicto(e.target.value as any)}>
              <option value="Satisfactoria">Sin fraude: evaluación favorable</option>
              <option value="NoApta">No apto, sin fraude</option>
              <option value="Fraude">Fraude demostrado</option>
            </select>
          </Campo>
          {veredicto === "Fraude" && (
            <div style={{ marginTop: 8 }}>
              <div className="muted">Responsables (pierden su depósito):</div>
              {nombres.map((n, i) => (
                <label key={i} className="check"><input type="checkbox" checked={culpables[i]} onChange={(e) => setCulpables(culpables.map((c, j) => (j === i ? e.target.checked : c)))} /> {n}</label>
              ))}
            </div>
          )}
          <Boton style={{ marginTop: 10 }} disabled={veredicto === "Fraude" && !culpables.some(Boolean)}
            onClick={() => tx(`Votar: ${veredicto}`, (c) => c.resolverControversia(idOn, RESULTADO_NUM[veredicto], veredicto === "Fraude" ? culpables : [false, false, false, false]))}>
            Emitir voto
          </Boton>
        </div>
      )}
    </Card>
  );
}
