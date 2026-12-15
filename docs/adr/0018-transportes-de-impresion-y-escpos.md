# ADR 0018 · Transportes de impresión intercambiables y generador ESC/POS

- Estado: propuesta (PR 5, fase 1; encadenado sobre el PR 4)
- Contexto: EasyOrder imprime hoy por navegador (equipo designado) y por Star CloudPRNT. Se quiere
  poder añadir la Sunmi NT311 (nube de Sunmi) sin atar el producto a un fabricante: cada impresora
  de un local usa el transporte que convenga.

## Decisión

1. **El transporte es `impresora.tipo`** (ya existe desde 0052: `navegador`, `cloudprnt`). No se
   añade ninguna columna ni migración en esta fase. Un tipo nuevo (`sunmi_cloud`) se añadirá en la
   fase 2, junto con su adaptador, para que nadie pueda crear una impresora que aún no imprime.
2. **El contenido del ticket es independiente del transporte.** `lib/ticket-rows.ts` construye filas
   neutras (texto y estilo) a partir de `JobTicket`; cada transporte las codifica:
   - `cloudprnt-markup.ts`: Star Markup y texto plano (sin cambios de salida; pruebas existentes).
   - `escpos.ts` (nuevo): bytes ESC/POS en página de códigos **CP858** (`€`, tildes, `ñ`, `¿`, `¡`).
3. **Seguridad:** los textos de clientes se limpian de caracteres de control (ESC, GS, saltos) antes
   de codificarse; una nota no puede inyectar órdenes (corte, apertura de cajón).
4. El generador ESC/POS también sirve para el agente local.

## Consecuencias

- Sin migración ni cambios de comportamiento en CloudPRNT: se verifica con sus 14 pruebas.
- Pendiente para la fase 2 (requiere cuenta de socio y claves de Sunmi, y una NT311): adaptador de la
  API en la nube de Sunmi, vinculación por número de serie, estados y el tipo `sunmi_cloud`.
- Por verificar en impresora real: que la NT311 acepte `ESC t 19` (CP858) y muestre `€` y `ñ`.
