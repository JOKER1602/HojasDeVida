import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api";
import { useApp } from "../app-context";
import { Card, Estado, Hash, Vacio, corto } from "../ui";

const RESULTADOS = ["Ninguno", "Satisfactoria", "No apta", "Fraude", "Sin evaluación"];

function Evidencia({ hash }: { hash: string }) {
  const [e, setE] = useState<any>(null);
  useEffect(() => { if (/^0x0+$/.test(hash)) return; api(`/evidencias/${hash}`).then(setE).catch(() => setE(null)); }, [hash]);
  if (/^0x0+$/.test(hash)) return <span className="muted">sin evidencia</span>;
  return (
    <div className="item-lista" style={{ marginTop: 6 }}>
      <Hash valor={hash} etiqueta="Evidencia" />
      {e ? <><p style={{ marginTop: 6 }}>{e.descripcion}</p><div className="muted">por {e.nombres} {e.apellidos}{e.archivo_nombre && ` · archivo: ${e.archivo_nombre}`}</div></>
        : <div className="muted">No disponible off-chain</div>}
    </div>
  );
}

export default function Arbitraje() {
  const { version, esArbitro, config } = useApp();
  const [lista, setLista] = useState<any[]>([]);
  useEffect(() => { api<any[]>("/controversias").then(setLista); }, [version]);
  return (
    <>
      <h1>{esArbitro ? "Panel arbitral" : "Controversias"}</h1>
      <p className="muted" style={{ marginBottom: 12 }}>Evaluaciones en plazo de impugnación y controversias pendientes de resolución (RF13).</p>
      {esArbitro
        ? <div className="aviso aviso-info">Eres <b>miembro del panel arbitral</b>: ves todas las controversias y votas desde el detalle de cada hoja de vida.</div>
        : <div className="aviso">Resuelve un panel de {config?.params.arbitros?.length ?? "—"} árbitros ({(config?.params.arbitros ?? []).map((a) => corto(a)).join(", ")}) con quórum de {config?.params.quorum ?? 2} votos idénticos. Aquí ves solo las controversias en las que participas.</div>}
      {lista.length === 0 ? <Vacio>No hay controversias abiertas.</Vacio> : lista.map((c) => (
        <Card key={c.id} titulo={<>{c.nombres} {c.apellidos} <span className="muted">· hoja #{c.id}</span></>} acciones={<><Estado estado={c.estado} /><Link className="btn btn-secundario" to={`/hojas/${c.id}`} style={{ textDecoration: "none" }}>Abrir</Link></>}>
          <p className="muted">Contratante: <span className="mono">{corto(c.contratante)}</span> · votos del panel: <b>{(c.votos ?? []).length}/{config?.params.arbitros?.length ?? 3}</b></p>
          {(c.votos ?? []).length > 0 && <div className="votos">{c.votos.map((v: any) => <div key={v.arbitro} className="voto"><b>{corto(v.arbitro)}</b>{v.veredicto}</div>)}</div>}
          {(c.eventos ?? []).map((e: any) => (
            <div key={e.tx} style={{ marginTop: 8 }}>
              <b>{e.nombre === "ProfesionalEvaluado" ? `Evaluación: ${RESULTADOS[Number(e.args.resultado)]}` : `Impugnación de ${corto(e.args.impugnador)}`}</b>
              <Evidencia hash={e.args.evidencia} />
            </div>
          ))}
        </Card>
      ))}
    </>
  );
}
