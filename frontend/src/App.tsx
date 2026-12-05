import { useEffect, useState } from "react";
import { NavLink, Navigate, Route, Routes, useLocation, useSearchParams } from "react-router-dom";
import { useApp } from "./app-context";
import { api } from "./api";
import { AvisoWallet, Boton, Toasts, corto } from "./ui";
import {
  IconoBalanza, IconoBuscar, IconoCalculo, IconoCampana, IconoDoc, IconoEscudo, IconoInicio, IconoLupaDoc,
  IconoMaletin, IconoTx, IconoUsuario, Sello,
} from "./iconos";
import Inicio from "./pages/Inicio";
import Perfil from "./pages/Perfil";
import MisHojas from "./pages/MisHojas";
import EditorCV from "./pages/EditorCV";
import DetalleCV from "./pages/DetalleCV";
import Invitaciones from "./pages/Invitaciones";
import Buscar from "./pages/Buscar";
import Contrataciones from "./pages/Contrataciones";
import Arbitraje from "./pages/Arbitraje";
import Transacciones from "./pages/Transacciones";
import Notificaciones from "./pages/Notificaciones";
import Verificador from "./pages/Verificador";
import Simulador from "./pages/Simulador";

/** Pulso de la red: último bloque de la cadena vs. último bloque indexado. */
function usePulso() {
  const [s, setS] = useState<{ bloqueCadena: number | null; bloqueIndexado: number | null } | null>(null);
  useEffect(() => {
    let vivo = true;
    const leer = () => api("/salud").then((r) => vivo && setS(r)).catch(() => vivo && setS(null));
    leer();
    const t = setInterval(leer, 4000);
    return () => { vivo = false; clearInterval(t); };
  }, []);
  return s;
}

const FOLIOS: Record<string, string> = {
  "/": "01", "/perfil": "02", "/notificaciones": "03", "/hojas": "04", "/invitaciones": "05", "/buscar": "06",
  "/contrataciones": "07", "/arbitraje": "08", "/verificar": "09", "/simulador": "10", "/transacciones": "11",
};

