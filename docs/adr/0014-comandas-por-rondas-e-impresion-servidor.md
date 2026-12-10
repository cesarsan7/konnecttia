# ADR 0014 — Comandas por rondas, impresión en servidor y modo de operación

- Estado: propuesta implementada en el PR 1 (rama `feat/comandas-rondas-impresion`).
- Relacionado: [ADR 0003](0003-acceso-modulos-y-rbac.md) (módulos y roles).

## Contexto

El cliente piloto (Arepas Factory, Arrecife) ya factura y cobra con su TPV (HioPOS Cloud). Otros
locales no tienen TPV y quieren que EasyOrder lleve la mesa. Hasta ahora cada «Añadir pedido» de una
mesa era un pedido distinto, las líneas vivían solo en `pedidos.items` (JSON), no existía el concepto
de comanda por ronda ni de destino (barra/cocina) y la impresión automática dependía de que el
navegador estuviera abierto (localStorage), con riesgo de imprimir dos veces o de no imprimir.

## Decisión

1. **Una cuenta por mesa, con rondas**: un pedido abierto por mesa y N comandas (`pedido_comanda`).
   Las líneas pasan a `pedido_linea` (con destino y estado `activa`/`anulada`); `pedidos.items` se
   mantiene como copia para n8n y el seguimiento.
2. **Destino por categoría** (`menu_category.destino`). Una ronda genera un ticket por destino.
3. **Impresión en servidor** (`print_job`) con clave única: la anti-duplicación es una restricción de
   base de datos, no una convención del cliente. El navegador titular reclama trabajos con
   `FOR UPDATE SKIP LOCKED`; si deja de dar señal, otro equipo toma el relevo.
4. **Inmutabilidad**: comandas y líneas no se editan ni se borran (triggers); anular es un estado con
   motivo, quién y cuándo, y genera su ticket de ANULACIÓN.
5. **`modo_operacion`** (`independiente` | `convive_tpv`): cada pedido se imprime y se cobra en un
   solo sistema. No se asume integración con el TPV ni se envían trabajos a sus impresoras.
6. **Sin valor fiscal**: ningún ticket lleva serie ni numeración fiscal. Comandas, anulaciones y
   cierres no se borran ni se editan, para no impedir una futura facturación (Verifactu fuera de alcance).

## Consecuencias

- La migración 0052 es aditiva y compatible; el despliegue anterior sigue funcionando con ella.
- Reversión: el comentario de cabecera de la migración incluye el rollback.
- Pendiente: CloudPRNT (PR 3), cierre de caja (PR 2), `pedido_cobro` y permiso propio de caja.
