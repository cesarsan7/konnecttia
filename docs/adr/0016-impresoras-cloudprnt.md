# ADR 0016 — Impresoras CloudPRNT

- Estado: propuesta implementada en el PR 3 (rama `feat/impresion-cloudprnt`, sobre el PR 2).
- Relacionado: [ADR 0014](0014-comandas-por-rondas-e-impresion-servidor.md).

## Contexto

El navegador no puede abrir el puerto 9100 ni buscar impresoras en la red, y el servidor está en
internet, fuera de la LAN del local. La impresión por navegador obliga a dejar un equipo abierto.

## Decisión

1. **CloudPRNT**: la impresora sondea al servidor y este responde si hay trabajo. Es la única forma de
   imprimir sin equipo y sin que el servidor entre en la red del cliente.
2. **Autenticación por URL secreta** (256 bits, solo su hash en base de datos) más **MAC fijada** en la
   primera llamada. Es lo que permiten las impresoras Star (URL configurable, sin cabeceras propias).
3. **Misma cola** `print_job` que el navegador: la anti-duplicación sigue siendo una restricción de
   base de datos. Cada tipo de impresora solo reclama sus trabajos.
4. **Formato** Star Document Markup con reserva `text/plain`; texto saneado y en ASCII.
5. **Descubrimiento**: no se escanea la red. «Detectada» significa que la impresora se anunció con su MAC.

## Consecuencias

- Migración `0054` aditiva; rollback en su cabecera. Sin impresoras CloudPRNT nada cambia.
- Quien tenga la URL puede pedir tickets: se muestra una vez y se rota con «Nueva URL».
- Pendiente de validar con una Star real: página de códigos (hoy ASCII), corte parcial y márgenes.
- Posible evolución: puente local para ESC/POS por red, y estado de papel/tapa en el panel.
