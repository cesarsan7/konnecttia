# Arepa's Factory · Escenario de impresión

Fotos tomadas en el local el 4 de diciembre de 2026. Es el «escenario de impresión» del cliente (plantilla en `claude/fase-d-impresion.md`, sección 6, del Project). Lo que dice **[C]** se ve en las fotos; **[P]** está por confirmar en el local.

## Lo que se ve en las fotos [C]

| Foto | Qué muestra |
| --- | --- |
| `01-terminal-hiopos-aviso-hora.jpg` | Terminal HiOPOS con pantalla táctil y la barra de navegación de Android. Aviso del propio programa: «La hora local está desincronizada con la del servidor». Recortada para no mostrar notas manuscritas del fondo. |
| `02-terminal-hiopos-cloud-etiqueta.jpg` | Etiqueta del terminal: **HioPOS Cloud 15.6"**, de ICG Software (Torrefarrera, Lleida). Pegatina manuscrita «Arepas Factory». |
| `03-…-sol801-a-etiqueta-cable-azul.jpg` | Impresora **SOL801** (unidad A), cable de red **azul** conectado. |
| `04-…-sol801-frontal.jpg` | Frente de la SOL801: botón FEED, tapa con botón PUSH, marca HiOPOS. |
| `05-…-sol801-b-etiqueta-cable-rojo.jpg` | Impresora **SOL801** (unidad B), cable de red **rojo** conectado. |

Datos de la etiqueta de las dos impresoras: papel de **80 mm**, **ESC/POS**, interfaces **USB + LAN + RS232**, salida de cajón portamonedas, 250 mm/s.

## Resumen del escenario

- Dos impresoras SOL801 iguales, **ambas con cable de red**. Hoy las usa el programa del terminal HiOPOS.
- El terminal es un equipo cerrado del proveedor del programa de caja (ICG). No se debe instalar nada en él.
- **Sin ordenador Windows visible** en las fotos [P]: no se puede usar Chrome con `--kiosk-printing`.

## Pendiente de confirmar en el local [P]

1. IP y puerto de cada impresora (hoja de autotest: apagar, mantener FEED y encender; normalmente puerto 9100) y si la IP es fija o reservada en el router.
2. Qué unidad es de **cocina** y cuál de **caja** (o barra).
3. En qué equipo se abrirá el panel de EasyOrder (tablet, móvil u otro) y si hay un equipo siempre encendido y con cable al router.
4. Quién administra el router y si permite conectar un equipo pequeño por cable.
5. Cómo entran hoy al programa de caja los pedidos que llegan por otros canales (riesgo de comandas duplicadas).
6. Si el proveedor del programa de caja ofrece integración para recibir pedidos externos (no se cuenta con ello).

## Recomendación

Propuesta pendiente de aprobación; ver `claude/propuesta-impresion-inalambrica.md` en el Project. Resumen: usar las dos impresoras que ya tiene, sin comprar otras, con un **agente local** pequeño en la red del local que reciba los pedidos de EasyOrder por una conexión saliente y los envíe a cada impresora por su IP. No se abre ningún puerto del router.
