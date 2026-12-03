/**
 * Manual del equipo de Konnecttia dentro de /interno: guías paso a paso para configurar clientes.
 * Es contenido estático (sin API). Solo describe lo comprobado en la documentación del proveedor
 * o en el propio panel; lo que no se pudo comprobar va marcado en «aviso» del paso.
 *
 * Las capturas viven en `public/interno-guias/<guía>/<archivo>`. Este repositorio es público:
 * **ninguna captura puede enseñar teléfonos, identificadores de número, claves ni secretos**
 * (taparlos antes de subirla). Un paso sin `imagen` enseña un hueco con lo que hay que capturar.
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

export const INTERNO_GUIDES: readonly Guide[] = [
  {
    id: "sandbox-whatsapp",
    titulo: "Demostración en vivo del agente de WhatsApp con el número de pruebas",
    resumen:
      "Cómo enseñar a un cliente, en su local y en unos minutos, un restaurante pidiendo por WhatsApp, sin conectar un número real. Usa el número de pruebas («sandbox») de Kapso.",
    sirvePara: [
      "Una visita comercial: el cliente aún no tiene el agente y quieres que vea cómo pide un cliente por WhatsApp.",
      "Probar el agente de un restaurante nuevo antes de conectar su número real.",
      "Enseñar el pedido entrando en el tablero del panel del restaurante de demostración.",
    ],
    noHace: [
      "No recibe pedidos de clientes reales: el número de pruebas solo habla con el teléfono que registras en la sesión.",
      "No envía plantillas ni avisos fuera de conversación: solo texto y mensajes con botones.",
      "No demuestra la coexistencia con la app WhatsApp Business: eso se prueba con un número real.",
      "No sirve de número definitivo de un cliente: cuando contrate, se conecta su número (ver la guía de conexión de números reales).",
    ],
    partes: [
      {
        id: "una-vez",
        titulo: "Preparación (se hace una sola vez)",
        cuando: "Antes de la primera demostración, en el despacho y no delante del cliente.",
        pasos: [
          {
            titulo: "Ten un restaurante de demostración en producción",
            texto:
              "Usa un restaurante propio de Konnecttia con carta de ejemplo, no el de un cliente real: los pedidos de prueba aparecen en su tablero, su impresora y sus estadísticas.",
            detalles: [
              "Si no existe, créalo clonando uno desde Restaurantes → el restaurante → Clonar (pide el nuevo enlace de la carta).",
              "Plan Premium, para que tenga los módulos de WhatsApp.",
              "Comprueba que está abierto en su horario (el agente no toma pedidos con el local cerrado).",
            ],
            captura:
              "Restaurantes → detalle del restaurante de demostración con la carta cargada y el plan visible.",
          },
          {
            titulo: "Añade el webhook del número de pruebas en Kapso",
            texto:
              "En Kapso, abre WhatsApp → Sandbox, la configuración «Sandbox WhatsApp» y «Manage Webhooks». Añade la URL de entrada del n8n de producción y los eventos de mensaje recibido y enviado.",
            detalles: [
              "URL: «https://<dominio de n8n de producción>/webhook/kapso-entrada» (el dominio está en la guía de n8n del proyecto).",
              "Formato v2 y eventos «whatsapp.message.received» y «whatsapp.message.sent».",
              "Kapso te da un secreto del webhook: pásalo a quien administra el servidor para añadirlo a la variable «KAPSO_WEBHOOK_SECRET» de n8n, separado por comas del que ya hay, y redesplegar n8n.",
            ],
            captura:
              "Kapso → Sandbox WhatsApp → Manage Webhooks con la URL añadida (tapar el secreto).",
            aviso:
              "Sin el secreto en n8n, el flujo rechaza todos los mensajes del número de pruebas y el agente no contesta.",
          },
          {
            titulo: "Comprueba que los flujos de n8n están activos",
            texto:
              "En n8n de producción, «[Canal] Entrada Kapso» debe estar activo. Es la puerta de entrada de todos los mensajes.",
            captura: "n8n → Workflows con «[Canal] Entrada Kapso» activo.",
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
            titulo: "Registra el teléfono desde el que se va a probar",
            texto:
              "En Kapso: WhatsApp → Sandbox → «Add Test Number». Escribe el número de WhatsApp desde el que vas a escribir y pulsa «Create».",
            detalles: [
              "Puede ser tu móvil, o el del cliente si quiere probar él mismo: el número de pruebas solo contesta al teléfono registrado.",
              "Un número ya activo en otro proyecto de Kapso se puede reclamar: la sesión nueva queda activa y la anterior pasa a «superseded».",
            ],
            captura: "Kapso → Sandbox → ventana «Add Test Number» (tapar el teléfono).",
          },
          {
            titulo: "Activa la sesión con el código",
            texto:
              "Kapso muestra un código de 6 caracteres y el número de pruebas. Pulsa «Open WhatsApp» y envía el código tal cual desde el teléfono registrado. Espera el mensaje de confirmación.",
            detalles: [
              "El código distingue mayúsculas de minúsculas y caduca a los 15 minutos: si pasa el tiempo, crea una sesión nueva.",
              "Tiene que salir del mismo número que registraste, no de otro dispositivo.",
            ],
            captura:
              "Kapso → sesión creada con el código y el número de pruebas, y el chat de WhatsApp con la confirmación (tapar números).",
            aviso: "Si no llega la confirmación, repasa el código, el número y la hora (15 min).",
          },
          {
            titulo: "Copia el número de pruebas y su identificador",
            texto:
              "En la configuración «Sandbox WhatsApp» de Kapso están el número de pruebas y su identificador. Los necesitas para el paso siguiente.",
            detalles: [
              "El identificador no es el teléfono: es un código largo que muestra Kapso.",
              "No pegues el identificador en chats públicos ni en el repositorio.",
            ],
            captura:
              "Kapso → configuración «Sandbox WhatsApp» con número e identificador (tapados en la captura).",
          },
          {
            titulo: "Conecta el número de pruebas al restaurante de demostración",
            texto:
              "En /interno, abre el restaurante de demostración → «Canal de WhatsApp». Rellena el número, el identificador y el modo «Sandbox (pruebas)». Deja marcado «Encender también el agente de pedidos» y pulsa «Activar WhatsApp».",
            detalles: [
              "La pantalla activa en un solo paso el canal, los módulos de WhatsApp y el agente.",
              "El número de pruebas solo puede estar en un restaurante a la vez.",
            ],
            captura:
              "/interno → restaurante → Canal de WhatsApp con el formulario rellenado en modo Sandbox (tapar datos).",
            aviso:
              "Si dice que el número ya está en uso: otro restaurante lo tiene. Entra en ese restaurante, pulsa «Desconectar» y luego «Eliminar» en su canal, y vuelve a intentarlo.",
          },
          {
            titulo: "Escribe «Hola» desde el teléfono registrado",
            texto:
              "Debe contestar el agente presentándose como «el agente de pedidos del restaurante» con el nombre del restaurante de demostración. Pide algo de la carta, elige recogida y llega hasta el pago.",
            detalles: [
              "Prueba también una dirección de reparto si el restaurante tiene zona: el agente pide compartir la ubicación y calcula envío y mínimo.",
              "Si el local está cerrado, contesta que no toma pedidos.",
            ],
            captura:
              "Chat de WhatsApp con el saludo del agente y un pedido de ejemplo (tapar números).",
          },
          {
            titulo: "Enséñale el pedido en el panel",
            texto:
              "Abre el panel del restaurante de demostración: el pedido aparece en el tablero con su comanda, igual que le llegaría al cliente.",
            captura: "Panel → Pedidos con el pedido de la demostración recién llegado.",
          },
          {
            titulo: "Al terminar, deja todo limpio",
            texto:
              "Cancela el pedido de prueba. Si la demostración fue con el número de pruebas, pulsa «Desconectar» en el canal para liberarlo para la siguiente visita.",
            captura: "/interno → Canal de WhatsApp con el botón «Desconectar» del canal activo.",
          },
        ],
      },
    ],
    problemas: [
      {
        sintoma: "El agente no contesta nada",
        causa:
          "Casi siempre es una de estas: la sesión del número de pruebas no está activa, «[Canal] Entrada Kapso» está inactivo en n8n, falta el secreto del webhook en n8n, o el canal no está en «activo».",
      },
      {
        sintoma: "Kapso dice «Active sandbox session required to send messages»",
        causa:
          "El número que escribe no coincide con el de la sesión. Registra el teléfono correcto o crea una sesión nueva.",
      },
      {
        sintoma: "«El número ya está en uso» al activar WhatsApp",
        causa:
          "Otro restaurante tiene el número de pruebas. Desconéctalo y elimínalo allí (solo se puede eliminar un canal que no esté activo).",
      },
      {
        sintoma: "El agente contesta que no toma pedidos",
        causa:
          "El restaurante de demostración está cerrado según su horario, o su prueba gratuita ha vencido.",
      },
      {
        sintoma: "Un cliente quiere escribir desde su móvil sin registrarlo",
        causa:
          "No es posible con el número de pruebas: solo habla con teléfonos registrados. Regístralo en una sesión nueva o enseña la demostración desde tu móvil.",
      },
    ],
    actualizada: "2026-12-03",
  },
];

/** Nombre de archivo seguro dentro de `public/interno-guias/` (sin subir de carpeta). */
export function guideImagePath(archivo: string): string {
  return `/interno-guias/${archivo}`;
}
