export type EstadoRecordatorio = "activo" | "pausado" | "cumplido" | "no_confirmado" | "borrado";
export type ModoInsistencia = "global" | "propia" | "off";

export type Recordatorio = {
  id: number;
  titulo: string;
  descripcion: string | null;
  fechaHora: string;
  rrule: string | null;
  proximaInstancia: string | null;
  avisosPreviosMin: number[];
  avisarEnHora: boolean;
  insistenciaModo: ModoInsistencia;
  insistenciaIntervaloMin: number | null;
  insistenciaTope: number | null;
  insistirPrevios: boolean | null;
  estado: EstadoRecordatorio;
  origen: "whatsapp" | "panel" | "foto" | "enlace";
  adjuntoId: number | null;
  chat: string | null;
  grupoNombre: string | null;
  creadoEn: string;
  actualizadoEn: string;
  repeticion: string | null;
  cuando: string;
  proxima: string;
  insistenciaEfectiva: { activa: boolean; intervalo: number; tope: number; previos: boolean };
  adjuntoUrl: string | null;
};

export type Ocurrencia = {
  id: number;
  recordatorioId: number;
  instancia: string;
  programadaPara: string;
  tipo: "principal" | "previo";
  minutosAntes: number;
  proximoEnvioEn: string | null;
  insiste: boolean;
  intervaloMin: number;
  tope: number;
  enviadaEn: string | null;
  ultimoEnvioEn: string | null;
  intentos: number;
  confirmadaEn: string | null;
  pospuestaHasta: string | null;
  estado: "pendiente" | "enviada" | "confirmada" | "no_confirmada" | "cancelada";
  atrasada: boolean;
};

export type RecordatorioDetalle = Recordatorio & { ocurrencias: Ocurrencia[] };

export type EstadoWa = "iniciando" | "conectando" | "esperando_qr" | "conectado" | "desconectado" | "sesion_cerrada";

export type InfoWhatsapp = {
  estado: EstadoWa;
  qr: string | null;
  numeroVinculado: string | null;
  numeroVinculadoTexto: string | null;
  desconectadoDesde: string | null;
  ultimoError: string | null;
  numeroAutorizado: string;
  numeroAutorizadoTexto: string;
  ultimoMensajeRecibido: string | null;
  alerta: boolean;
  minutosCaido: number;
};

/** Tu WhatsApp personal (el que lee el asistente). */
export type InfoPersonal = {
  estado: EstadoWa;
  qr: string | null;
  numeroVinculado: string | null;
  numeroVinculadoTexto: string | null;
  ultimoError: string | null;
  chats: number;
  mensajes: number;
  programados: { id: number; enviarEn: string; para: string; texto: string }[];
};

export type Plantillas = {
  confirmacion: string;
  aviso: string;
  previo: string;
  insistencia: string;
  atrasado: string;
  resumen: string;
};

export type Configuracion = {
  nombreUsuario: string;
  numeroAutorizado: string;
  zonaHoraria: string;
  horaDefecto: string;
  horaTarde: string;
  horaNoche: string;
  insistenciaActiva: boolean;
  insistenciaIntervaloMin: number;
  insistenciaTope: number;
  insistirPrevios: boolean;
  avisarEnHoraDefecto: boolean;
  silencioActivo: boolean;
  silencioDesde: string;
  silencioHasta: string;
  silencioDias: number[];
  botSilenciadoHasta: string | null;
  resumenActivo: boolean;
  resumenHora: string;
  resumenDias: number[];
  resumenIncluirPendientes: boolean;
  iaModelo: string;
  iaEsfuerzo: "low" | "medium" | "high";
  plantillas: Partial<Plantillas>;
  sesionDuracionDias: number;
  maxIntentosLogin: number;
  bloqueoMinutos: number;
  fotoMaxMb: number;
  limpiezaFotosActiva: boolean;
  limpiezaFotosDias: number;
  demoraMinMs: number;
  demoraMaxMs: number;
  alertaDesconexionMin: number;
  minutosAtrasado: number;
  audioModelo: string;
  audioMaxSegundos: number;
  usarEncuestas: boolean;
  suscripcionesDiasAviso: number;
  tarjetasDiasAviso: number;
  agenteTopeUsd: number;
  groqKeyPropia: boolean;
  groqKeyEntorno: boolean;
  apiKeyPropia: boolean;
  apiKeyEntorno: boolean;
  apiKeyDisponible: boolean;
  modelos: { id: string; nombre: string; entrada: number; salida: number }[];
  /** Donde se abre e instala el Bloc como app aparte. */
  urlBloc: string;
  esfuerzos: string[];
  plantillasDefecto: Plantillas;
};

