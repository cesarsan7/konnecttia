/**
 * Manual del equipo de Konnecttia dentro de /interno: guías paso a paso para configurar clientes y
 * enlaces de trabajo. Es contenido estático (sin API). Solo describe lo comprobado en la documentación
 * del proveedor, en el propio panel o en el repositorio; lo que no se pudo comprobar va marcado en el
 * «aviso» del paso.
 *
 * Las capturas viven en `public/interno-guias/<guía>/<archivo>`. Este repositorio es público:
 * **ninguna captura ni enlace puede enseñar teléfonos, identificadores de número o de proyecto,
 * claves ni secretos** (taparlos antes de subirla). Un paso sin `imagen` enseña un hueco con lo que
 * hay que capturar.
 */

export type GuideImage = {
  /** Ruta bajo `public/interno-guias/`, p. ej. «sandbox-whatsapp/02-codigo.png». */
  readonly archivo: string;
  readonly alt: string;
};

export type GuideStep = {
  readonly titulo: string;
  /** Qué hacer, en 1 a 3 frases. */
  readonly texto: string;
  /** Detalles que conviene tener a mano (se enseñan como lista). */
  readonly detalles?: readonly string[];
  /** Qué hay que capturar para este paso (se enseña mientras no haya `imagen`). */
  readonly captura: string;
  readonly imagen?: GuideImage;
  /** Algo que sale mal con frecuencia o que no se pudo comprobar. */
  readonly aviso?: string;
};

export type GuidePart = {
  readonly id: string;
  readonly titulo: string;
  /** Cuándo se hace esta parte. */
  readonly cuando: string;
  readonly pasos: readonly GuideStep[];
};

export type Guide = {
  readonly id: string;
  readonly titulo: string;
  readonly resumen: string;
  /** Qué hace y qué NO hace (regla de documentación del proyecto). */
  readonly sirvePara: readonly string[];
  readonly noHace: readonly string[];
  readonly partes: readonly GuidePart[];
  readonly problemas: readonly { readonly sintoma: string; readonly causa: string }[];
  readonly actualizada: string;
};

export type LinkItem = {
  readonly titulo: string;
  readonly url: string;
  readonly nota?: string;
};

export type LinkGroup = {
  readonly id: string;
  readonly titulo: string;
  readonly enlaces: readonly LinkItem[];
};

/** Entrada del índice de /interno/guias: la página de enlaces o una guía. */
export type GuideIndexEntry = {
  readonly id: string;
  readonly titulo: string;
  readonly resumen: string;
  readonly tipo: "guia" | "enlaces";
};

/**
 * Enlaces de trabajo. Sin identificadores de proyecto (Kapso, Supabase…): el repositorio es público;
 * cada persona entra en su proyecto desde la portada del servicio.
 */
export const INTERNO_LINKS: readonly LinkGroup[] = [
  {
    id: "produccion",
    titulo: "Producción",
    enlaces: [
      {
        titulo: "Panel interno de Konnecttia",
        url: "https://app.konnecttia.com/interno",
        nota: "Restaurantes, canal de WhatsApp y estas guías.",
      },
      {
        titulo: "Panel del restaurante (Arepa's Factory)",
        url: "https://app.konnecttia.com/panel/arepas-factory",
        nota: "Entra con la cuenta del restaurante.",
      },
      {
        titulo: "n8n de producción",
        url: "https://n8n.konnecttia.com",
        nota: "El agente de WhatsApp. Entrada de Kapso: /webhook/kapso-entrada.",
      },
    ],
  },
  {
    id: "staging",
    titulo: "Staging (pruebas)",
    enlaces: [
      {
        titulo: "Panel interno (staging)",
        url: "https://app.staging.konnecttia.com/interno",
      },
      {
        titulo: "Panel del restaurante (staging)",
        url: "https://app.staging.konnecttia.com/panel",
      },
      {
        titulo: "n8n de staging",
        url: "https://n8n.staging.konnecttia.com",
        nota: "Entrada de Kapso: /webhook/kapso-entrada.",
      },
    ],
  },
  {
    id: "servicios",
    titulo: "Servidor y servicios",
    enlaces: [
      {
        titulo: "EasyPanel (servidor de la UE)",
        url: "https://eu.konnecttia.com",
        nota: "Proyectos prod y staging: API, panel, n8n y base de datos.",
      },
      {
        titulo: "Kapso (WhatsApp)",
        url: "https://app.kapso.ai",
        nota: "Phone numbers: número de pruebas, sesiones y webhooks.",
      },
      {
        titulo: "Supabase (cuentas de acceso)",
        url: "https://supabase.com/dashboard",
      },
      {
        titulo: "Scaleway (copias de seguridad)",
        url: "https://console.scaleway.com/organization/overview",
      },
      {
        titulo: "Arsys (dominio y DNS)",
        url: "https://www.arsys.net/",
      },
      {
        titulo: "GitHub (código y documentación técnica)",
        url: "https://github.com/cesarsan7/konnecttia",
      },
    ],
  },
];

