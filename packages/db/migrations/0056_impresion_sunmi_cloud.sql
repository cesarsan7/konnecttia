-- =============================================================================
-- 0056 · Impresoras Sunmi Cloud (modo «Device to Cloud»)
--
-- Componente: apps/api (rutas que llama la impresora, avisador, receptor de estados) + panel
--             (Ajustes → Impresoras).
-- Reutiliza:  `impresora` (tipo, 0052) y la cola `print_job` con su clave única anti-duplicado.
-- Tablas:     solo `impresora`: amplía el CHECK de `tipo` con 'sunmi_cloud' y añade 5 columnas NULL
--             (número de serie, último contacto, último estado, conexión y último aviso).
-- Riesgo:     bajo. Sin impresoras de tipo sunmi_cloud no cambia nada. No toca `print_job`.
-- Fase:       MVP (fase 2a del plan de impresión con la Sunmi NT311).
--
-- Cómo funciona: EasyOrder avisa a la nube de Sunmi («hay un pedido») con el número de serie de la
-- impresora; la impresora llama entonces a nuestro servidor y pide el contenido. El contenido del
-- ticket NO pasa por Sunmi. Cada impresora se identifica por su número de serie (SN), que es único
-- en todo el sistema: una unidad solo puede pertenecer a un local.
--
-- ROLLBACK (las impresoras sunmi_cloud se desactivan y pasan a 'navegador'; sus trabajos quedan):
--   UPDATE public.impresora SET tipo = 'navegador', activa = false WHERE tipo = 'sunmi_cloud';
--   DROP INDEX IF EXISTS public.ux_impresora_sunmi_sn;
--   ALTER TABLE public.impresora DROP CONSTRAINT IF EXISTS impresora_sunmi_sn_check,
--                                DROP COLUMN IF EXISTS sunmi_sn,
--                                DROP COLUMN IF EXISTS sunmi_visto_at,
--                                DROP COLUMN IF EXISTS sunmi_estado,
--                                DROP COLUMN IF EXISTS sunmi_conectada,
--                                DROP COLUMN IF EXISTS sunmi_avisada_at;
--   ALTER TABLE public.impresora DROP CONSTRAINT IF EXISTS impresora_tipo_check;
--   ALTER TABLE public.impresora ADD CONSTRAINT impresora_tipo_check
--     CHECK (tipo IN ('navegador', 'cloudprnt'));
-- =============================================================================

ALTER TABLE public.impresora DROP CONSTRAINT IF EXISTS impresora_tipo_check;
ALTER TABLE public.impresora ADD CONSTRAINT impresora_tipo_check
  CHECK (tipo IN ('navegador', 'cloudprnt', 'sunmi_cloud'));

ALTER TABLE public.impresora
  ADD COLUMN IF NOT EXISTS sunmi_sn text NULL,
  ADD COLUMN IF NOT EXISTS sunmi_visto_at timestamptz NULL,
  ADD COLUMN IF NOT EXISTS sunmi_estado text NULL,
  ADD COLUMN IF NOT EXISTS sunmi_conectada boolean NULL,
  ADD COLUMN IF NOT EXISTS sunmi_avisada_at timestamptz NULL;

-- Una impresora sunmi_cloud lleva su SN; las demás no.
ALTER TABLE public.impresora ADD CONSTRAINT impresora_sunmi_sn_check
  CHECK ((tipo = 'sunmi_cloud') = (sunmi_sn IS NOT NULL)
         AND (sunmi_sn IS NULL OR sunmi_sn ~ '^[A-Za-z0-9]{6,40}$'));

CREATE UNIQUE INDEX IF NOT EXISTS ux_impresora_sunmi_sn
  ON public.impresora (upper(sunmi_sn))
  WHERE sunmi_sn IS NOT NULL;

COMMENT ON COLUMN public.impresora.sunmi_sn IS
  'Número de serie de la impresora Sunmi (etiqueta de la caja o hoja de red). Único en todo el sistema.';
COMMENT ON COLUMN public.impresora.sunmi_visto_at IS
  'Última vez que la impresora Sunmi llamó a la API o informó de su estado.';
COMMENT ON COLUMN public.impresora.sunmi_estado IS
  'Último estado informado por Sunmi: ok, sin_papel, papel_por_acabar, tapa_abierta, atasco, fallo_cortador.';
COMMENT ON COLUMN public.impresora.sunmi_conectada IS
  'Último aviso de conexión de Sunmi (true = en línea, false = desconectada). Puede tardar unos minutos.';
COMMENT ON COLUMN public.impresora.sunmi_avisada_at IS
  'Último aviso «hay un pedido» enviado a Sunmi; limita los reintentos del avisador.';
