import { useMemo, useState } from "react";
import { useApp } from "../app-context";
import { Campo, Card } from "../ui";

type Escenario = "satisfactoria" | "noapta" | "fraude" | "denunciaFalsa" | "vencimiento" | "controversia";

const ESCENARIOS: Record<Escenario, string> = {
  satisfactoria: "Contratación satisfactoria",
  noapta: "Evaluación «no apta» (sin fraude)",
  fraude: "Fraude demostrado (panel arbitral)",
  denunciaFalsa: "Denuncia de fraude falsa",
  vencimiento: "Vence el plazo sin evaluación",
  controversia: "Evaluación en controversia (aún sin resolver)",
};

const f = (n: number, d = 4) => n.toLocaleString("es-BO", { maximumFractionDigits: d });

/**
 * Simulador de garantías (sección 7 de la práctica): reproduce, sin enviar transacciones, cómo el contrato
 * distribuye la custodia 2X en cada desenlace. Usa los mismos parámetros que el contrato desplegado.
 */
export default function Simulador() {
  const { config } = useApp();
  const tarifa = config ? Number(config.params.tarifaContratacion) / 1e18 : 0.001;
  const fianza = config ? Number(config.params.fianzaDenuncia) / 1e18 : 0.005;
  const [X, setX] = useState(0.3);
  const [bps, setBps] = useState(0);
  const [esc, setEsc] = useState<Escenario>("satisfactoria");
  const [culp, setCulp] = useState([true, true, false, false]);

  const r = useMemo(() => {
    const aval = X / 3;
    const bono = (X * bps) / 10_000 + 3 * ((aval * bps) / 10_000);
    // Regla anti-colusión: el fondo subsidia como máximo la tarifa que acaba de ingresar; el resto lo aporta el contratante.
    const subsidio = Math.min(bono, tarifa);
    const aporte = bono - subsidio;

    // neto = lo que cada uno recibe al final − lo que puso
    const neto = { postulante: 0, g: [0, 0, 0], contratante: -(tarifa + aporte), fondo: tarifa };
    let pagaBono = false;
    let bloqueado = 0;
    switch (esc) {
      case "satisfactoria": pagaBono = true; break;
      case "denunciaFalsa": pagaBono = true; neto.contratante -= fianza; neto.fondo += fianza; break;
      case "noapta": case "vencimiento": break;
      case "controversia": // nada se liquida: la custodia, la recompensa y la fianza quedan bloqueadas
        bloqueado = 2 * X + bono + fianza;
        neto.postulante -= X; neto.g = neto.g.map((v) => v - aval); neto.contratante -= fianza;
        break;
      case "fraude":
        if (culp[0]) { neto.postulante -= X; neto.fondo += X; }
        culp.slice(1).forEach((c, i) => { if (c) { neto.g[i] -= aval; neto.fondo += aval; } });
        break;
    }
    if (pagaBono) {
      neto.postulante += (X * bps) / 10_000;
      neto.g = neto.g.map((v) => v + (aval * bps) / 10_000);
      neto.fondo -= subsidio;
    } else if (esc !== "controversia") {
      neto.contratante += aporte; // el aporte vuelve al contratante; el subsidio, al fondo
    }
    const penalizado = esc === "fraude" ? (culp[0] ? X : 0) + culp.slice(1).filter(Boolean).length * aval : 0;
    return { aval, bono, subsidio, aporte, neto, penalizado, bloqueado, custodia: 2 * X };
  }, [X, bps, esc, culp, tarifa, fianza]);

  const filas: [string, number, string][] = [
    ["Postulante", r.neto.postulante, "var(--magenta)"],
    ["Garante 1", r.neto.g[0], "var(--turquesa)"], ["Garante 2", r.neto.g[1], "var(--turquesa)"], ["Garante 3", r.neto.g[2], "var(--turquesa)"],
    ["Contratante", r.neto.contratante, "var(--mostaza)"], ["Fondo de compensación", r.neto.fondo, "var(--azul)"],
    ...(r.bloqueado > 0 ? [["Fondos bloqueados en el contrato", r.bloqueado, "var(--tinta-3)"] as [string, number, string]] : []),
  ];

  return (
    <>
      <h1>Simulador de garantías</h1>
      <p className="muted">Mueve los parámetros y mira, céntimo a céntimo, qué haría el contrato con la custodia. No se envía ninguna transacción.</p>

      <div className="grid-2">
        <Card titulo="Parámetros">
          <div className="form-grid">
            <Campo etiqueta={`Depósito del postulante X = ${f(X)} ETH`}>
              <input type="range" min={0.003} max={1} step={0.003} value={X} onChange={(e) => setX(Number(e.target.value))} />
            </Campo>
            <Campo etiqueta={`Recompensa = ${bps / 100}% de cada depósito`} ayuda="100 % = «devolución del doble».">
              <input type="range" min={0} max={10_000} step={500} value={bps} onChange={(e) => setBps(Number(e.target.value))} />
            </Campo>
            <Campo etiqueta="Desenlace">
              <select value={esc} onChange={(e) => setEsc(e.target.value as Escenario)}>
                {Object.entries(ESCENARIOS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </Campo>
          </div>
          {esc === "fraude" && (
            <div style={{ marginTop: 14 }}>
              <h3>Responsables según el panel</h3>
              <div className="fila">
                {["Postulante", "Garante 1", "Garante 2", "Garante 3"].map((n, i) => (
                  <label key={n} className="check"><input type="checkbox" checked={culp[i]} onChange={(e) => setCulp(culp.map((c, j) => (j === i ? e.target.checked : c)))} /> {n}</label>
                ))}
              </div>
            </div>
          )}
          <p className="muted" style={{ marginTop: 12 }}>Tarifa de contratación {f(tarifa)} ETH · fianza de denuncia {f(fianza)} ETH (valores del contrato desplegado).</p>
        </Card>

        <Card titulo="Custodia en el contrato">
          <div className="cifra">{f(r.custodia)}<small>ETH = 2X</small></div>
          <div className="barra-apilada" aria-hidden>
            <span style={{ flexGrow: X, background: "var(--magenta)" }}>X postulante</span>
            {[0, 1, 2].map((i) => <span key={i} style={{ flexGrow: r.aval, background: "var(--turquesa)" }}>X/3</span>)}
            {r.bono > 0 && <span style={{ flexGrow: r.bono, background: "var(--mostaza)", color: "var(--tinta)" }}>recompensa</span>}
          </div>
          <div className="leyenda">
            <span><i style={{ background: "var(--magenta)" }} />Postulante {f(X)}</span>
            <span><i style={{ background: "var(--turquesa)" }} />Garantes 3 × {f(r.aval)}</span>
            {r.bono > 0 && <span><i style={{ background: "var(--mostaza)" }} />Recompensa reservada {f(r.bono)}</span>}
          </div>
          {r.bono > 0 && (
            <div className="balanza" style={{ marginTop: 14 }}>
              <div><div className="mono muted">APORTA EL CONTRATANTE</div><div className="cifra">{f(r.aporte)}</div></div>
              <div><div className="mono muted">SUBSIDIA EL FONDO (≤ TARIFA)</div><div className="cifra">{f(r.subsidio)}</div></div>
            </div>
          )}
        </Card>
      </div>

      <Card titulo={<>Resultado neto · <i style={{ fontWeight: 400 }}>{ESCENARIOS[esc]}</i></>}>
        <table className="tabla">
          <thead><tr><th>Participante</th><th style={{ textAlign: "right" }}>Neto (ETH)</th><th style={{ width: "45%" }}></th></tr></thead>
          <tbody>
            {filas.map(([n, v, c]) => {
              const max = Math.max(...filas.map(([, x]) => Math.abs(x)), 1e-9);
              return (
                <tr key={n}>
                  <td>{n}</td>
                  <td className="mono" style={{ textAlign: "right", color: v < -1e-12 ? "var(--carmin)" : v > 1e-12 ? "var(--verde)" : undefined }}>
                    {v > 1e-12 ? "+" : ""}{f(v, 6)}
                  </td>
                  <td>
                    <div style={{ display: "flex", justifyContent: v < 0 ? "flex-end" : "flex-start", width: "50%", marginLeft: v < 0 ? 0 : "50%" }}>
                      <span style={{ display: "block", height: 12, width: `${(Math.abs(v) / max) * 100}%`, background: c, border: Math.abs(v) > 1e-12 ? "1px solid var(--tinta)" : "none" }} />
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <p className="muted" style={{ marginTop: 12 }}>
          {esc === "fraude" && `Se penalizan ${f(r.penalizado)} ETH que pasan al fondo de compensación. El contratante recupera su fianza, pero no recibe los fondos penalizados (evita incentivar denuncias).`}
          {esc === "denunciaFalsa" && "El contratante pierde la fianza (va al fondo, no al acusado) y la recompensa se paga igual."}
          {(esc === "noapta" || esc === "vencimiento") && "Sin fraude, toda la custodia vuelve íntegra a sus dueños; el aporte del contratante también. Solo la tarifa queda en el fondo."}
          {esc === "controversia" && "Mientras el panel arbitral no alcance quórum, nadie puede retirar: la custodia queda bloqueada. Si vence el plazo de arbitraje, se aplica la devolución automática."}
          {esc === "satisfactoria" && "Todos recuperan su depósito más la recompensa; el profesional recibe además un certificado Soulbound."}
        </p>
      </Card>
    </>
  );
}