export type Evento = { recordatorio: Recordatorio; cuando: string };

export type EstadoPanel = {
  whatsapp: InfoWhatsapp;
  configInicialPendiente: boolean;
  nombre: string;
  silenciadoHasta: string | null;
  hoy: Evento[];
  manana: Evento[];
  pendientes: { ocurrencia: Ocurrencia; recordatorio: Recordatorio }[];
  contadores: { activos: number; cumplidosSemana: number; noConfirmados: number };
  ia: {
    costoUsd: number;
    llamadas: number;
    tokensEntrada: number;
    tokensSalida: number;
    modelo: string;
    /** La IA no anda (sin crédito, la clave o Anthropic caído) y cuántos mensajes esperan. */
    falla: { motivo: "sin_credito" | "clave" | "caido"; desde: string; causa: string; guardados: number } | null;
    /** Saldo aproximado de la cuenta de Claude (null si nunca se cargó); dias: para cuántos alcanza (null si no gasta). */
    credito: { saldoUsd: number; porDiaUsd: number; dias: number | null } | null;
  };
};

export type Mensaje = {
  id: number;
  direccion: "entrante" | "saliente";
  texto: string | null;
  tipo: "texto" | "imagen" | "reaccion" | "audio" | "encuesta" | "voto" | "otro";
  intencionDetectada: string | null;
  recordatorioId: number | null;
  recordatorioTitulo: string | null;
  adjuntoUrl: string | null;
  chat: string | null;
  autor: string | null;
  creadoEn: string;
};

export type Grupo = { jid: string; nombre: string };

export type Log = { id: number; nivel: "info" | "aviso" | "error"; origen: string; mensaje: string; detalle: unknown; creadoEn: string };


export type Nota = {
  id: number;
  titulo: string;
  contenido: string;
  categoria: string;
  adjuntoId: number | null;
  adjuntoUrl: string | null;
  creadoEn: string;
  actualizadoEn: string;
};

