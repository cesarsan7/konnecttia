import type { HelpItem } from "@/components/HelpNote";

/**
 * Ayuda contextual de Equipo, Mesas, Carta (alérgenos) y Comanda: para qué sirve cada parámetro,
 * cómo funciona y un ejemplo. Solo describe comportamiento comprobado en el panel y la API; si
 * cambia una regla, se cambia aquí.
 */
export const MODULE_HELP = {
  miembros: [
    {
      campo: "Miembros",
      para: "Ver quién entra al panel de tu restaurante, con qué rol y a qué locales.",
      como: "Cada persona tiene un rol (lo que puede hacer) y un alcance de locales. Al abrir una persona puedes cambiarle el rol, limitarla a unos locales, ponerle nombre y apodo o quitarle el acceso.",
      ejemplo:
        "Una encargada de la sucursal Centro: rol de encargado y solo el local Centro, para que no vea ni cambie nada de los demás.",
      cuidado:
        "Quitar acceso hace que deje de entrar al panel al momento. No puedes cambiar a alguien con más permisos que los tuyos.",
    },
  ],
  invitaciones: [
    {
      campo: "Invitación (enlace)",
      para: "Dar acceso al panel a una persona nueva sin crearle tú la cuenta.",
      como: "Se crea un enlace de un solo uso que caduca a los 7 días (la fecha se ve en la lista). La persona lo abre, crea su acceso y entra con el rol y los locales que elegiste.",
      ejemplo: "Invitas a un cajero nuevo, copias el enlace y se lo mandas por WhatsApp.",
      cuidado:
        "Un enlace caducado o ya usado no sirve: crea otro. Si cambias de idea, pulsa «Anular» en la invitación pendiente.",
    },
    {
      campo: "Email (recomendado)",
      para: "Asegurar que solo la persona prevista pueda usar el enlace.",
      como: "Con email, solo esa dirección puede aceptar la invitación (y se le envía el enlace si el envío de emails está activo). Sin email, sirve a quien lo abra primero.",
      cuidado:
        "Sin email, si el enlace se reenvía por error, otra persona podría entrar con ese rol. Mejor ponlo siempre.",
    },
    {
      campo: "Rol e invitación a «Todos los locales» o a un local",
      para: "Decidir qué podrá hacer y dónde.",
      como: "El rol fija las acciones permitidas. «Todos» da acceso a todos los locales; marcar uno o varios limita a ellos, útil para cajeros o encargados de un solo local.",
    },
  ],
  roles: [
    {
      campo: "Roles de EasyOrder (plantillas)",
      para: "Tener combinaciones de permisos ya pensadas para cada puesto: propietario, encargado, personal, solo lectura, mesero y repartidor.",
      como: "No se pueden editar. Con «Ver permisos» ves exactamente qué incluye cada uno. El mesero atiende mesas y toma pedidos; el repartidor solo ve y entrega los pedidos que tiene asignados.",
      ejemplo: "Para el repartidor eliges el rol Repartidor: no verá ventas ni ajustes.",
    },
    {
      campo: "Personalizar / Rol propio",
      para: "Crear una combinación distinta de permisos cuando las plantillas no encajan.",
      como: "«Personalizar» hace una copia propia de la plantilla que sí puedes editar y pasa a ella a las personas e invitaciones que tenía, con los mismos permisos que ya tenían. «Nuevo rol» parte de cero.",
      ejemplo: "«Cajero de noche»: ver pedidos y cobrar, sin tocar la carta ni los ajustes.",
      cuidado:
        "Los cambios en un rol propio se aplican al momento a quien lo tiene. Solo puedes dar permisos que tú tienes, y los de módulos no contratados no tienen efecto hasta que se activen.",
    },
  ],
  avisosMesa: [
    {
      campo: "Espera sin servir (min)",
      para: "Detectar a simple vista mesas que llevan demasiado esperando su pedido.",
      como: "Cuando un pedido de la mesa lleva más de estos minutos sin servirse, la mesa se marca en el plano. Vacío: sin aviso.",
      ejemplo: "Con 20, una mesa que espera su comida desde hace 25 minutos aparece resaltada.",
    },
    {
      campo: "Estancia en la mesa (min)",
      para: "Saber cuándo una mesa lleva ocupada más de lo previsto, por ejemplo para rotar mesas en hora punta.",
      como: "Si la mesa lleva ocupada más de estos minutos, se marca en el plano. Vacío: sin aviso.",
      ejemplo:
        "Con 90, una mesa ocupada desde hace hora y media se resalta para que el equipo decida.",
      cuidado: "Solo marca la mesa: no cierra ni cobra nada por sí solo.",
    },
  ],
  meseros: [
    {
      campo: "Mesero",
      para: "Saber quién atiende cada mesa y cada pedido en mesa, para repartir propinas y ver informes por persona.",
      como: "Al tomar un pedido en mesa se elige quién atiende. La lista muestra los pedidos e importe de hoy de cada mesero.",
      ejemplo: "Ana atendió 12 pedidos por 340 € hoy: sirve de base para repartir propinas.",
    },
    {
      campo: "Local",
      para: "Asignar el mesero al local donde trabaja.",
      como: "Un mesero pertenece a un local; solo se le puede asignar a mesas y pedidos de ese local.",
    },
    {
      campo: "Usuario del panel (opcional)",
      para: "Que los pedidos de un mesero con acceso al panel se le asignen solos.",
      como: "Si enlazas el mesero con su usuario, cuando esa persona toma un pedido en mesa se le asigna a ella sin elegirla.",
      ejemplo: "Ana entra con su móvil y toma pedidos: todos quedan a su nombre.",
    },
    {
      campo: "Activo / borrar",
      para: "Dejar de usar a un mesero sin perder el histórico.",
      como: "Si ya tiene pedidos, «Borrar» lo desactiva (y lo quita de las mesas): su nombre sigue en el historial y los informes. Si no tiene pedidos, se borra del todo.",
    },
  ],
  mesas: [
    {
      campo: "Número y nombre",
      para: "Identificar cada mesa en el plano, en los pedidos y en la comanda.",
      como: "El número no se repite dentro de un local. El nombre es opcional: sin él se llama «Mesa N».",
      ejemplo: "Número 12 con nombre «Barra 2».",
    },
    {
      campo: "Personas (capacidad)",
      para: "Saber de un vistazo cuántas personas caben.",
      como: "Opcional, de 1 a 99. Solo informa; no impide tomar pedidos.",
    },
    {
      campo: "Zona",
      para: "Agrupar las mesas en el plano (Terraza, Salón…).",
      como: "Las mesas se muestran agrupadas por zona; las que no tienen zona van en «Sin zona». Si borras una zona, sus mesas se quedan sin zona (no se borran).",
    },
    {
      campo: "Mesa activa",
      para: "Quitar de uso una mesa sin borrarla.",
      como: "Una mesa desactivada se ve apagada en el plano y no se puede elegir para tomar pedidos. La vuelves a activar cuando quieras.",
      ejemplo: "La terraza en invierno: desactiva sus mesas y las reactivas en primavera.",
      cuidado:
        "Para liberar una mesa ocupada no debe tener pedidos en curso: ciérralos o cóbralos primero.",
    },
  ],
  alergenos: [
    {
      campo: "Sin informar / Informados",
      para: "Cumplir con la información de alérgenos que el cliente espera ver, sin afirmar nada que no hayas comprobado.",
      como: "«Sin informar» no declara nada: la carta mostrará «Alérgenos no informados: consulta al restaurante». «Informados» declara lo que marques; sin marcar ninguno, la carta dirá que no contiene ninguno de los 14 alérgenos.",
      ejemplo:
        "Una pizza con gluten y lácteos: elige «Informados» y marca Gluten y Lácteos; en la carta el cliente los verá.",
      cuidado:
        "«Informados» sin marcar nada afirma que NO contiene ninguno. Si no estás seguro, déjalo en «Sin informar».",
    },
    {
      campo: "Alérgenos de los extras",
      para: "Que el aviso del pedido refleje también lo que añade el cliente.",
      como: "El cliente ve los alérgenos del producto sumados a los de los extras que elige. Si alguna parte no está informada, el conjunto tampoco se da por informado.",
      ejemplo:
        "Pizza sin lácteos + extra de queso (lácteos): al añadirlo, el cliente ve «lácteos».",
    },
  ],
  modoOperacion: [
    {
      campo: "EasyOrder lleva los pedidos y el cobro",
      para: "Locales que no tienen otro sistema de caja: EasyOrder toma los pedidos de mesa, los manda a cocina y barra y cierra la caja.",
      como: "El mesero abre la mesa, añade productos y pulsa «Enviar a cocina»: cada envío es una ronda. La cuenta de la mesa es una sola y suma todas las rondas.",
      ejemplo:
        "Un bar sin TPV: el mesero toma la primera ronda de bebidas y, media hora después, la de comida, sobre la misma cuenta.",
    },
    {
      campo: "Mesa con EasyOrder (aun con TPV)",
      para: "Que el mesero tome la mesa en EasyOrder y la comanda salga en cocina y barra, aunque la cuenta se cobre en el TPV.",
      como: "En modo «Convive con mi TPV» marca «Tomar los pedidos de mesa con EasyOrder». El mesero pide por rondas como siempre; cada pedido sale impreso y aparece en «Pasado al TPV» para teclearlo allí. EasyOrder no cobra esa cuenta.",
      ejemplo:
        "En Arepas Factory el mesero pide en la tablet, la comanda sale en cocina y, al llevar la cuenta, alguien la teclea en el TPV y la marca como pasada.",
      cuidado: "No se vuelve a imprimir en el TPV: cada pedido se imprime en un solo sistema.",
    },
    {
      campo: "Convive con mi TPV",
      para: "Locales que ya facturan y cobran con su TPV y solo quieren recibir aquí los pedidos digitales (web, QR, WhatsApp).",
      como: "EasyOrder imprime solo los pedidos digitales, con el rótulo «PEDIDO DIGITAL», su origen y el código E-xxxx. Los pedidos de teléfono y mostrador se desactivan: esos se toman en el TPV. La mesa también, salvo que actives «Tomar los pedidos de mesa con EasyOrder». Cada pedido digital se marca «Pasado al TPV» cuando alguien lo teclea allí.",
      ejemplo:
        "Arepas Factory sigue con su TPV: un pedido de la web sale en la impresora de cocina de EasyOrder y, al teclearlo en el TPV, se marca como pasado.",
      cuidado:
        "Un pedido se imprime y se cobra en un solo sistema. Cambiar de modo no borra pedidos ya hechos. El ticket de cliente de EasyOrder dice «No es factura»: el ticket fiscal lo emite el establecimiento.",
    },
  ],
  impresoras: [
    {
      campo: "Impresora por destino",
      para: "Que la comida salga en cocina y las bebidas en barra, cada una en su sitio.",
      como: "Cada categoría de la carta tiene un destino (cocina o barra). Una ronda genera un ticket por destino. Puedes tener varias impresoras para el mismo destino.",
      ejemplo: "Cerveza y refrescos en la categoría «Bebidas» (barra); bocadillos en «Cocina».",
      cuidado:
        "Si un destino no tiene impresora, la comanda se envía igual pero no sale ticket: te lo avisamos al enviar.",
    },
    {
      campo: "Imprimir en este equipo",
      para: "Elegir qué navegador (ordenador o tableta) manda los tickets a la impresora conectada a él.",
      como: "Pulsa «Imprimir en este equipo» en la impresora. Ese navegador debe quedarse abierto con el panel. Si deja de dar señal, otro equipo puede «Tomar el relevo».",
      cuidado:
        "Un navegador no puede buscar impresoras en la red: solo ve las del sistema donde se abre. Para imprimir sin diálogo, abre Chrome con --kiosk-printing.",
    },
    {
      campo: "Impresora Sunmi NT311 (recomendada)",
      para: "Imprimir los tickets de cocina y barra sin dejar un ordenador abierto: la impresora se conecta sola por WiFi o cable a internet.",
      como: "Enchúfala, ponle papel y conéctala al WiFi con la app Sunmi Assistant. Pulsa dos veces el botón de emparejamiento: sale una hoja con su número de serie (SN). En «Añadir impresora» elige «Sunmi NT311», escribe ese número y guarda. Los tickets salen en unos segundos tras enviar una ronda o llegar un pedido.",
      ejemplo:
        "Una NT311 en la cocina con el número de serie dado de alta: Jimena envía la ronda de la mesa 4 y el ticket sale en cocina sin tocar ningún ordenador.",
      cuidado:
        "La impresora tiene que haber sido vendida a través de Konnecttia; si no, Sunmi no la deja vincular y te lo decimos al guardar. Si se corta internet, los tickets quedan en cola y salen al volver la conexión. En el panel ves si tiene papel, la tapa cerrada y si está conectada; la desconexión puede tardar unos minutos en aparecer.",
    },
    {
      campo: "Impresora Star con CloudPRNT",
      para: "Imprimir sin dejar un ordenador abierto: la impresora pregunta sola al servidor si hay tickets.",
      como: "Crea la impresora con «Star con CloudPRNT» y copia la URL que se muestra (solo una vez) en la configuración CloudPRNT de la impresora. En su primera conexión queda «Detectada» con su MAC y esa URL solo vale para ella. Si la pierdes, genera una nueva con «Nueva URL».",
      ejemplo:
        "Una Star mC-Print3 en cocina con la URL configurada: al enviar una ronda, el ticket sale en unos segundos sin ningún navegador.",
      cuidado:
        "La impresora debe tener salida a internet y CloudPRNT activado. EasyOrder no puede buscar impresoras en tu red: es la impresora quien se anuncia. Las HioPOS SOL801 del TPV no se usan.",
    },
    {
      campo: "Al llegar / Al aceptar",
      para: "Decidir cuándo sale el ticket de un pedido nuevo.",
      como: "Solo se imprime una vez por pedido, aunque recargues el panel o se corte la conexión. Reimprimir es siempre manual y sale marcado COPIA.",
    },
  ],
  rondas: [
    {
      campo: "Se cobra al final",
      para: "Tomar el pedido de la mesa sin pedir el método de pago: la gente pide y paga al terminar.",
      como: "En un pedido de mesa, «Se cobra al final» viene marcado. Al cobrar, EasyOrder pregunta con qué paga (efectivo, tarjeta, Bizum o transferencia) y ahí se registra el cobro. Hasta entonces la cuenta figura «por cobrar» y no se puede entregar. Si lo prefieres, puedes elegir el método al pedir.",
      ejemplo:
        "Una mesa pide dos rondas y, al final, paga con tarjeta: el mesero pulsa «Confirmar cobro», elige Tarjeta y el cobro entra en la caja como tarjeta.",
      cuidado: "Con «Convive con mi TPV» no hay cobro en EasyOrder: la cuenta se cobra en el TPV.",
    },
    {
      campo: "Enviar a cocina",
      para: "Mandar lo que el cliente ha pedido ahora, sin esperar a cerrar la cuenta.",
      como: "Añade productos y pulsa «Enviar a cocina»: se crea una ronda nueva con un ticket por destino (cocina, barra). Las siguientes rondas se suman a la misma cuenta de la mesa.",
      ejemplo:
        "Ronda 1: dos cervezas (barra). Ronda 2, más tarde: un bocadillo (cocina). La cuenta suma ambas.",
      cuidado:
        "No se puede modificar una ronda enviada. Para quitar algo usa «Anular» con un motivo: sale un ticket de ANULACIÓN en el destino y la línea queda en el historial.",
    },
    {
      campo: "Reimprimir",
      para: "Cuando un ticket se atasca o se pierde.",
      como: "Sale una copia marcada COPIA. No crea otra comanda ni cambia la cuenta.",
    },
  ],
  caja: [
    {
      campo: "Turno y fondo",
      para: "Empezar el turno con el dinero que hay en la caja, para poder cuadrarla al cerrar.",
      como: "Abre el turno con el fondo (el cambio que ya hay) y, si aplica, la fianza. Solo puede haber un turno abierto por local; los cobros en efectivo, tarjeta, Bizum o transferencia se anotan en él.",
      ejemplo:
        "Turno de mañana: fondo de 100,00 €. A las 16:00 se cierra y entra el turno de tarde con su propio fondo.",
    },
    {
      campo: "Entradas y salidas",
      para: "Dejar constancia del dinero que entra o sale de la caja sin ser una venta.",
      como: "Cada movimiento lleva importe y motivo, y queda a nombre de quien lo anota. No se edita ni se borra: si te equivocas, anota el movimiento contrario.",
      ejemplo:
        "Salida de 8,00 € «Hielo» pagada al proveedor; entrada de 50,00 € «Cambio del banco».",
    },
    {
      campo: "Cerrar caja a ciegas",
      para: "Que quien cuenta el dinero no sepa cuánto «debería» haber, para evitar ajustar el conteo.",
      como: "Mientras el turno está abierto no se muestra el efectivo esperado. Al cerrar, escribes el efectivo contado y entonces ves el esperado y el descuadre.",
      ejemplo:
        "Cuentas 312,40 €; el esperado era 312,90 €: descuadre de -0,50 €, que queda guardado en el cierre.",
      cuidado:
        "El cierre tiene número propio (T-000001) y no se puede editar ni borrar. Es un CIERRE OPERATIVO - SIN VALOR FISCAL: no es una factura ni sustituye al cierre fiscal del TPV.",
    },
    {
      campo: "Cierre del día",
      para: "Sumar todos los turnos de un día de un local en un solo informe.",
      como: "Solo se puede hacer cuando no queda ningún turno abierto, y una sola vez por local y día. Suma los turnos cerrados y los cobros que no tuvieron turno.",
      ejemplo:
        "Turnos de mañana y tarde cerrados: el cierre del día (D-000001) da el total de ventas por método de pago.",
    },
    {
      campo: "Impuesto del resumen",
      para: "Ver en el cierre cuánto de las ventas es base y cuánto es impuesto.",
      como: "Se configura el nombre y el porcentaje (por defecto IGIC 7%). Se calcula sobre precios con impuesto incluido y es solo informativo.",
      ejemplo: "Ventas de 35,00 € con IGIC 7%: base 32,71 € y cuota 2,29 €.",
    },
    {
      campo: "Cierre de pedidos digitales",
      para: "Locales que cobran en su propio TPV: cuadrar solo lo que entró por web, QR o WhatsApp.",
      como: "Muestra los pedidos digitales del periodo por método de pago, cuáles ya se pasaron al TPV y cuáles faltan, y permite exportar a CSV.",
      ejemplo:
        "Al final del día quedan 2 pedidos web sin pasar al TPV: se ven con su importe para teclearlos antes de cerrar.",
      cuidado: "No es la caja principal: el cobro y el ticket fiscal son del TPV.",
    },
  ],
  comanda: [
    {
      campo: "Papel (58 / 80 mm)",
      para: "Que el ticket quepa bien en tu impresora.",
      como: "Elige el ancho del rollo de la impresora de tickets. Se guarda en este navegador, no para todo el restaurante.",
      cuidado: "Cada ordenador o tableta tiene su propia configuración.",
    },
    {
      campo: "Copia: Cocina / Cliente",
      para: "Imprimir lo que necesita cada persona.",
      como: "«Cocina» sale sin precios y con letra grande, para preparar. «Cliente» incluye precios y total.",
      ejemplo: "Impresora de cocina en «Cocina»; la de caja en «Cliente».",
    },
    {
      campo: "Imprimir cada pedido nuevo al llegar",
      para: "Que la cocina reciba el ticket sin que nadie lo pida.",
      como: "Al llegar un pedido con el panel abierto en este equipo, se imprime solo.",
      cuidado: "Hay que dejar el panel abierto en ese equipo: si está cerrado, no se imprime nada.",
    },
    {
      campo: "Imprimir al pulsar «Aceptar pedido»",
      para: "Imprimir solo los pedidos que el local acepta.",
      como: "El ticket sale cuando alguien acepta el pedido en el tablero.",
      ejemplo: "Útil si recibes pedidos que a veces rechazas y no quieres gastar papel.",
    },
    {
      campo: "Imprimir sin cuadro de diálogo (--kiosk-printing)",
      para: "Evitar pulsar «Imprimir» en cada ticket.",
      como: "Abre Chrome en ese equipo con la opción --kiosk-printing y deja la impresora de tickets como predeterminada: imprime directamente.",
    },
  ],
} as const satisfies Record<string, readonly HelpItem[]>;
