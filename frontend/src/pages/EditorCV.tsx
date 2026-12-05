import { useEffect, useState, type ReactNode } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { api, type DatosCV, type HojaVida } from "../api";
import { mensajeError, useApp } from "../app-context";
import { Boton, Campo, Card } from "../ui";

const vacio = (nombres: string, apellidos: string, email: string | null): DatosCV => ({
  personal: { nombres, apellidos, profesion: "", especialidad: "", ciudad: "", email: email ?? undefined, telefono: "", resumen: "" },
  formacion: [{ titulo: "", institucion: "", anio: new Date().getFullYear() }],
  experiencia: [],
  tecnologias: [], lenguajes: [], habilidades: [], certificaciones: [], documentos: [],
  pretensionSalarial: { monto: 0, moneda: "BOB" },
});

/** Campo de texto que se edita como lista separada por comas. */
function ListaTexto({ valor, onChange, placeholder }: { valor: string[]; onChange: (v: string[]) => void; placeholder?: string }) {
  const [txt, setTxt] = useState(valor.join(", "));
  useEffect(() => { if (txt.split(",").map((s) => s.trim()).filter(Boolean).join("|") !== valor.join("|")) setTxt(valor.join(", ")); }, [valor]); // eslint-disable-line
  return <input value={txt} placeholder={placeholder} onChange={(e) => { setTxt(e.target.value); onChange(e.target.value.split(",").map((s) => s.trim()).filter(Boolean)); }} />;
}

