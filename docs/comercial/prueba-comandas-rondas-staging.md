# Prueba en staging: comandas por rondas e impresión

Guía para el equipo comercial. Un escenario por modo de operación. Se prueba **siempre en staging**,
nunca en el restaurante real. Si algo no sale como dice la guía, no insistas: anota el paso y haz una foto.

## Antes de empezar

- Un restaurante de staging con el módulo de mesas, al menos una mesa y una carta con una categoría de
  bebidas y otra de comida.
- Usuario con rol de encargado (o propietario) y otro con rol de mesero.
- Un ordenador o tableta con una impresora de tickets conectada (o «Guardar como PDF» para probar sin papel).

## Preparar las impresoras (una vez)

1. En **Carta**: edita la categoría de bebidas y pon «Se prepara en: **Barra**». La de comida queda en **Cocina**.
2. Ajustes → **Impresoras** → «Añadir impresora»: crea «Barra» (destino Barra) y «Cocina» (destino Cocina).
3. En cada una pulsa **Imprimir en este equipo**. Debe verse «Imprime este equipo».
4. Deja el panel abierto en ese equipo.

**Qué NO hace**: el panel no busca impresoras en la red. Elige entre las impresoras que ya tiene instalado ese ordenador o tableta.

## Escenario 1 · «EasyOrder lleva los pedidos y el cobro» (modo independiente)

Ajustes → Impresoras → **EasyOrder lleva los pedidos y el cobro**.

1. Mesas → abre una mesa → **Tomar pedido**. Añade 2 cervezas y 1 bocadillo. Elige el método de pago.
   Pulsa **Enviar a cocina**. Esperado: salen **dos tickets**, uno en Barra (cervezas) y otro en Cocina (bocadillo), ambos con «Ronda 1».
2. Vuelve a la mesa → **Añadir pedido** → otro bocadillo → **Enviar a cocina**. Esperado: «Ronda 2», un ticket solo en Cocina. «Cuenta de la mesa» suma las dos rondas.
3. En «Rondas enviadas» anula una cerveza con un motivo. Esperado: sale un ticket **ANULACIÓN** en Barra, la línea queda tachada con su motivo y el total baja.
4. Pulsa **Reimprimir** en la ronda 1. Esperado: sale una copia marcada **COPIA**; no aparece otra ronda.
5. Recarga el panel (F5). Esperado: **no** se reimprime nada.
6. Pulsa «Enviar» dos veces seguidas muy rápido en una ronda nueva. Esperado: una sola ronda.
7. Quita la impresora de Barra y envía una bebida. Esperado: aviso «no hay impresora en Barra».

## Escenario 2 · «Convive con mi TPV» (modo convive_tpv)

Ajustes → Impresoras → **Convive con mi TPV**.

1. Mesas: ya no aparece «Tomar pedido». Pedidos: ya no aparece «Nuevo pedido». Esperado.
2. Haz un pedido desde la **carta web** como cliente. Esperado: sale un único ticket con el rótulo **PEDIDO DIGITAL**, origen «WEB» y código E-xxxx (al llegar o al aceptar, según el ajuste «Imprimir los pedidos nuevos…»).
3. Cambia entre «Al llegar» y «Al aceptar» con pedidos ya impresos. Esperado: **no** se imprimen otra vez.
4. Si la impresora es «Con precios»: el ticket de cliente lleva «No es factura; el ticket fiscal lo emite el establecimiento» y ninguna serie.
5. Pedidos → «Pendientes de pasar al TPV»: aparece el pedido. Tras teclearlo en el TPV, pulsa **Pasado al TPV** (referencia opcional). Esperado: desaparece de la lista.
6. Abre el panel en **otro** navegador. Esperado: ese navegador no imprime (solo imprime el equipo titular).

**Qué NO hace**: no se conecta al TPV ni envía nada a sus impresoras. El cobro y la factura siguen en el TPV.

## Qué apuntar si falla

Hora, restaurante de staging, modo elegido, paso y una foto de la pantalla o del ticket.
