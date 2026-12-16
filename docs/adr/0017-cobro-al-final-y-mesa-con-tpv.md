# ADR 0017 · Cobro al final en mesa y mesa con EasyOrder aunque haya TPV

- Estado: propuesta (PR 4, encadenado sobre el PR de CloudPRNT)
- Contexto: en mesa la gente pide primero y paga al final; y un local con TPV propio (Arepas
  Factory) quiere que el mesero tome la mesa en EasyOrder y la comanda salga impresa.

## Decisión

1. **Método de pago opcional solo en mesa** (pedido de mesa y rondas). El pedido nace con
   `metodo_pago` NULL y `estado_pago` «pendiente»: no se puede entregar hasta cobrarlo. Al cobrar
   (`PATCH /orders/:id/pago`) se indica el método; un método ya guardado no se pisa. El trigger del
   libro de cobros registra el método elegido. Teléfono, mostrador y web siguen exigiéndolo.
2. **`mesa_en_convive_tpv`** (clave de `restaurante_config`, por defecto apagada): en
   `convive_tpv` habilita pedidos de mesa y rondas. El cobro lo hace el TPV: `estado_pago` =
   «no_aplica», no hay método, y el pedido entra en «Pasado al TPV» y en el cierre de pedidos
   digitales (canal `mostrador` añadido a `tpvChannels`). Teléfono y mostrador siguen desactivados.
3. Regla intacta: cada pedido se imprime y se cobra en un solo sistema; sin facturas ni serie fiscal.

## Consecuencias

- Sin tablas nuevas; la migración 0055 solo documenta la clave en `config_clave`.
- Rollback: borrar la fila de `config_clave` (ver cabecera de la migración) o dejar la opción apagada.
- Pedido del cliente por QR: sin cambios (ya existe como canal `qr`).