export type FrecuenciaSuscripcion = "7dias" | "quincenal" | "mensual" | "anual";
export type Suscripcion = {
  id: number;
  nombre: string;
  url: string;
  fechaInicio: string | null;
  fechaVto: string;
  monto: number;
  moneda: "ARS" | "USD";
  frecuencia: FrecuenciaSuscripcion;
  observacion: string;
  /** Con qué tarjeta se paga; sinTarjeta: con otro medio. */
  tarjetaId: number | null;
  sinTarjeta: boolean;
  /** Si es general, es del negocio: en Pagos cuenta como "General · negocio". */
  negocio: boolean;
  /** Dónde va en Pagos: un lugar, repartida o general, y su categoría. */
  alcance: AlcancePago;
  lugarId: number | null;
  reparto: RepartoPago | null;
  categoria: string;
  /** Cómo figura en el resumen de la tarjeta (si no se parece al nombre). */
  comoFigura: string;
};
/** Dónde va algo en Pagos: un lugar, repartido o general (de negocio o personal). */
export type AlcanceDe = { alcance: AlcancePago; lugarId: number | null; tipo: TipoLugar | null; reparto: RepartoPago | null };
/** Una suscripción que figura en el resumen de una tarjeta, para revisar antes de pasarla a Pagos. */
export type SuscripcionDelResumen = AlcanceDe & {
  comoFigura: string;
  monto: number;
  moneda: "ARS" | "USD";
  fecha: string | null;
  /** La tuya que le corresponde; null: una nueva con ese nombre. */
  suscripcionId: number | null;
  nombre: string;
  categoria: string;
  incluir: boolean;
  /** Por qué no se va a tocar (la marcaste pagada a mano). */
  aviso: string | null;
};
/** Un pago de una vez que propone el chat de Pagos (se abre el formulario completado). */
export type SueltoChat = { nombre: string; lugarId: number | null; tipo: TipoLugar; categoria: string; monto: number; moneda: "ARS" | "USD"; fecha: string; nota: string; pagado: boolean; formaId: number | null };
/** Un cambio que propone el chat de Pagos, para confirmar con un botón. texto: qué hace. */
export type PropuestaChat = { texto: string } & (
  | { tipo: "pagar"; pagoId: number; monto: number | null; fecha: string; formaId: number | null; parcial: boolean; comprobante?: AdjuntoDe }
  /** El mes figuraba pagado y no era: queda solo con este pago. */
  | { tipo: "reemplazar"; pagoId: number; monto: number; fecha: string; formaId: number; comprobante?: AdjuntoDe }
  | { tipo: "monto"; pagoId: number; monto: number | null; vence: string | null; nota: string | null }
  | { tipo: "omitir"; pagoId: number }
  | { tipo: "concepto"; fijo: FijoPropuesto; desde: string }
  | { tipo: "suelto"; suelto: SueltoChat }
  | { tipo: "lePague"; personaId: number; monto: number; fecha: string; formaId: number }
  | ({ tipo: "revision" } & AdjuntoDe)
);
/** Un archivo adjuntado en un mensaje del chat de Pagos (indice: su lugar en el mensaje). */
export type AdjuntoDe = { mensajeId: number; indice: number };
/** Lo que se ve de un adjunto: conMini, si tiene miniatura (las fotos). */
export type AdjuntoChat = { nombre: string; mime: string; conMini: boolean };
/** Lo propuesto en una respuesta del chat de Pagos y si ya se hizo. */
export type PropuestaHecha = PropuestaChat & { hecha: boolean };
/** Un mensaje del chat de Pagos: pagos, los ids de los pagos que mostró (tarjetas); propuestas, lo que propuso; adjuntos, las fotos y PDF que mandaste. */
export type MensajeChatPagos = {
  id: number;
  direccion: "entrante" | "saliente";
  texto: string;
  creadoEn: string;
  pagos: number[];
  propuestas: PropuestaHecha[];
  adjuntos: AdjuntoChat[];
};
/** Lo que vuelve al preguntarle al chat de Pagos. items: los pagos de las tarjetas y de lo propuesto, como están ahora. */
export type RespuestaChatPagos = { id: number; respuesta: string; pagos: number[]; propuestas: PropuestaHecha[]; items: ItemPago[]; transcripcion?: string };

/** Lo que pasó a Pagos: cuántas y las que no se tocaron. */
export type PasadasAPagos = { pasadas: number; avisos: string[] };
/** Con qué tarjeta parece pagarse una suscripción (aparece en sus débitos). */
export type SugerenciaTarjeta = { tarjetaId: number; tarjeta: string; comoAparece: string };

