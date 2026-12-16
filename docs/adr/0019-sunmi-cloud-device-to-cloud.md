# ADR 0019 · Impresoras Sunmi Cloud en modo «Device to Cloud»

- Estado: propuesta (PR 6, fase 2a; encadenado sobre el PR 5). Migración `0056`.
- Contexto: el equipo decidió (16/12/2026) trabajar con la **Sunmi NT311** (soporte, entrega e
  idioma en España), descartar el agente local por el puerto 9100 (exige configuración técnica) y
  vender «SaaS + 1 impresora», con las adicionales de pago. Más adelante se probarán la TP80NY
  (food truck) y la TP900i.

## Decisión

1. **Modo «Device to Cloud» (callback), no «Cloud to Cloud».** EasyOrder avisa a la nube de Sunmi
   con el número de serie (SN); la impresora llama a la API a recoger el contenido. **El ticket no
   pasa por Sunmi**: solo viajan el SN, el aviso y los estados.
2. **Tipo `sunmi_cloud` en `impresora.tipo`** (migración `0056`): columnas `sunmi_sn` (único en todo
   el sistema, obligatorio solo en ese tipo), `sunmi_visto_at`, `sunmi_estado`, `sunmi_conectada`,
   `sunmi_avisada_at`. Con su rollback.
3. **Rutas públicas `/sunmi/*`** (una URL base por aplicación de Sunmi):
   `printTicket/getPrintTicketOrderId` (hasta 5 trabajos, `null` si no hay),
   `printTicket/getPrintTicketInfo` (ESC/POS en hexadecimal, **UTF-8**, sin `ESC t`),
   `printTicket/updatePrintTicketStatus` (1 = impreso; otro valor = fallo, vuelve a la cola) y
   `POST /sunmi/status` (conexión, papel, tapa, atasco, cortador).
4. **Autenticación.** Llamadas de la impresora: `sign` = MD5 en mayúsculas de los parámetros
   ordenados + `appkey`, con marca de tiempo de ±10 minutos, comparada en tiempo constante.
   Estados: HMAC-SHA256 en cabeceras. Llamadas nuestras a Sunmi: HMAC-SHA256 de
   cuerpo + appid + timestamp + nonce. Una firma buena con un SN desconocido o desactivado recibe la
   misma respuesta que una mala. La firma MD5 se prueba con el ejemplo oficial de la documentación.
5. **Avisador** (`lib/sunmi-notifier.ts`, cada `SUNMI_NOTIFY_INTERVAL_SECONDS`, 5 s): crea las
   comandas automáticas pendientes y avisa a las impresoras con trabajos; reavisa pasados
   `SUNMI_RENOTIFY_SECONDS` (30 s) si siguen pendientes. Una sola instancia de la API.
6. **Anti-duplicado**: se reutiliza la cola `print_job` (reclamo con plazo, máximo de intentos,
   clave única). Una reimpresión pedida desde la propia impresora devuelve el ticket sin tocar la cola.
7. **Alta**: el panel pide el SN y la API lo **vincula en Sunmi** (`bindShop`, con la sucursal como
   «local» de Sunmi). Si la impresora no es de nuestro canal (error 10071704) no se crea y el panel
   lo explica. Eliminar una Sunmi con historial la desactiva, la desvincula y libera su SN.
8. **Secretos**: `SUNMI_APP_ID` y `SUNMI_APP_KEY` solo como variables de entorno del servidor, una
   aplicación de Sunmi por entorno (staging y producción no comparten claves ni URL de callback).
   Sin ellas la función queda apagada y el panel ofrece la opción desactivada.
9. **Codificación**: el generador ESC/POS tiene modo `utf8` (Sunmi Cloud trata todo el contenido
   como UTF-8 y la página de códigos de la impresora no le afecta) y mantiene `cp858` para
   transportes de bytes.

## Consecuencias y pendientes

- Sin credenciales ni impresora no se puede probar de punta a punta: lo validado es el protocolo
  contra una impresora simulada (`apps/api/test/sunmi.test.ts`).
- **Por verificar con la NT311 real**: código de éxito de la API (la tabla dice 10000, los ejemplos
  `1`; se aceptan ambos), formato exacto de cada tipo de estado (`report_type` 1–4), lista de IP
  autorizadas de Sunmi (la API necesitará IP fija de salida si se activa), € y ñ en UTF-8, firmware
  ≥ 2.7.0 y qué reintenta la impresora tras una caída.
- Sunmi solo permite una URL de callback por aplicación y la API debe ser accesible por internet
  con HTTPS (TLS 1.2/1.3).
- Pendientes de Geonpos/Sunmi: dónde están los servidores de Sunmi para la UE, contrato RGPD y
  transferencia de la unidad a nuestro canal. El ticket no pasa por Sunmi, pero el SN y el local
  vinculado sí.