export default function App() {
  const { usuario, cargando, config, cuenta, redCorrecta, cuentaCorrecta, esArbitro, conectar, salir, version } = useApp();
  const [params] = useSearchParams();
  const { pathname } = useLocation();
  const [sinLeer, setSinLeer] = useState(0);
  const pulso = usePulso();

  useEffect(() => {
    if (!usuario) return;
    api<any[]>("/notificaciones").then((n) => setSinLeer(n.filter((x) => !x.leida).length)).catch(() => {});
  }, [usuario, version]);

  if (cargando) return <div className="vacio" style={{ margin: 40 }}>Abriendo el expediente…</div>;
  // Páginas públicas sin sesión: portada, verificador y simulador
  if (!usuario) {
    if (pathname === "/verificar" || pathname === "/simulador") {
      return (
        <div className="layout">
          <div className="principal" style={{ marginTop: 24 }}>
            <p className="muted"><a href="/">← Volver a la portada</a></p>
            {pathname === "/verificar" ? <Verificador /> : <Simulador />}
          </div>
          <Toasts />
        </div>
      );
    }
    return <><Inicio error={params.get("error")} /><Toasts /></>;
  }

  const pestana = (to: string, rol: string, icono: React.ReactNode, texto: string, extra?: React.ReactNode) => (
    <NavLink to={to} end={to === "/"} data-rol={rol} className={({ isActive }) => `nav-link${isActive ? " active" : ""}`}>
      {icono}{texto}{extra}
    </NavLink>
  );
  const raiz = "/" + (pathname.split("/")[1] ?? "");
  const atrasoIndexador = pulso?.bloqueCadena != null && pulso.bloqueIndexado != null ? pulso.bloqueCadena - pulso.bloqueIndexado : null;

  return (
    <div className="layout">
      <header className="membrete">
        <Sello className="sello-mini" centro="HV" />
        <div className="marca">
          <div className="titulo">Registro de Hojas de Vida <em>con fe pública</em></div>
          <small>
            <span className={`latido ${pulso?.bloqueCadena == null ? "caido" : ""}`} />
            {config?.network ?? "—"} · chain <b>{config?.chainId}</b> · bloque <b>#{pulso?.bloqueCadena ?? "—"}</b>
            {atrasoIndexador != null && <> · indexador {atrasoIndexador <= 1 ? "al día" : `${atrasoIndexador} bloques atrás`}</>}
            {" "}· contrato <b>{corto(config?.address)}</b>
          </small>
        </div>
        <div className="credencial">
          <div className="quien">
            <b>{usuario.nombres} {usuario.apellidos}</b>
            <span>CIUDADANÍA DIGITAL · CI {usuario.ci}{esArbitro ? " · ÁRBITRO" : ""}</span>
          </div>
          {cuenta ? (
            <span className="wallet-chip" title={cuenta}>
              <span className={`punto ${redCorrecta && (cuentaCorrecta || !usuario.wallet) ? "ok" : "mal"}`} />
              {corto(cuenta)}
            </span>
          ) : (
            <Boton variante="secundario" onClick={conectar}>Conectar MetaMask</Boton>
          )}
          <Boton variante="fantasma" onClick={salir}>Salir</Boton>
        </div>
      </header>

      <nav className="pestanas" aria-label="Secciones del expediente">
        {pestana("/", "publico", <IconoInicio />, "Portada")}
        {pestana("/perfil", "publico", <IconoUsuario />, "Identidad")}
        {pestana("/notificaciones", "publico", <IconoCampana />, "Buzón", sinLeer > 0 && <span className="nav-badge">{sinLeer}</span>)}
        {pestana("/hojas", "postulante", <IconoDoc />, "Mis hojas")}
        {pestana("/invitaciones", "garante", <IconoEscudo />, "Avales")}
        {pestana("/buscar", "empresa", <IconoBuscar />, "Buscar")}
        {pestana("/contrataciones", "empresa", <IconoMaletin />, "Contrataciones")}
        {pestana("/arbitraje", "auditoria", <IconoBalanza />, esArbitro ? "Panel arbitral" : "Controversias")}
        {pestana("/verificar", "auditoria", <IconoLupaDoc />, "Verificar")}
        {pestana("/simulador", "auditoria", <IconoCalculo />, "Simulador")}
        {pestana("/transacciones", "auditoria", <IconoTx />, "Transacciones")}
      </nav>

      <main className="principal">
        <div className="perforaciones" aria-hidden><i /><i /><i /></div>
        <div className="folio-num">FOLIO N.º {FOLIOS[raiz] ?? "—"}</div>
        <AvisoWallet />
        <Routes>
          <Route path="/" element={<Perfil resumen />} />
          <Route path="/perfil" element={<Perfil />} />
          <Route path="/notificaciones" element={<Notificaciones />} />
          <Route path="/hojas" element={<MisHojas />} />
          <Route path="/hojas/nueva" element={<EditorCV />} />
          <Route path="/hojas/:id/editar" element={<EditorCV />} />
          <Route path="/hojas/:id" element={<DetalleCV />} />
          <Route path="/invitaciones" element={<Invitaciones />} />
          <Route path="/buscar" element={<Buscar />} />
          <Route path="/contrataciones" element={<Contrataciones />} />
          <Route path="/arbitraje" element={<Arbitraje />} />
          <Route path="/verificar" element={<Verificador />} />
          <Route path="/simulador" element={<Simulador />} />
          <Route path="/transacciones" element={<Transacciones />} />
          <Route path="*" element={<Navigate to="/" />} />
        </Routes>
        <footer className="pie">
          <span>Datos personales: off-chain (PostgreSQL)</span>
          <span>Huellas y fondos: on-chain (Ethereum)</span>
          <span>RPC {config?.rpcActual ?? "—"}</span>
          <span>Entorno académico · sin Ether real</span>
        </footer>
      </main>
      <Toasts />
    </div>
  );
}