export type CuotaTarjeta = {
  id: number;
  comercio: string;
  montoCuota: number;
  montoTotal: number;
  fechaCompra: string | null;
  cuotaTotal: number;
  /** La cuota que ya se cobró (avanza sola en cada cierre). */
  actual: number;
  restantes: number;
  finalizada: boolean;
  ultimoCierre: string;
};
export type LineaResumen = {
  tipo: "cuota" | "suscripcion" | "debito" | "compra" | "saldo";
  descripcion: string;
  detalle: string | null;
  monto: number;
  moneda: "ARS" | "USD";
  id: number | null;
};
/** Lo que se estima del próximo resumen (sin impuestos ni intereses). */
export type ProximoResumen = {
  cierre: string;
  vencimiento: string | null;
  lineas: LineaResumen[];
  totalArs: number;
  totalUsd: number;
  /** Cierre de un resumen que todavía no se importó. */
  sinImportar: string | null;
  /** Cierre del último resumen del que no se marcó cuánto se pagó. */
  faltaPago: string | null;
  pagado: number | null;
};
export type Tarjeta = {
  id: number;
  nombre: string;
  ultimos4: string;
  /** Es del negocio: en Pagos su resumen cuenta como "General · negocio". */
  negocio: boolean;
  cierre: string | null;
  vencimiento: string | null;
  limiteCompra: number;
  limiteCuotas: number;
  disponibleCompra: number;
  disponibleCuotas: number;
  saldo: number;
  pagoMinimo: number;
  usoLimite: number | null;
  proximoResumen: ProximoResumen;
  totalAdeudado: number;
  ultimoResumen: { cierre: string; vencimiento: string | null } | null;
  cantidadResumenes: number;
  cuotas: CuotaTarjeta[];
  finalizadas: CuotaTarjeta[];
  proyeccion: { mes: string; cuotas: number; libera: number; disponible: number; terminan: string[] }[];
  consumos: { id: number; nombre: string; periodo: string | null; monto: number; anterior: number | null; variacion: number | null }[];
};

export type Link = { id: number; concepto: string; url: string };

// ───────────── Pagos ─────────────

export type Moneda = "ARS" | "USD";
export type Totales = { ARS: number; USD: number };
export type TipoLugar = "negocio" | "personal";
export type EstadoPago = "pendiente" | "parcial" | "pagado" | "omitido";
export type FrecuenciaPago = "mensual" | "bimestral" | "trimestral" | "cuatrimestral" | "semestral" | "anual" | "unica";

export type LugarPago = { id: number; nombre: string; tipo: TipoLugar; orden: number; fijos?: number };

export type AlcancePago = "lugar" | "repartido" | "general";
export type RepartoPago = { lugarId: number; porcentaje: number | null }[];
/** Lo que le toca a cada lugar (uno solo, cada uno con su parte si es repartido, o "General"). */
export type PartePago = { lugarId: number | null; lugar: string; tipo: TipoLugar; porcentaje: number; monto: number; pagado: number };

export type ItemPago = {
  id: number;
  /** El mes al que corresponde (el gasto) y el mes en que se paga (el siguiente, si es a mes vencido). */
  periodo: string;
  mesPago: string;
  /** null: sin vencimiento. */
  vence: string | null;
  nombre: string;
  lugarId: number | null;
  alcance: AlcancePago;
  lugar: string;
  tipo: TipoLugar;
  partes: PartePago[];
  categoria: string;
  moneda: Moneda;
  estado: EstadoPago;
  monto: number;
  esperado: number;
  boleta: number | null;
  pagado: number;
  falta: number;
  pagos: { monto: number; fecha: string }[];
  vencido: boolean;
  /** Pagado: con qué se pagó. Sin pagar: la que aparece marcada al tocar «Pagado». */
  formaId: number | null;
  forma: string | null;
  pagadoEn: string | null;
  cuenta: string;
  /** La observación de este pago, y la del concepto o la suscripción (la de todos los meses). */
  nota: string;
  notaConcepto: string;
  origen: "fijo" | "suscripcion" | "tarjeta" | "suelto";
  fijoId: number | null;
  suscripcionId: number | null;
  /** Suscripción pagada con la tarjeta: de qué resumen se sacó. */
  extraido: { tarjetaId: number; tarjeta: string; cierre: string } | null;
  /** Resumen de una tarjeta: el total a pagar, lo que se le pagó y cuánto ya está en Suscripciones (monto y pagado no lo cuentan). */
  resumen: { total: number; pagado: number; enSuscripciones: number } | null;
  /** Tipo del comprobante (image/webp o application/pdf), o null si no tiene. */
  comprobante: string | null;
  /** Lo pagado la última vez antes de este mes (el mismo concepto, suscripción o tarjeta), para ver cuánto varió. */
  anterior: { periodo: string; monto: number } | null;
};