async function sha256Archivo(f: File) {
  const buf = await crypto.subtle.digest("SHA-256", await f.arrayBuffer());
  return "0x" + [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export default function EditorCV() {
  const { id } = useParams();
  const { usuario, notificar, refrescar } = useApp();
  const nav = useNavigate();
  const [d, setD] = useState<DatosCV>(() => vacio(usuario!.nombres, usuario!.apellidos, usuario!.email));
  const [estado, setEstado] = useState<string>("Borrador");

  useEffect(() => {
    if (!id) return;
    api<HojaVida>(`/cv/${id}`).then((h) => {
      setEstado(h.estado);
      setD({ ...vacio("", "", null), ...(h.versionPendiente?.datos ?? h.datos) });
    });
  }, [id]);

  const set = <K extends keyof DatosCV>(k: K, v: DatosCV[K]) => setD((x) => ({ ...x, [k]: v }));
  const setP = (k: keyof DatosCV["personal"], v: string) => setD((x) => ({ ...x, personal: { ...x.personal, [k]: v } }));
  function lista<T>(k: "formacion" | "experiencia" | "certificaciones", nuevo: T, render: (item: T, cambiar: (p: Partial<T>) => void) => ReactNode) {
    const items = d[k] as unknown as T[];
    return (
      <>
        {items.map((it, i) => (
          <div className="item-lista" key={i}>
            {render(it, (p) => set(k, items.map((x, j) => (j === i ? { ...x, ...p } : x)) as any))}
            <Boton variante="fantasma" onClick={() => set(k, items.filter((_, j) => j !== i) as any)}>Quitar</Boton>
          </div>
        ))}
        <Boton variante="secundario" onClick={() => set(k, [...items, nuevo] as any)}>Agregar</Boton>
      </>
    );
  }

  async function guardar() {
    try {
      const datos = { ...d, personal: { ...d.personal, email: d.personal.email || undefined, telefono: d.personal.telefono || undefined } };
      if (!id) {
        const r = await api<{ id: number }>("/cv", { body: { datos } });
        notificar("ok", "Hoja de vida guardada. Ahora regístrala en la blockchain.");
        refrescar();
        nav(`/hojas/${r.id}`);
      } else {
        const r = await api<{ requiereTx: boolean }>(`/cv/${id}`, { method: "PUT", body: { datos } });
        notificar("ok", r.requiereTx ? "Nueva versión preparada: publícala en la blockchain" : "Cambios guardados");
        refrescar();
        nav(`/hojas/${id}`);
      }
    } catch (e) {
      notificar("error", mensajeError(e));
    }
  }

  const n = (v: string) => (v === "" ? 0 : Number(v));
  return (
    <>
      <h1>{id ? "Editar hoja de vida" : "Nueva hoja de vida"}</h1>
      <p className="muted" style={{ marginBottom: 16 }}>
        Los datos personales se guardan fuera de la blockchain; en Ethereum solo se registra su hash SHA-256.
      </p>
      {id && estado !== "Borrador" && (
        <div className="aviso">Al publicar una nueva versión, <b>los avales actuales dejan de ser válidos</b> y los garantes deberán avalar de nuevo.</div>
      )}

      <Card titulo="Información personal">
        <div className="form-grid">
          <Campo etiqueta="Nombres"><input value={d.personal.nombres} onChange={(e) => setP("nombres", e.target.value)} /></Campo>
          <Campo etiqueta="Apellidos"><input value={d.personal.apellidos} onChange={(e) => setP("apellidos", e.target.value)} /></Campo>
          <Campo etiqueta="Profesión"><input value={d.personal.profesion} placeholder="Ingeniero de Sistemas" onChange={(e) => setP("profesion", e.target.value)} /></Campo>
          <Campo etiqueta="Especialidad"><input value={d.personal.especialidad ?? ""} placeholder="Desarrollo Blockchain" onChange={(e) => setP("especialidad", e.target.value)} /></Campo>
          <Campo etiqueta="Ciudad"><input value={d.personal.ciudad ?? ""} onChange={(e) => setP("ciudad", e.target.value)} /></Campo>
          <Campo etiqueta="Correo"><input type="email" value={d.personal.email ?? ""} onChange={(e) => setP("email", e.target.value)} /></Campo>
          <Campo etiqueta="Teléfono"><input value={d.personal.telefono ?? ""} onChange={(e) => setP("telefono", e.target.value)} /></Campo>
        </div>
        <div style={{ marginTop: 12 }}><Campo etiqueta="Resumen profesional"><textarea value={d.personal.resumen ?? ""} onChange={(e) => setP("resumen", e.target.value)} /></Campo></div>
      </Card>

      <div className="grid-2">
        <Card titulo="Formación académica">
          {lista("formacion", { titulo: "", institucion: "", anio: new Date().getFullYear() }, (f, c) => (
            <div className="form-grid">
              <Campo etiqueta="Título"><input value={f.titulo} onChange={(e) => c({ titulo: e.target.value })} /></Campo>
              <Campo etiqueta="Institución"><input value={f.institucion} onChange={(e) => c({ institucion: e.target.value })} /></Campo>
              <Campo etiqueta="Año"><input type="number" value={f.anio} onChange={(e) => c({ anio: n(e.target.value) })} /></Campo>
            </div>
          ))}
        </Card>
        <Card titulo="Experiencia laboral">
          {lista("experiencia", { empresa: "", cargo: "", anios: 1, descripcion: "" }, (x, c) => (
            <div className="form-grid">
              <Campo etiqueta="Empresa"><input value={x.empresa} onChange={(e) => c({ empresa: e.target.value })} /></Campo>
              <Campo etiqueta="Cargo"><input value={x.cargo} onChange={(e) => c({ cargo: e.target.value })} /></Campo>
              <Campo etiqueta="Años"><input type="number" step="0.5" value={x.anios} onChange={(e) => c({ anios: n(e.target.value) })} /></Campo>
            </div>
          ))}
        </Card>
      </div>

      <Card titulo="Conocimientos técnicos y competencias">
        <div className="form-grid">
          <Campo etiqueta="Tecnologías" ayuda="Separadas por comas"><ListaTexto valor={d.tecnologias} onChange={(v) => set("tecnologias", v)} placeholder="Solidity, Node.js, PostgreSQL" /></Campo>
          <Campo etiqueta="Lenguajes de programación" ayuda="Separados por comas"><ListaTexto valor={d.lenguajes} onChange={(v) => set("lenguajes", v)} placeholder="TypeScript, Go" /></Campo>
          <Campo etiqueta="Habilidades y competencias" ayuda="Los garantes elegirán cuáles respaldan"><ListaTexto valor={d.habilidades} onChange={(v) => set("habilidades", v)} placeholder="Contratos inteligentes, APIs REST" /></Campo>
        </div>
      </Card>

      <div className="grid-2">
        <Card titulo="Certificaciones">
          {lista("certificaciones", { nombre: "", emisor: "", anio: new Date().getFullYear() }, (x, c) => (
            <div className="form-grid">
              <Campo etiqueta="Nombre"><input value={x.nombre} onChange={(e) => c({ nombre: e.target.value })} /></Campo>
              <Campo etiqueta="Emisor"><input value={x.emisor} onChange={(e) => c({ emisor: e.target.value })} /></Campo>
              <Campo etiqueta="Año"><input type="number" value={x.anio} onChange={(e) => c({ anio: n(e.target.value) })} /></Campo>
            </div>
          ))}
        </Card>
        <Card titulo="Documentación de respaldo y pretensión salarial">
          <p className="muted">Se calcula el SHA-256 de cada archivo en tu navegador; el hash queda dentro del CV.</p>
          {d.documentos.map((doc, i) => (
            <div key={i} className="fila" style={{ marginBottom: 6 }}>
              <span>{doc.nombre}</span><span className="mono muted">{doc.hash.slice(0, 18)}…</span>
              <Boton variante="fantasma" onClick={() => set("documentos", d.documentos.filter((_, j) => j !== i))}>Quitar</Boton>
            </div>
          ))}
          <input type="file" aria-label="Agregar documento" onChange={async (e) => {
            const f = e.target.files?.[0];
            if (f) set("documentos", [...d.documentos, { nombre: f.name, hash: await sha256Archivo(f) }]);
            e.target.value = "";
          }} />
          <div className="fila" style={{ marginTop: 14 }}>
            <Campo etiqueta="Pretensión salarial (mensual)"><input type="number" value={d.pretensionSalarial.monto} onChange={(e) => set("pretensionSalarial", { ...d.pretensionSalarial, monto: n(e.target.value) })} /></Campo>
            <Campo etiqueta="Moneda"><select value={d.pretensionSalarial.moneda} onChange={(e) => set("pretensionSalarial", { ...d.pretensionSalarial, moneda: e.target.value as "BOB" | "USD" })}><option>BOB</option><option>USD</option></select></Campo>
          </div>
        </Card>
      </div>

      <div className="fila" style={{ justifyContent: "flex-end" }}>
        <Boton variante="fantasma" onClick={() => nav(-1)}>Cancelar</Boton>
        <Boton onClick={guardar}>{id ? "Guardar nueva versión" : "Guardar hoja de vida"}</Boton>
      </div>
    </>
  );
}
