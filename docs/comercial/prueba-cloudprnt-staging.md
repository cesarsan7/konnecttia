# Prueba en staging: impresora Star con CloudPRNT

Guía para el equipo comercial. **Siempre en staging.** Necesitas una impresora Star compatible con
CloudPRNT (por ejemplo mC-Print3 o TSP143IV LAN) con salida a internet. Las impresoras del TPV del
cliente (HioPOS SOL801) **no** se usan.

## Escenario 1 · EasyOrder lleva los pedidos y el cobro

1. Ajustes → Impresoras → **Añadir impresora** → Conexión «Impresora Star con CloudPRNT», destino Cocina.
2. Copia la **URL** que aparece (solo se muestra una vez).
3. En la impresora (página web de configuración, «CloudPRNT»): activa CloudPRNT y pega la URL en *Server URL*.
4. Espera unos segundos. Esperado: la impresora aparece **Conectada** y «Detectada: <su MAC>».
5. Mesas → envía una ronda con un producto de cocina. Esperado: sale **un** ticket «COCINA» con la ronda.
6. Recarga el panel y reinicia la impresora. Esperado: no se reimprime nada.
7. Apaga la impresora, envía una ronda, enciéndela. Esperado: el ticket sale al volver (queda en cola).
8. «Nueva URL» → confirma. Esperado: la impresora deja de imprimir hasta que le pongas la URL nueva.

## Escenario 2 · Convive con mi TPV

1. Mismo alta de impresora; modo «Convive con mi TPV».
2. Haz un pedido desde la carta web. Esperado: sale un ticket con **PEDIDO DIGITAL**, el origen y el código E-xxxx.
3. Con copia «Cliente»: lleva «No es factura; el ticket fiscal lo emite el establecimiento».

## Qué NO hace

No busca impresoras en tu red (la impresora se anuncia sola). No imprime acentos ni «€» (salen sin
acento y «EUR»). Si algo falla, apunta hora, modelo de impresora, el estado que muestra el panel y una foto del ticket.
