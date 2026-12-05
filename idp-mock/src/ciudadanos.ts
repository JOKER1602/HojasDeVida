// Ciudadanos de prueba del proveedor simulado. Contraseña para todos: 123456
export interface Ciudadano {
  sub: string;
  documento_identidad: { tipo_documento: "CI"; numero_documento: string; complemento?: string };
  nombre: { nombres: string; primer_apellido: string; segundo_apellido: string };
  fecha_nacimiento: string;
  email: string;
  celular: string;
  rol_demo: string; // solo para la pantalla de login de la demo
}

const c = (
  sub: string, ci: string, nombres: string, ap1: string, ap2: string,
  nac: string, email: string, cel: string, rol: string
): Ciudadano => ({
  sub,
  documento_identidad: { tipo_documento: "CI", numero_documento: ci },
  nombre: { nombres, primer_apellido: ap1, segundo_apellido: ap2 },
  fecha_nacimiento: nac,
  email,
  celular: cel,
  rol_demo: rol,
});

export const CIUDADANOS: Ciudadano[] = [
  c("cd-0001", "4567891", "Juan Carlos", "Mamani", "Quispe", "1996-04-12", "juan.mamani@example.bo", "70000001", "Postulante"),
  c("cd-0002", "5678912", "María Elena", "Choque", "Flores", "1990-08-23", "maria.choque@example.bo", "70000002", "Garante 1"),
  c("cd-0003", "6789123", "Luis Fernando", "Gutiérrez", "Rojas", "1988-01-30", "luis.gutierrez@example.bo", "70000003", "Garante 2"),
  c("cd-0004", "7891234", "Ana Lucía", "Vargas", "Peña", "1992-11-05", "ana.vargas@example.bo", "70000004", "Garante 3"),
  c("cd-0005", "8912345", "Roberto", "Fernández", "Aguilar", "1980-06-17", "rrhh@techbolivia.example.bo", "70000005", "Contratante (empresa)"),
  c("cd-0006", "9123456", "Patricia", "Salazar", "Mendoza", "1975-03-09", "arbitro@example.bo", "70000006", "Árbitro 1 (panel)"),
  c("cd-0007", "3456789", "Diego", "Torrez", "Limachi", "1998-09-21", "diego.torrez@example.bo", "70000007", "Usuario extra"),
  c("cd-0008", "1234567", "Gonzalo", "Ríos", "Calle", "1970-12-02", "arbitro2@example.bo", "70000008", "Árbitro 2 (panel)"),
  c("cd-0009", "2345678", "Carmen", "Ticona", "Huanca", "1978-07-14", "arbitro3@example.bo", "70000009", "Árbitro 3 (panel)"),
];

export const PASSWORD_DEMO = "123456";
