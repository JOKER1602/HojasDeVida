const base = { width: 18, height: 18, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round" as const, strokeLinejoin: "round" as const, "aria-hidden": true };
export const IconoInicio = () => <svg {...base}><path d="M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z" /></svg>;
export const IconoDoc = () => <svg {...base}><path d="M14 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8z" /><path d="M14 3v5h5M9 13h6M9 17h4" /></svg>;
export const IconoEscudo = () => <svg {...base}><path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z" /><path d="M9 12l2 2 4-4" /></svg>;
export const IconoBuscar = () => <svg {...base}><circle cx="11" cy="11" r="7" /><path d="M20 20l-3.5-3.5" /></svg>;
export const IconoMaletin = () => <svg {...base}><rect x="3" y="7" width="18" height="13" rx="2" /><path d="M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2M3 13h18" /></svg>;
export const IconoBalanza = () => <svg {...base}><path d="M12 3v18M7 21h10M5 7h14M5 7l-3 7a3 3 0 0 0 6 0zM19 7l-3 7a3 3 0 0 0 6 0z" /></svg>;
export const IconoTx = () => <svg {...base}><path d="M7 7h11l-3-3M17 17H6l3 3" /></svg>;
export const IconoUsuario = () => <svg {...base}><circle cx="12" cy="8" r="4" /><path d="M4 21a8 8 0 0 1 16 0" /></svg>;
export const IconoCampana = () => <svg {...base}><path d="M6 8a6 6 0 1 1 12 0c0 7 3 8 3 8H3s3-1 3-8M10 20a2 2 0 0 0 4 0" /></svg>;
export const IconoCandado = () => <svg {...base}><rect x="4" y="11" width="16" height="10" rx="2" /><path d="M8 11V7a4 4 0 0 1 8 0v4" /></svg>;
export const IconoCadena = () => <svg {...base}><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" /></svg>;
export const IconoLupaDoc = () => <svg {...base}><path d="M13 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h5" /><path d="M13 3v5h5v3" /><circle cx="16.5" cy="16.5" r="3.5" /><path d="M21 21l-2-2" /></svg>;
export const IconoCalculo = () => <svg {...base}><rect x="5" y="3" width="14" height="18" rx="1" /><path d="M8 7h8M8 12h2M14 12h2M8 16h2M14 16h2" /></svg>;

/** Sello notarial circular con texto en arco (identidad visual de la plataforma). */
export function Sello({ className, texto = "REGISTRO PÚBLICO · HOJAS DE VIDA · ETHEREUM · ", centro = "FE", color = "var(--carmin)" }:
  { className?: string; texto?: string; centro?: string; color?: string }) {
  const id = `arco-${centro}-${texto.length}`;
  return (
    <svg className={className} viewBox="0 0 200 200" role="img" aria-label="Sello de la plataforma">
      <defs><path id={id} d="M100,100 m-74,0 a74,74 0 1,1 148,0 a74,74 0 1,1 -148,0" /></defs>
      <g fill="none" stroke={color}>
        <circle cx="100" cy="100" r="96" strokeWidth="3" />
        <circle cx="100" cy="100" r="90" strokeWidth="1" />
        <circle cx="100" cy="100" r="58" strokeWidth="1.5" strokeDasharray="2 4" />
        <circle cx="100" cy="100" r="52" strokeWidth="2.5" />
      </g>
      <text fill={color} fontFamily="IBM Plex Mono, monospace" fontSize="13.5" fontWeight="600" letterSpacing="3.2">
        <textPath href={`#${id}`}>{texto.repeat(2).slice(0, 52)}</textPath>
      </text>
      <text x="100" y="114" textAnchor="middle" fill={color} fontFamily="Fraunces Variable, Georgia, serif" fontStyle="italic" fontWeight="700" fontSize="42">{centro}</text>
      <g fill={color}>{[0, 1, 2, 3, 4, 5, 6, 7].map((i) => <rect key={i} x="98" y="40" width="4" height="4" transform={`rotate(${i * 45} 100 100) rotate(45 100 42)`} />)}</g>
    </svg>
  );
}