export type MesPagos = {
  periodo: string;
  /** Lo que corresponde al mes o lo que se paga en el mes. */
  por: PorMes;
  nombre: string;
  items: ItemPago[];
  totales: { total: Totales; pagado: Totales; falta: Totales; cantidad: number; pendientes: number; vencidos: number };
  alertas: string[];
  analisis: { texto: string; creadoEn: string } | null;
  lugares: LugarPago[];
  primerMes: string;
};

export type GrupoPagos = { nombre: string; total: Totales; pagado: Totales };
export type CortePagos = { total: Totales; pagado: Totales; porLugar: GrupoPagos[]; porCategoria: GrupoPagos[]; porTipo: GrupoPagos[]; porForma: GrupoPagos[] };
/** por: cada pago en el mes al que corresponde (el gasto) o en el que se paga. */
export type PorMes = "corresponde" | "pago";
export type ResumenPagos = { periodo: string; por: PorMes; meses: { periodo: string; total: Totales; pagado: Totales }[]; mes: CortePagos; anterior: CortePagos; anio: CortePagos & { desde: string } };

export type FijoPago = {
  id: number;
  alcance: AlcancePago;
  lugarId: number | null;
  tipo: TipoLugar | null;
  reparto: RepartoPago | null;
  nombre: string;
  categoria: string;
  monto: number;
  variable: boolean;
  moneda: Moneda;
  /** null: sin vencimiento. */
  dia: number | null;
  frecuencia: FrecuenciaPago;
  /** El primer mes al que corresponde. */
  desde: string;
  /** Cuándo se paga: 0 el mismo mes al que corresponde; 1 el mes siguiente (mes vencido). */
  desfase: number;
  /** Con qué se paga siempre; null: sin forma fija. */
  formaId: number | null;
  cuenta: string;
  avisoDias: number | null;
  nota: string;
  /** Lo que se estima por vez: el monto o, si es variable, lo último pagado. */
  estimado: number;
};

/** Un pago fijo como lo propone la IA: sin id; si es de un lugar que no existe, trae el lugar a crear. */
export type FijoPropuesto = Omit<FijoPago, "id" | "desde" | "estimado"> & {
  lugarNuevo?: { nombre: string; tipo: TipoLugar };
  /** Cómo figuraba en la imagen o el texto que leyó la IA (solo para comparar). */
  original?: string;
};
export type CampoFijo = "nombre" | "alcance" | "categoria" | "monto" | "variable" | "moneda" | "vence" | "pago" | "aviso" | "frecuencia" | "forma" | "cuenta" | "nota";
/** Lo que propone la IA contra la lista cargada: pagos nuevos, cambios (solo los campos que cambian) y los que se borran. */
/** totalImagen: el total general que figura en la imagen o el PDF (null si no hay). */
/**
 * Un monto de un mes (el mes al que corresponde): a un concepto que ya tenés, a uno nuevo de la misma carga (ref) o a un
 * pago puntual. antes: lo que tenía (null si es nuevo); pagadoCon y fechaPago: si ya está pagado.
 */
export type DestinoMonto = { fijoId: number } | { ref: string } | { itemId: number };
export type MontoPropuesto = DestinoMonto & DatosMonto;
type DatosMonto = {
  mes: string;
  monto: number;
  nombre: string;
  lugar: string;
  antes: number | null;
  pagado: boolean;
  pagadoCon: number | null;
  fechaPago: string | null;
  original?: string;
  /** La observación de ese pago de ese mes. */
  nota?: string;
};
/** Un pago de una sola vez (de un lugar o general). */
export type SueltoPropuesto = {
  alcance: "lugar" | "general";
  lugarId: number | null;
  tipo: TipoLugar | null;
  lugarNuevo?: { nombre: string; tipo: TipoLugar };
  nombre: string;
  categoria: string;
  monto: number;
  moneda: Moneda;
  fecha: string;
  pagadoCon: number | null;
  nota: string;
  original?: string;
};
/** Lo que armó la IA de Pagos para revisar. cargaId: la lectura (va con lo que aplicás, así queda en «Cargas con IA»). */
export type PropuestaPagos = {
  nuevos: (FijoPropuesto & { ref: string; desde: string })[];
  cambios: { id: number; despues: FijoPropuesto; campos: CampoFijo[] }[];
  borrar: number[];
  montos: MontoPropuesto[];
  sueltos: SueltoPropuesto[];
  totalImagen: number | null;
  mensaje: string;
  cargaId: number;
};

