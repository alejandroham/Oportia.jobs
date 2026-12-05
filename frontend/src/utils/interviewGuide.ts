/**
 * 1.6.19: guía para preparar una entrevista (sin IA). Reúne las notas que pidió la persona
 * (respuestas modelo, pretensiones de renta, "hacer el gancho", logística, alertas) y algunas ideas extra.
 * Opi practica lo mismo en el chat; esta guía queda para leer antes de la entrevista.
 */

export interface GuideItem {
  title: string;
  text: string;
}

export interface GuideSection {
  id: string;
  title: string;
  items: GuideItem[];
}

export const INTERVIEW_GUIDE: GuideSection[] = [
  {
    id: 'respuestas',
    title: 'Respuestas modelo a las preguntas clave',
    items: [
      { title: 'Háblame de ti', text: 'Fórmula presente – pasado – futuro en 90 segundos: qué haces hoy, qué experiencia te trajo hasta aquí y por qué este cargo es tu siguiente paso. Nada de vida personal ni de leer el CV.' },
      { title: '¿Por qué este cargo y esta empresa?', text: 'Nombra algo concreto de la empresa (un producto, un proyecto, su misión) y conéctalo con lo que tú sabes hacer.' },
      { title: 'Cuéntame un logro', text: 'Método STAR: situación, tarea, acción (lo que hiciste tú) y resultado con un número: tiempo ahorrado, ventas, pacientes, errores que bajaron.' },
      { title: 'Tu mayor debilidad', text: 'Una real pero manejable, y lo que ya haces para mejorarla. Evita "soy perfeccionista".' },
      { title: '¿Cómo te ves en 1, 2 o 5 años?', text: 'En 1 año dominando el cargo; en 2 aportando más allá de tus tareas; en 5 creciendo dentro del área. Muestra que piensas quedarte.' },
      { title: '¿Qué esperas de nosotros? ¿Y de ti?', text: 'De ellos: aprendizaje, un buen equipo y claridad en los objetivos. De ti: aportar desde el primer mes, cumplir y seguir aprendiendo.' }
    ]
  },
  {
    id: 'renta',
    title: 'Pretensiones de renta (Chile)',
    items: [
      { title: 'Habla en líquido', text: 'En Chile se conversa el sueldo líquido (lo que llega a tu cuenta). Si te hablan en bruto, pide que lo pasen a líquido para comparar.' },
      { title: 'Da un rango, no un número', text: 'Investiga el mercado (avisos del mismo cargo, conocidos del área) y arma tres cifras: mínimo con el que aceptas, ideal y techo. Di un rango que parta cerca de tu ideal: "Entre $X y $Y líquidos, conversable según beneficios".' },
      { title: 'Pregunta qué incluye', text: 'Gratificación legal (¿mensual o anual?), bonos, colación y movilización, seguro complementario y horario real. Dos ofertas con el mismo sueldo pueden valer muy distinto.' },
      { title: 'Tipo de contrato', text: 'Plazo fijo, indefinido u honorarios cambian tus derechos y tu sueldo líquido. Pregúntalo antes de aceptar.' }
    ]
  },
  {
    id: 'gancho',
    title: 'Hacer el gancho',
    items: [
      { title: 'Lee el aviso como un diagnóstico', text: 'Los requisitos dicen qué les duele. Prepara un ejemplo tuyo para cada dolor y úsalos como guion: "Vi que buscan…, en mi trabajo anterior…".' },
      { title: 'Conexión', text: 'Usa el nombre de quien te entrevista, busca un punto en común y cuenta historias cortas: cada respuesta en 1 a 2 minutos.' },
      { title: 'Preguntas inteligentes para el final', text: '¿Qué sería lo más urgente en los primeros 30 días? ¿Qué distingue a quien destaca en este cargo? ¿Cuál es el mayor desafío del área? Con su respuesta, conecta otra vez con tu experiencia.' },
      { title: 'Cierre memorable', text: 'Lo último se recuerda más: agradece y resume en una frase por qué eres buena opción para ese desafío.' },
      { title: 'Seguimiento', text: 'Dentro de 24 horas, un mensaje corto de agradecimiento que retome algo que conversaron.' }
    ]
  },
  {
    id: 'quien',
    title: 'Según quién te entrevista',
    items: [
      { title: 'Reclutador o psicólogo', text: 'Evalúa actitud, motivación y coherencia. Sé claro, ordenado y consistente con tu CV.' },
      { title: 'Jefatura directa', text: 'Quiere saber si resuelves su problema. Habla de casos concretos, herramientas y resultados.' },
      { title: 'Gerencia', text: 'Mira el panorama: cómo aportas al negocio, tu proyección y tu criterio.' }
    ]
  },
  {
    id: 'logistica',
    title: 'Logística y vestimenta',
    items: [
      { title: 'Presencial', text: 'Llega a la zona 15 a 20 minutos antes y entra 5 a 10 minutos antes. Lleva tu CV impreso y el celular en silencio.' },
      { title: 'Online', text: 'Prueba cámara, micrófono y conexión 30 minutos antes. Ten un plan B (datos del celular), cierra pestañas y deja tu CV a mano en pantalla.' },
      { title: 'Vestimenta', text: 'Un nivel más formal que el día a día de la empresa. En cámara evita rayas finas y estampados que parpadean.' },
      { title: 'Lenguaje corporal', text: 'Los primeros 10 segundos cuentan: saludo firme, mirada a la cámara o a los ojos, escucha activa y manos tranquilas.' }
    ]
  },
  {
    id: 'alertas',
    title: 'Señales de alerta y mentalidad',
    items: [
      { title: 'Ojo con', text: 'Respuestas evasivas sobre el cargo, desorden en el proceso, renta o contrato vagos, horario real distinto al publicado.' },
      { title: 'Preguntas que no corresponden', text: 'Si te preguntan por embarazo, hijos, religión o estado civil, puedes redirigir con calma a tu experiencia: no influyen en tu capacidad para el cargo.' },
      { title: 'Es una conversación entre adultos', text: 'Tú también evalúas a la empresa. Duerme bien, come antes y llega con tus 3 historias STAR repasadas.' }
    ]
  },
  {
    id: 'extra',
    title: 'Ideas extra para practicar',
    items: [
      { title: '3 historias STAR reutilizables', text: 'Un logro, un problema resuelto y un conflicto con un compañero o cliente. Sirven para la mayoría de las preguntas.' },
      { title: 'Practica en voz alta con tiempo', text: 'Grábate o usa un cronómetro: "Háblame de ti" en 90 segundos y el resto en menos de 2 minutos.' },
      { title: 'Si es tu primer empleo', text: 'Usa práctica profesional, proyectos de estudio, voluntariado o trabajos de temporada como tus historias.' },
      { title: 'Cuando no sabes algo', text: 'Haz una pausa, dilo con honestidad y explica cómo lo averiguarías. Es mejor que inventar.' }
    ]
  }
];

/** Línea sobre la renta de ESTA oferta, para la sección de pretensiones. */
export function salaryNote(salaryRange: string | null | undefined): string {
  const salary = (salaryRange || '').trim();
  return salary
    ? `Esta oferta publica: ${salary}. Úsalo como referencia para tu rango.`
    : 'Esta oferta no publica renta: llega con tu rango investigado.';
}
