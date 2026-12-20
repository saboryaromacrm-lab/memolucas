import { useEffect, useState } from "react";
import { BrowserRouter, Navigate, Route, Routes } from "react-router";
import { ProveedorEditor } from "./componentes/Editor";
import { Layout } from "./componentes/Layout";
import { Cargando, ProveedorAvisos } from "./componentes/ui";
import { ErrorApi, get } from "./lib/api";
import { esAppBloc } from "./lib/instalar";
import { fijarZona } from "./lib/fechas";
import { cerrarVivo } from "./lib/vivo";
import { Calculadoras } from "./paginas/Calculadoras";
import { Calendario } from "./paginas/Calendario";
import { Configuracion } from "./paginas/Configuracion";
import { Documentos } from "./paginas/Documentos";
import { Lector } from "./paginas/Lector";
import { Libros } from "./paginas/Libros";
import { Historial } from "./paginas/Historial";
import { Inicio } from "./paginas/Inicio";
import { Login } from "./paginas/Login";
import { Logs } from "./paginas/Logs";
import { Notas } from "./paginas/Notas";
import { Bloc } from "./paginas/Bloc";
import { Pagos } from "./paginas/Pagos";
import { Recordatorios } from "./paginas/Recordatorios";
import { Suscripciones } from "./paginas/Suscripciones";
import { Tarjetas } from "./paginas/Tarjetas";
import { WhatsApp } from "./paginas/WhatsApp";

/** Sin conexión no se puede preguntar si la sesión sigue: si este dispositivo tenía una, el panel se abre igual (así se
 *  leen los libros guardados en el dispositivo; lo demás necesita conexión). */
const RECORDADA = "memolucas-con-sesion";
function recordarSesion(si: boolean) {
  try {
    if (si) localStorage.setItem(RECORDADA, "1");
    else localStorage.removeItem(RECORDADA);
  } catch {
    /* sin almacenamiento */
  }
}
function sesionRecordada() {
  try {
    return localStorage.getItem(RECORDADA) === "1";
  } catch {
    return false;
  }
}

export function App() {
  const [sesion, setSesion] = useState<boolean | null>(null);

  useEffect(() => {
    get<{ autenticado: boolean }>("/api/auth/sesion")
      .then((r) => {
        recordarSesion(r.autenticado);
        setSesion(r.autenticado);
      })
      .catch((e) => setSesion(!(e instanceof ErrorApi) && sesionRecordada()));
    const vencida = () => {
      cerrarVivo();
      recordarSesion(false);
      setSesion(false);
    };
    window.addEventListener("sesion-vencida", vencida);
    return () => window.removeEventListener("sesion-vencida", vencida);
  }, []);

  useEffect(() => {
    if (sesion) get<{ zonaHoraria: string }>("/api/configuracion").then((c) => fijarZona(c.zonaHoraria)).catch(() => {});
  }, [sesion]);

  if (sesion === null) return <Cargando />;

  return (
    <ProveedorAvisos>
      {!sesion ? (
        <Login bloc={esAppBloc()} onIngreso={() => (recordarSesion(true), setSesion(true))} />
      ) : (
        <BrowserRouter>
          <ProveedorEditor>
            {/* En su propia dirección, el Bloc es una app aparte: solo las pestañas y el texto, sin el panel. */}
            <Routes>
              {/* El lector va a pantalla completa, sin el menú del panel. */}
              {!esAppBloc() && <Route path="/libros/:id" element={<Lector />} />}
              <Route path="*" element={esAppBloc() ? <Bloc comoApp /> : <Panel />} />
            </Routes>
          </ProveedorEditor>
        </BrowserRouter>
      )}
    </ProveedorAvisos>
  );
}

/** El panel: el menú y todas las secciones. */
function Panel() {
  return (
    <Layout>
      <Routes>
        <Route path="/" element={<Inicio />} />
        <Route path="/recordatorios" element={<Recordatorios />} />
        <Route path="/calendario" element={<Calendario />} />
        <Route path="/notas" element={<Notas />} />
        <Route path="/bloc" element={<Bloc />} />
        <Route path="/documentos" element={<Documentos />} />
        <Route path="/libros" element={<Libros />} />
        <Route path="/pagos" element={<Pagos />} />
        <Route path="/calculadoras" element={<Calculadoras />} />
        <Route path="/suscripciones" element={<Suscripciones />} />
        <Route path="/tarjetas" element={<Tarjetas />} />
        <Route path="/whatsapp" element={<WhatsApp />} />
        <Route path="/historial" element={<Historial />} />
        <Route path="/configuracion" element={<Configuracion />} />
        <Route path="/logs" element={<Logs />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Layout>
  );
}
