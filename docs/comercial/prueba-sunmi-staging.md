# Prueba en staging: impresora Sunmi NT311

Guía para el equipo comercial. **Siempre en staging.** Es la impresora recomendada: se conecta sola
a internet y no hace falta dejar ningún ordenador abierto.

## Antes de empezar (lo hace Konnecttia, una vez)

- La impresora tiene que estar **vinculada a la cuenta de socio de Konnecttia en Sunmi** (Geonpos la
  transfiere). Si no, al darla de alta el panel dice que Sunmi no la reconoce.
- El servidor de staging tiene configuradas las claves de Sunmi. Si en «Añadir impresora» la opción
  «Sunmi NT311» sale «aún no activada», avisa a Cesar.

## Conectar la impresora

1. Enchúfala, ponle un rollo de 80 mm y enciéndela.
2. Instala la app **SUNMI Assistant** en el móvil. «Añadir dispositivo» → impresora en la nube →
   escanea el QR de la caja o escribe el número de serie.
3. Mantén pulsado 3 segundos el botón de emparejamiento, elige `CloudPrint_xxxx` por Bluetooth y
   selecciona el WiFi del local (o conéctala por cable de red).
4. Pulsa **dos veces** el botón de emparejamiento: sale una hoja con el **número de serie (SN)** y su IP.

## Escenario 1 · EasyOrder lleva los pedidos y el cobro

1. Ajustes → Impresoras → **Añadir impresora** → Conexión «Sunmi NT311», destino Cocina, escribe el SN.
2. Guarda. Esperado: «Impresora añadida» y, en unos segundos, estado **Conectada**.
3. Pulsa **Comprobar**. Esperado: «La impresora está conectada».
4. Mesas → envía una ronda con un producto de cocina. Esperado: sale **un** ticket «COCINA» en
   unos 5 a 10 segundos, con tildes, «ñ» y «€» bien escritos.
5. Recarga el panel y reinicia la impresora. Esperado: no se reimprime nada.
6. Quita el papel y envía otra ronda. Esperado: el panel marca «Revisa la impresora» y
   «Sin papel»; al poner papel, el ticket sale.
7. Abre la tapa: esperado «Tapa abierta». Ciérrala.
8. Apaga el WiFi del local, envía una ronda y vuelve a encenderlo. Esperado: el ticket sale al
   volver la conexión y **solo una vez**. (La desconexión puede tardar unos minutos en verse en el panel.)

## Escenario 2 · Convive con mi TPV

1. Mismo alta; modo «Convive con mi TPV».
2. Haz un pedido desde la carta web. Esperado: ticket con **PEDIDO DIGITAL**, origen y código E-xxxx.

## Eliminar o cambiar de local

«Eliminar» desvincula la impresora en Sunmi y libera su número de serie: se puede dar de alta en otro local.

## Si algo falla

Apunta hora, número de serie, el estado que muestra el panel y una foto del ticket (o de la hoja de
red). Mensajes del alta: «Sunmi no reconoce esta impresora» = falta pasarla a nuestra cuenta con
Geonpos; «no encuentra ese número de serie» = revisa que esté bien escrito.