const WEBHOOK_STAGING = "https://n8n.staging.konnecttia.com/webhook/kapso-entrada";
const WEBHOOK_PROD = "https://n8n.konnecttia.com/webhook/kapso-entrada";

export const INTERNO_GUIDES: readonly Guide[] = [
  {
    id: "sandbox-whatsapp",
    titulo: "Agente de WhatsApp con el número de pruebas",
    resumen:
      "Cómo enseñar a un cliente, en su local y en unos minutos, un restaurante pidiendo por WhatsApp sin conectar un número real. Usa el número de pruebas («Sandbox») de Kapso. Sirve igual en producción y en staging: solo cambia la dirección del webhook.",
    sirvePara: [
      "Una visita comercial: el cliente aún no tiene el agente y quieres que vea cómo pide un cliente por WhatsApp.",
      "Probar el agente de un restaurante nuevo antes de conectar su número real.",
      "Enseñar el pedido llegando al panel del restaurante de demostración.",
    ],
    noHace: [
      "No recibe pedidos de clientes reales: el número de pruebas solo habla con los teléfonos registrados en una sesión.",
      "No envía plantillas: solo texto y mensajes con botones.",
      "No sirve de número definitivo de un cliente: cuando contrate, se conecta su número (guía del número del cliente).",
    ],
    partes: [
      {
        id: "una-vez",
        titulo: "Preparación (una vez por entorno)",
        cuando:
          "Antes de la primera demostración, en el despacho y no delante del cliente. Se hace una vez para staging y otra para producción.",
        pasos: [
          {
            titulo: "Ten un restaurante de demostración",
            texto:
              "Usa un restaurante propio de Konnecttia con carta de ejemplo, no el de un cliente real: los pedidos de prueba aparecen en su tablero y en sus estadísticas.",
            detalles: [
              "Si no existe, créalo desde Nuevo restaurante.",
              "Comprueba que está abierto en su horario: el agente no toma pedidos con el local cerrado.",
            ],
            captura: "Restaurantes → detalle del restaurante de demostración con la carta cargada.",
          },
          {
            titulo: "Crea el webhook del número de pruebas en Kapso",
            texto:
              "En Kapso, abre Phone numbers → «Sandbox WhatsApp» → pestaña Webhooks → «Add webhook». Pega la dirección del entorno, marca los eventos «Message received» y «Message sent» y crea el webhook.",
            detalles: [
              `Staging: ${WEBHOOK_STAGING}`,
              `Producción: ${WEBHOOK_PROD}`,
              "Deja marcado el agrupado de mensajes seguidos (5 segundos): junta en uno lo que el cliente escribe de corrido.",
              "Kapso avisa de que los números de pruebas solo admiten sus propios webhooks de eventos; es lo que usamos.",
            ],
            captura: "",
            imagen: {
              archivo: "sandbox-whatsapp/01-webhook-nuevo.png",
              alt: "Ventana «Add webhook» de Kapso con la dirección del webhook y los eventos Message received y Message sent marcados.",
            },
          },
          {
            titulo: "Copia el secreto del webhook",
            texto:
              "En la lista de webhooks, abre el menú «···» del webhook y elige «Show secret» o «Copy secret». Pásaselo a quien administra el servidor para que lo añada a «KAPSO_WEBHOOK_SECRET» en el n8n de ese entorno.",
            detalles: [
              "Si el entorno ya tiene otro secreto, se añaden separados por comas: cada webhook trae el suyo.",
              "El secreto no se pega en chats, correos ni en el repositorio.",
              "El mismo menú tiene «Send test event» para probar el webhook.",
            ],
            captura: "",
            imagen: {
              archivo: "sandbox-whatsapp/02-webhook-secreto.png",
              alt: "Menú «···» del webhook con las opciones Send test event, Show secret, Copy secret, Edit y Delete.",
            },
            aviso: "Sin el secreto en n8n, el flujo rechaza los mensajes y el agente no contesta.",
          },
          {
            titulo: "Comprueba que el flujo de entrada está publicado",
            texto:
              "En el n8n del entorno, «[Canal] Entrada Kapso» debe figurar como «Published». Es la puerta de entrada de todos los mensajes.",
            captura: "",
            imagen: {
              archivo: "sandbox-whatsapp/03-n8n-flujo-publicado.png",
              alt: "Flujo «[Canal] Entrada Kapso» de n8n con el estado Published.",
            },
          },
          {
            titulo: "Usa un entorno a la vez",
            texto:
              "El número de pruebas es el mismo para staging y producción. Si los dos webhooks están activos, los dos n8n reciben cada mensaje. Deja activo el del entorno que vas a usar y pausa el otro con su interruptor.",
            detalles: [
              "En /interno, el canal del número de pruebas debe estar activo en un solo entorno. Si lo estuviera en los dos, contestarían los dos.",
            ],
            captura: "",
            aviso:
              "Es lo que se deduce de cómo funciona el sistema, aún no probado con los dos entornos a la vez: confírmalo la primera vez.",
          },
        ],
      },
      {
        id: "cada-demo",
        titulo: "Cada demostración (10 minutos)",
        cuando:
          "Antes de la visita o delante del cliente. Lleva el móvil con el que vas a escribir.",
        pasos: [
          {
            titulo: "Abre las sesiones del número de pruebas",
            texto:
              "En Kapso: Phone numbers (1) → fila «Sandbox WhatsApp» (2) → pestaña Sessions → «Add session» (3).",
            detalles: [
              "Las sesiones son los teléfonos que pueden escribir al número de pruebas: solo ellos reciben respuesta.",
            ],
            captura: "",
            imagen: {
              archivo: "sandbox-whatsapp/04-numeros-sesiones.png",
              alt: "Pantalla Phone numbers de Kapso con el panel del Sandbox abierto: menú Phone numbers (1), fila Sandbox WhatsApp (2) y botón Add session (3).",
            },
          },
          {
            titulo: "Registra el teléfono desde el que vas a escribir",
            texto:
              "En «Start testing session» escribe el número de WhatsApp desde el que vas a escribir, con prefijo internacional, y pulsa «Create». Con ese teléfono hablarás con el agente del restaurante.",
            detalles: [
              "Puede ser tu móvil o el del cliente si quiere probar él mismo.",
              "Un número ya activo en otro proyecto de Kapso se puede reclamar: la sesión nueva queda activa y la anterior deja de valer.",
            ],
            captura: "",
            imagen: {
              archivo: "sandbox-whatsapp/05-sesion-nueva.png",
              alt: "Ventana «Start testing session» de Kapso con el campo WhatsApp Phone Number.",
            },
          },
          {
            titulo: "Activa la sesión con el código",
            texto:
              "Kapso muestra un código de 6 caracteres. Envíalo tal cual por WhatsApp al número de pruebas, desde el teléfono que registraste, y espera la confirmación.",
            detalles: [
              "El código distingue mayúsculas de minúsculas y caduca a los 15 minutos: si pasa el tiempo, crea una sesión nueva.",
            ],
            captura:
              "Kapso con el código de la sesión y el chat de WhatsApp con la confirmación (tapar números).",
            aviso: "Si no llega la confirmación, repasa el código, el número y la hora.",
          },
          {
            titulo: "Comprueba que la sesión está activa",
            texto: "En la pestaña Sessions, el teléfono debe aparecer como «Active».",
            captura: "",
            imagen: {
              archivo: "sandbox-whatsapp/06-sesiones.png",
              alt: "Pestaña Sessions del Sandbox con las sesiones en estado Active.",
            },
          },
          {
            titulo: "Copia el identificador del número de pruebas",
            texto:
              "En la fila «Sandbox WhatsApp» de Phone numbers, la columna «Phone number ID» es el identificador que pide /interno. El número de pruebas también se ve ahí.",
            detalles: [
              "El identificador no es el teléfono: es un código largo.",
              "No lo pegues en chats públicos ni en el repositorio.",
            ],
            captura: "",
            imagen: {
              archivo: "sandbox-whatsapp/07-id-sandbox.png",
              alt: "Lista de Phone numbers de Kapso con la fila Sandbox WhatsApp y las columnas Phone number ID y WABA ID (valores tapados).",
            },
          },
          {
            titulo: "Conecta el número de pruebas al restaurante de demostración",
            texto:
              "En /interno, abre el restaurante de demostración → «Canal de WhatsApp». Rellena el número, el identificador y el modo «Sandbox (pruebas)», y pulsa «Activar WhatsApp».",
            detalles: ["El número de pruebas solo puede estar en un restaurante a la vez."],
            captura:
              "/interno → restaurante → Canal de WhatsApp con el formulario en modo Sandbox (tapar datos).",
            aviso:
              "Si dice que el número ya está en uso, otro restaurante lo tiene: entra en él, pulsa «Desconectar» y luego «Eliminar» en su canal.",
          },
          {
            titulo: "Escribe «Hola» desde el teléfono registrado",
            texto:
              "Debe contestar el agente del restaurante de demostración. Pide algo de la carta, elige recogida y llega hasta el pago.",
            detalles: [
              "Si el local está cerrado, el agente no toma pedidos.",
              "Para reparto, el agente valida la zona y el pedido mínimo.",
            ],
            captura:
              "Chat de WhatsApp con el saludo del agente y un pedido de ejemplo (tapar números).",
          },
          {
            titulo: "Enséñale el pedido en el panel",
            texto:
              "Abre el panel del restaurante de demostración: el pedido aparece en el tablero, igual que le llegaría al cliente.",
            captura: "Panel → Pedidos con el pedido de la demostración.",
          },
          {
            titulo: "Al terminar, deja todo limpio",
            texto:
              "Cancela el pedido de prueba y pulsa «Desconectar» en el canal para liberar el número de pruebas para la siguiente visita.",
            captura: "/interno → Canal de WhatsApp con el botón «Desconectar».",
          },
        ],
      },
    ],
    problemas: [
      {
        sintoma: "El agente no contesta nada",
        causa:
          "Revisa en este orden: la sesión del número de pruebas está activa, «[Canal] Entrada Kapso» está publicado en n8n, el secreto del webhook está en n8n, el webhook de ese entorno no está pausado y el canal está «activo» en /interno.",
      },
      {
        sintoma: "Contestan dos veces",
        causa:
          "Los webhooks de staging y de producción están activos a la vez y el canal existe en los dos entornos. Pausa uno y desconecta el canal en ese entorno.",
      },
      {
        sintoma: "«El número ya está en uso» al activar WhatsApp",
        causa:
          "Otro restaurante tiene el número de pruebas. Desconéctalo y elimínalo allí (solo se puede eliminar un canal que no esté activo).",
      },
      {
        sintoma: "El agente dice que no toma pedidos",
        causa: "El restaurante de demostración está cerrado según su horario.",
      },
      {
        sintoma: "Un cliente quiere escribir desde su móvil sin registrarlo",
        causa:
          "No es posible: el número de pruebas solo habla con teléfonos registrados. Regístralo en una sesión nueva.",
      },
    ],
    actualizada: "2026-12-03",
  },
  {
    id: "whatsapp-cliente",
    titulo: "Agente de WhatsApp con el número del cliente (restaurante)",
    resumen:
      "Cómo conectar el número real de WhatsApp de un restaurante para que reciba pedidos con el agente, y qué averiguar antes con el cliente. Es el paso siguiente a la demostración, cuando el cliente ya ha contratado el complemento.",
    sirvePara: [
      "Un restaurante con el complemento de WhatsApp que quiere que el agente conteste en su número.",
      "Mantener el número en la app WhatsApp Business del móvil y a la vez en el agente («coexistencia»).",
    ],
    noHace: [
      "No funciona con un número que sigue en la API de otro proveedor (por ejemplo, Chatwoot): hay que liberarlo antes.",
      "No pasa el historial de otras herramientas.",
      "No cambia el nombre visible del número: lo aprueba Meta y puede tardar.",
      "Con el plan gratuito de Kapso solo cabe un número conectado.",
    ],
    partes: [
      {
        id: "antes",
        titulo: "Antes de empezar (con el cliente)",
        cuando: "En la reunión de alta o en una llamada previa.",
        pasos: [
          {
            titulo: "Averigua dónde está el número hoy",
            texto:
              "Pregunta si el número está en la app WhatsApp Business del móvil, en el WhatsApp normal o conectado a otra herramienta. Cada caso cambia lo que hay que hacer.",
            detalles: [
              "App WhatsApp Business actualizada y con uso reciente: sirve para la coexistencia.",
              "WhatsApp normal: hay que pasar a WhatsApp Business y usarla unos días.",
              "Conectado a la API de otro proveedor: hay que liberarlo antes, y Meta suele pedir un tiempo de uso en la app antes de la coexistencia.",
            ],
            captura: "",
            aviso:
              "La versión mínima de la app y los días de uso previo los fija Meta y cambian: confírmalos en su documentación al conectar.",
          },
          {
            titulo: "Pide quién administra el negocio en Facebook",
            texto:
              "El número se conecta con el inicio de sesión de Facebook de la persona que administra el negocio del restaurante en Meta. El nombre visible lo aprueba Meta.",
            captura: "",
          },
          {
            titulo: "Comprueba el plan de Kapso",
            texto:
              "Kapso muestra «You've reached your phone number limit» cuando el plan gratuito ya tiene su número. Antes de conectar otro, desconecta el que no se use o pasa al plan de pago.",
            captura: "Kapso → Phone numbers con el aviso del límite.",
          },
        ],
      },
      {
        id: "conectar",
        titulo: "Conectar el número y activarlo",
        cuando: "Con el cliente delante o con su móvil a mano.",
        pasos: [
          {
            titulo: "Conecta el número en Kapso",
            texto:
              "En Kapso, Phone numbers → conectar un número nuevo, y sigue el asistente con el inicio de sesión de Facebook del cliente. Para coexistencia, el asistente pide escanear un QR con la app WhatsApp Business del móvil.",
            captura: "Pantallas del asistente de Kapso y de Meta (tapar nombres y números).",
            aviso:
              "Los nombres exactos de las pantallas están por confirmar: añade las capturas la primera vez que se haga con un cliente real.",
          },
          {
            titulo: "Crea el webhook del número",
            texto:
              "En el número conectado, pestaña Webhooks → «Add webhook», con la dirección de producción y los eventos «Message received» y «Message sent», igual que en la guía del número de pruebas. Pasa el secreto a quien administra el servidor.",
            detalles: [`Producción: ${WEBHOOK_PROD}`],
            captura: "",
          },
          {
            titulo: "Activa el canal en /interno",
            texto:
              "En /interno, abre el restaurante → «Canal de WhatsApp». Rellena el número, el identificador de Kapso y el modo, y pulsa «Activar WhatsApp».",
            captura: "/interno → Canal de WhatsApp con el formulario (tapar datos).",
          },
          {
            titulo: "Prueba con otro móvil",
            texto:
              "Escribe «Hola» al número del restaurante desde un móvil que no sea el suyo y haz un pedido de recogida y otro de reparto. Cancélalos después.",
            captura: "Chat de WhatsApp con la respuesta del agente (tapar números).",
          },
          {
            titulo: "Si algo falla, apágalo",
            texto:
              "En /interno → Canal de WhatsApp, «Desconectar»: el agente deja de contestar. No hace falta tocar n8n.",
            captura: "",
          },
        ],
      },
    ],
    problemas: [
      {
        sintoma: "Meta rechaza el número o dice que ya está en uso",
        causa:
          "Sigue conectado a la API de otro proveedor o a otra cuenta. Hay que liberarlo allí primero.",
      },
      {
        sintoma: "El agente no contesta",
        causa:
          "Mismos controles que en la guía del número de pruebas: webhook, secreto en n8n, flujo publicado y canal «activo».",
      },
      {
        sintoma: "El cliente ve otro nombre de empresa",
        causa: "El nombre visible lo aprueba Meta y puede tardar; hasta entonces sale el anterior.",
      },
    ],
    actualizada: "2026-12-03",
  },
  {
    id: "alta-restaurante",
    titulo: "Dar de alta un restaurante",
    resumen:
      "Del primer contacto al restaurante publicado: qué pedirle al cliente, cómo crearlo en /interno y cómo cargar su carta.",
    sirvePara: [
      "Crear un restaurante nuevo con su local principal y la invitación a su propietario.",
      "Cargar la carta inicial desde una hoja de cálculo.",
      "Saber qué falta antes de dar el enlace y el QR al cliente.",
    ],
    noHace: [
      "No conecta el WhatsApp del restaurante: eso es la guía del número del cliente.",
      "No carga la carta si el restaurante ya tiene una: después se edita desde el panel.",
      "Un restaurante nuevo no copia nunca el nombre, enlace, teléfono, dirección, datos bancarios, logo, equipo, pedidos ni clientes del restaurante de origen.",
    ],
    partes: [
      {
        id: "antes",
        titulo: "Antes de crear (con el cliente)",
        cuando: "En la reunión o por correo.",
        pasos: [
          {
            titulo: "Entrega el checklist de alta",
            texto:
              "El cliente rellena el «Checklist de alta del restaurante» (docs/comercial/checklist-alta-restaurante.md en el repositorio). Lo obligatorio: nombre comercial, dirección web, contacto, datos de facturación, país, dirección, teléfono, horario, carta y formas de pago.",
            detalles: [
              "Si hacen reparto: zonas, tarifa, pedido mínimo y tiempo de entrega.",
              "Sin logo ni fotos se puede empezar: se añaden después.",
            ],
            captura: "",
          },
          {
            titulo: "Confirma el enlace de la carta y el correo del propietario",
            texto:
              "El enlace es la dirección pública de la carta; confírmalo antes de crear, porque es lo que imprimirán en sus QR. El correo es de la persona que administrará el restaurante: recibirá una invitación.",
            captura: "",
          },
        ],
      },
      {
        id: "crear",
        titulo: "Crear el restaurante en /interno",
        cuando: "Con el checklist delante.",
        pasos: [
          {
            titulo: "Abre «Nuevo restaurante»",
            texto:
              "En /interno, «Nuevo restaurante». Puedes partir de otro restaurante como plantilla en «Partir de otro restaurante (opcional)», o empezar en blanco.",
            captura: "/interno → Nuevo restaurante, primera parte del formulario.",
          },
          {
            titulo: "Rellena restaurante y local principal",
            texto:
              "Restaurante: nombre, enlace de la carta, zona horaria y plan. Local principal: nombre, dirección, ubicación, minutos para recoger y métodos de cobro. Cada campo tiene su ayuda con ejemplos.",
            captura: "/interno → Nuevo restaurante rellenado (tapar datos del cliente).",
            aviso:
              "Una zona horaria equivocada hace que el local figure cerrado en su hora de servicio.",
          },
          {
            titulo: "Elige el antifraude y escribe el correo del propietario",
            texto:
              "Antifraude del pedido web: «WhatsApp (recomendado)» o «Apagado». Después, el correo de la persona propietaria y «Crear restaurante».",
            captura: "",
          },
          {
            titulo: "Envía la invitación",
            texto:
              "Al terminar, la pantalla muestra la invitación del correo indicado. Mándasela al propietario por el canal que prefiera.",
            captura: "/interno → pantalla de invitación creada (tapar el enlace).",
          },
        ],
      },
      {
        id: "carta",
        titulo: "Cargar la carta",
        cuando: "Con la carta del cliente transcrita en una hoja de cálculo.",
        pasos: [
          {
            titulo: "Prepara la carta en texto",
            texto:
              "Una fila por variante, separada por punto y coma: categoría; producto; descripción; variante; precio. Sin variante, «Única».",
            detalles: ["Ejemplo: Salchipapas;Salchipapas;;XL;10,00"],
            captura: "",
          },
          {
            titulo: "Comprueba e importa",
            texto:
              "En el detalle del restaurante, sección «Carta»: pega el texto, pulsa «Comprobar» (no guarda nada) y, si todo está bien, «Importar carta».",
            captura: "/interno → restaurante → Carta con el resultado de «Comprobar».",
            aviso: "Solo sirve la primera vez, cuando el restaurante aún no tiene carta.",
          },
        ],
      },
      {
        id: "publicar",
        titulo: "Dejarlo listo para vender",
        cuando: "Con el propietario ya dentro de su panel.",
        pasos: [
          {
            titulo: "Revisa con el propietario",
            texto:
              "Revisad juntos la carta y los precios, el horario real (con el local cerrado no se aceptan pedidos) y los datos de reparto.",
            captura: "",
          },
          {
            titulo: "Haz pedidos de prueba y entrega el enlace",
            texto:
              "Haz un pedido de recogida y otro de reparto, y cancélalos. Entrega al cliente el enlace y el QR de su carta y acordad el día de arranque.",
            captura: "",
          },
        ],
      },
    ],
    problemas: [
      {
        sintoma: "El enlace de la carta no se puede usar",
        causa: "Ya lo tiene otro restaurante o no es válido. Prueba con otro.",
      },
      {
        sintoma: "El local figura cerrado en su hora de servicio",
        causa: "La zona horaria o el horario están mal. Revísalos.",
      },
      {
        sintoma: "No aparece la importación de carta",
        causa: "El restaurante ya tiene carta; a partir de ahí se edita desde el panel.",
      },
    ],
    actualizada: "2026-12-03",
  },
];

export const GUIDE_INDEX: readonly GuideIndexEntry[] = [
  {
    id: "enlaces",
    titulo: "Enlaces",
    resumen: "Accesos directos a los paneles, servidores y servicios de Konnecttia.",
    tipo: "enlaces",
  },
  ...INTERNO_GUIDES.map(
    (guide): GuideIndexEntry => ({
      id: guide.id,
      titulo: guide.titulo,
      resumen: guide.resumen,
      tipo: "guia",
    }),
  ),
];

/** Nombre de archivo seguro dentro de `public/interno-guias/` (sin subir de carpeta). */
export function guideImagePath(archivo: string): string {
  return `/interno-guias/${archivo}`;
}