/** tercero: «Lo pagó: …» (otra persona lo pagó por vos; se crea sola con cada cuenta). */
export type TipoFormaPago = "transferencia" | "efectivo" | "debito_automatico" | "billetera" | "credito" | "debito" | "otro" | "tercero";
/** Con qué se paga. tarjetaId: la de una tarjeta de Tarjetas (aparece sola). Archivada: ya no se elige, pero el historial la nombra. */
export type FormaPago = { id: number; nombre: string; tipo: TipoFormaPago; orden: number; archivada: boolean; tarjetaId: number | null; personaId: number | null };
/** La cuenta con una persona que paga cosas por vos. saldo: lo que le debés (negativo, a favor). */
export type CuentaPersona = {
  id: number;
  nombre: string;
  formaId: number | null;
  saldoInicial: number;
  saldo: number;
  movimientos: (
    | { tipo: "pago"; fecha: string; monto: number; detalle: string; periodo: string; pagoId: number }
    | { tipo: "lePagaste"; id: number; fecha: string; monto: number; nota: string; forma: string | null }
  )[];
};
/** notasIa: lo que la IA de Pagos tiene que saber de tus negocios. */
/** Una categoría de tu lista: fijos, los pagos fijos que la usan; usos, también los de cada mes. */
export type CategoriaPago = { id: number; nombre: string; orden: number; fijos: number; usos: number };
/**
 * Buscar en Pagos: cada concepto (o suscripción, tarjeta o pago suelto) con lo encontrado, sus meses del más nuevo al
 * más viejo y sus números (lo pagado en total, el promedio, el último pago, cuánto varió en el año y lo pagado mes a mes).
 */
export type ConceptoBuscado = {
  clave: string;
  nombre: string;
  lugar: string;
  categoria: string;
  moneda: Moneda;
  totalPagado: number;
  promedio: number | null;
  ultimo: { periodo: string; monto: number } | null;
  enElAnio: { desde: string; variacion: number | null } | null;
  serie: { periodo: string; monto: number }[];
  meses: ItemPago[];
};
/** mas: cuántos conceptos más hay (afinando la búsqueda aparecen); anios: los años con algo encontrado. */
export type BusquedaPagos = { conceptos: ConceptoBuscado[]; mas: number; anios: string[] };
export type ConfigPagos = { lugares: LugarPago[]; fijos: FijoPago[]; formas: FormaPago[]; categorias: CategoriaPago[]; diasAviso: number; mensajes: boolean; notasIa: string };
/** Un renglón de lo que hizo una carga con IA. fijoId: el concepto (para abrirlo, si sigue estando). */
export type LineaCarga = { tipo: "nuevo" | "cambio" | "borrar" | "monto" | "suelto" | "lugar" | "categoria" | "queda"; nombre: string; detalle: string; fijoId?: number };
/**
 * Lo que aplicaste con la IA: lo que le pasaste y lo que hizo. reconstruida: se armó con lo que se creó junto (solo lo
 * que creó). parcial: se deshizo, pero quedó algo que cambiaste después (las líneas son lo que quedó).
 */
export type CargaIa = { id: number; tipo: "config" | "mes" | "general"; periodo: string | null; estado: "aplicada" | "parcial"; reconstruida: boolean; aplicadaEn: string; texto: string; archivo: string | null; lineas: LineaCarga[] };
/** Lo que va a pasar al deshacerla. */
export type PlanDeshacer = {
  borra: string[];
  /** Pagos que registraste después en lo que creó: quedan en el historial salvo que elijas borrarlos. */
  pagosDespues: { id: number; nombre: string }[];
  vuelve: string[];
  recrea: string[];
  montos: string[];
  quedan: { nombre: string; motivo: string; sigue: boolean }[];
  lugares: string[];
  categorias: string[];
  reconstruida: boolean;
};
/** Lo que aplicó una carga, para abrirlo en la revisión y corregirlo. propios: los conceptos que creó. */
export type CargaParaCorregir = {
  id: number;
  propios: number[];
  nuevos: (FijoPropuesto & { ref: string; desde: string })[];
  cambios: { antes: FijoPago; despues: FijoPropuesto }[];
  borrar: FijoPago[];
  montos: (DestinoMonto & Omit<DatosMonto, "pagadoCon" | "fechaPago"> & { pagadoCon?: number; fechaPago?: string })[];
  sueltos: (Omit<SueltoPropuesto, "pagadoCon"> & { pagadoCon?: number })[];
};

