import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api";
import { mensajeError, useApp } from "../app-context";
import { Boton, Campo, Card, Estado, Vacio } from "../ui";

const INICIAL = { q: "", profesion: "", tecnologia: "", competencia: "", experienciaMin: "", avalesMin: "", garantiaMinEth: "", certificacionesMin: "", contratacionesMin: "", soloCertificadas: "1", orden: "reputacion" };

export default function Buscar() {
  const { notificar } = useApp();
  const [f, setF] = useState(INICIAL);
  const [res, setRes] = useState<any[] | null>(null);

  async function buscar(filtros = f) {
    try {
      const qs = new URLSearchParams(Object.entries(filtros).filter(([, v]) => v !== ""));
      setRes(await api<any[]>(`/profesionales?${qs}`));
    } catch (e) { notificar("error", mensajeError(e)); }
  }
  useEffect(() => { buscar(); }, []); // eslint-disable-line

  const campo = (k: keyof typeof INICIAL, etiqueta: string, ph = "", tipo = "text") => (
    <Campo etiqueta={etiqueta}><input type={tipo} value={f[k]} placeholder={ph} onChange={(e) => setF({ ...f, [k]: e.target.value })} onKeyDown={(e) => e.key === "Enter" && buscar()} /></Campo>
  );

  return (
    <>
      <h1>Buscar profesionales</h1>
      <p className="muted" style={{ marginBottom: 20 }}>Perfiles con competencias avaladas por tres garantes y respaldo económico en Ethereum (RF10).</p>
      <Card>
        <div className="form-grid">
          {campo("q", "Texto libre", "nombre, empresa…")}
          {campo("profesion", "Profesión / especialidad", "Ingeniero")}
          {campo("tecnologia", "Tecnología o lenguaje", "Solidity")}
          {campo("competencia", "Competencia avalada", "APIs REST")}
          {campo("experienciaMin", "Años de experiencia mín.", "3", "number")}
          {campo("avalesMin", "Avales mínimos", "3", "number")}
          {campo("garantiaMinEth", "Garantía mínima (ETH)", "0.05", "number")}
          {campo("certificacionesMin", "Certificaciones mín.", "1", "number")}
          {campo("contratacionesMin", "Contrataciones previas mín.", "1", "number")}
          <Campo etiqueta="Ordenar por">
            <select value={f.orden} onChange={(e) => setF({ ...f, orden: e.target.value })}>
              <option value="reputacion">Reputación</option><option value="garantia">Garantía en custodia</option><option value="reciente">Más recientes</option>
            </select>
          </Campo>
          <Campo etiqueta="Estado">
            <select value={f.soloCertificadas} onChange={(e) => setF({ ...f, soloCertificadas: e.target.value })}>
              <option value="1">Solo certificadas (disponibles)</option><option value="0">Todas</option>
            </select>
          </Campo>
        </div>
        <div className="fila" style={{ marginTop: 12, justifyContent: "flex-end" }}>
          <Boton variante="fantasma" onClick={() => { setF(INICIAL); buscar(INICIAL); }}>Limpiar</Boton>
          <Boton onClick={() => buscar()}>Buscar</Boton>
        </div>
      </Card>

      {res && (res.length === 0 ? <Vacio>No hay profesionales que cumplan los filtros.</Vacio> : (
        <div className="grid-auto">
          {res.map((p) => (
            <Card key={p.id} titulo={<>{p.nombres} {p.apellidos}</>} acciones={<Estado estado={p.estado} />}>
              <p className="muted">{p.profesion}{p.especialidad && ` · ${p.especialidad}`}{p.ciudad && ` · ${p.ciudad}`}</p>
              <div className="reputacion" title="avales×15 + certificados Soulbound×20 + contrataciones×5 − penalizaciones">
                <span className="num">{p.reputacion}</span>
                <div className="medidor"><i style={{ width: `${p.reputacion}%` }} /></div>
                <span className="mono muted">REPUTACIÓN</span>
              </div>
              <div className="grid-3" style={{ margin: "10px 0" }}>
                <div className="stat"><b>{p.aniosExperiencia}</b><span>años exp.</span></div>
                <div className="stat"><b>{p.avales}/3</b><span>avales</span></div>
                <div className="stat"><b>{Number(p.garantiaEth).toLocaleString("es-BO", { maximumFractionDigits: 4 })}</b><span>ETH garantía</span></div>
              </div>
              <div className="chips" style={{ marginBottom: 8 }}>
                {p.competenciasAvaladas.map((c: string) => <span key={c} className="chip chip-ok">{c}</span>)}
                {[...p.tecnologias, ...p.lenguajes].slice(0, 6).map((t: string) => <span key={t} className="chip">{t}</span>)}
              </div>
              <p className="muted">{p.certificadosSbt > 0 && <b>{p.certificadosSbt} certificado(s) Soulbound · </b>}{p.penalizacionesGarantes > 0 && <span style={{ color: "var(--carmin)" }}>garantes con {p.penalizacionesGarantes} penalización(es) · </span>}{p.certificaciones} certificación(es) · {p.contrataciones} contratación(es) previas · {p.pretensionSalarial.monto.toLocaleString("es-BO")} {p.pretensionSalarial.moneda}/mes</p>
              <Link className="btn btn-secundario" to={`/hojas/${p.id}`} style={{ textDecoration: "none", marginTop: 8 }}>Ver perfil</Link>
            </Card>
          ))}
        </div>
      ))}
    </>
  );
}
