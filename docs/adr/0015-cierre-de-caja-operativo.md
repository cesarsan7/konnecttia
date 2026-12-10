# ADR 0015 — Cierre de caja operativo (sin valor fiscal)

- Estado: propuesta implementada en el PR 2 (rama `feat/cierre-caja-operativo`, sobre el PR 1).
- Relacionado: [ADR 0014](0014-comandas-por-rondas-e-impresion-servidor.md).

## Contexto

Los locales sin TPV necesitan cuadrar la caja por turno. Arepas Factory ya factura con su TPV y solo
necesita conciliar lo digital. Verifactu y la facturación están fuera de alcance, pero el diseño no
debe impedirlos después.

## Decisión

1. **Libro de cobros** `pedido_cobro` (cobro/devolución) alimentado por un trigger sobre `pedidos`:
   la caja no depende de que cada ruta se acuerde de anotar el cobro, y nada se edita ni se borra.
2. **Turnos** (`caja_turno`): uno abierto por caja. Los cobros se asignan al turno abierto del local.
3. **Cierres** (`cierre_caja`) numerados por restaurante y tipo, inmutables, con el resumen en JSON
   (la foto del momento). Una corrección es un movimiento nuevo.
4. **Efectivo a ciegas**: el esperado solo se calcula y muestra tras declarar el contado.
5. **Permisos propios**: `cash.view`, `cash.operate`, `cash.close`. El personal abre turno y anota
   movimientos; cerrar es de encargado y propietario.
6. **Impuesto informativo** configurable (`cierre_impuesto_*`), con precios con impuesto incluido.
7. **Modo `convive_tpv`**: solo «Cierre de pedidos digitales», nunca presentado como caja principal.
8. **Sin valor fiscal**: leyenda fija, numeración propia, sin serie fiscal.

## Consecuencias

- Migración `0053` aditiva; el rollback está en su cabecera.
- Un pedido cobrado antes de la migración queda fuera del libro (guarda de legado).
- Con un único tipo de caja por local (principal); varias cajas por local es evolución futura.