// ───────────── Documentos ─────────────
export type TipoArchivoDoc = "imagen" | "pdf" | "video" | "audio" | "otro";
export type ArchivoDoc = { id: number; nombre: string; mime: string; tipo: TipoArchivoDoc; bytes: number; ancho: number | null; alto: number | null; conMini: boolean };
export type EstadoVence = "vencido" | "pronto" | "al_dia";
export type DocumentoVista = {
  id: number;
  nombre: string;
  etiquetas: string[];
  anotacion: string;
  resumen: string;
  carpetaId: number | null;
  carpeta: string | null;
  /** El concepto de Pagos con el que está vinculado. */
  fijoId: number | null;
  fijo: string | null;
  vence: string | null;
  avisoDias: number;
  estadoVence: EstadoVence | null;
  diasParaVencer: number | null;
  leidoIa: boolean;
  archivos: ArchivoDoc[];
  bytes: number;
  creadoEn: string;
  actualizadoEn: string;
  borradoEn: string | null;
};
export type CarpetaDoc = { id: number; nombre: string; cantidad: number };
export type EspacioDocumentos = { bytes: number; archivos: number; documentos: number; discoLibre: number | null; discoTotal: number | null; alerta: boolean };
export type CatalogoDocumentos = {
  carpetas: CarpetaDoc[];
  sinCarpeta: number;
  etiquetas: { nombre: string; cantidad: number }[];
  conceptos: { id: number; nombre: string }[];
  espacio: EspacioDocumentos;
  archivoMaxBytes: number;
};
/** Lo que propone la IA al leer un documento (se revisa antes de guardar). */
export type PropuestaDocumento = { nombre: string; carpetaId: number | null; etiquetas: string[]; vence: string | null; resumen: string; fijoId: number | null };

// ── Libros ──
export type TemaLector = "sepia" | "crema" | "blanco" | "pizarra" | "noche";
export type PreferenciasLector = {
  tema: TemaLector;
  nocheAuto: boolean;
  nocheDesde: string;
  nocheHasta: string;
  brillo: number;
  letra: "literata" | "atkinson" | "dislexia";
  tamanoCelular: number;
  tamanoGrande: number;
  interlineado: number;
  margenes: "chicos" | "medios" | "grandes";
  justificado: boolean;
  doblePagina: boolean;
};
/** Un lugar del libro: sección (en PDF, la página desde 0), camino al texto, letra y fracción de la sección. */
export type PosicionLibro = { s: number; c?: string; o?: number; f: number; hasta?: { c: string; o: number } };
export type EstanteLibro = "por_leer" | "leyendo" | "leido";
export type ColorMarca = "amarillo" | "verde" | "azul" | "rosa";
export type Libro = {
  id: number;
  formato: "epub" | "pdf" | "txt";
  titulo: string;
  autor: string;
  nombre: string;
  bytes: number;
  conPortada: boolean;
  estante: EstanteLibro;
  posicion: PosicionLibro | null;
  progreso: number;
  abiertoEn: string | null;
  terminadoEn: string | null;
  creadoEn: string;
};
export type MarcaLibro = { id: number; tipo: "marcador" | "subrayado"; color: ColorMarca | null; posicion: PosicionLibro; progreso: number; cita: string; nota: string; creadoEn: string };
export type Biblioteca = { libros: Libro[]; preferencias: PreferenciasLector; maxBytes: number };
