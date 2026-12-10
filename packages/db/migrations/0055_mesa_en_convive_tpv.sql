-- =============================================================================
-- 0055 · Pedidos de mesa con EasyOrder también cuando se convive con el TPV
--
-- Componente: configuración (`restaurante_config`) y su documentación (`config_clave`).
-- Reutiliza:  `modo_operacion` (0052). No crea tablas ni toca datos: solo documenta la clave.
-- Riesgo:     ninguno sobre datos. Sin valor (o distinto de true) el comportamiento no cambia.
-- Fase:       MVP.
--
-- ROLLBACK:
--   DELETE FROM public.restaurante_config WHERE config_key = 'mesa_en_convive_tpv';
--   DELETE FROM public.config_clave WHERE clave = 'mesa_en_convive_tpv';
-- =============================================================================

INSERT INTO public.config_clave (clave, descripcion, tipo, unidad, ejemplo, usado_por) VALUES
  ('mesa_en_convive_tpv', 'Solo con modo_operacion = convive_tpv: permite que el mesero (o el cliente en la mesa) tome los pedidos de mesa con EasyOrder y que se impriman en cocina y barra. La cuenta se cobra en el TPV: los pedidos entran en «Pasado al TPV». Sin valor: false (la mesa se toma en el TPV).', 'booleano', NULL, 'true', '{panel-easyorder,api-konnecttia}')
ON CONFLICT (clave) DO NOTHING;
