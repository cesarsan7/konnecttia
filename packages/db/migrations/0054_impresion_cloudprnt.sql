-- =============================================================================
-- 0054 · Impresoras CloudPRNT (la impresora consulta al servidor)
--
-- Componente: apps/api (ruta pública /cloudprnt/:token) + panel (Ajustes → Impresoras)
-- Reutiliza:  `impresora` (tipo, cloudprnt_mac, cloudprnt_visto_at, 0052) y la cola `print_job`.
-- Riesgo:     bajo. Solo añade dos columnas NULL a `impresora` y un índice. Los trabajos de las
--             impresoras CloudPRNT ya se creaban en la cola (con la misma clave única anti-duplicado);
--             hasta ahora nadie los reclamaba.
-- Fase:       MVP (PR 3). Detrás de crear una impresora de tipo cloudprnt: sin ellas no cambia nada.
--
-- Seguridad: la impresora llama a una URL con un secreto aleatorio (`/cloudprnt/<token>`). Solo se
-- guarda el hash SHA-256; el token se muestra una vez al crear o regenerar. La primera consulta fija
-- la MAC de la impresora («detectada»); desde entonces ese token solo vale desde esa MAC.
--
-- ROLLBACK:
--   DROP INDEX IF EXISTS public.ux_impresora_cloudprnt_token;
--   ALTER TABLE public.impresora DROP COLUMN IF EXISTS cloudprnt_token_hash,
--                                DROP COLUMN IF EXISTS cloudprnt_estado;
-- =============================================================================

ALTER TABLE public.impresora
  ADD COLUMN IF NOT EXISTS cloudprnt_token_hash text NULL,
  ADD COLUMN IF NOT EXISTS cloudprnt_estado text NULL;

CREATE UNIQUE INDEX IF NOT EXISTS ux_impresora_cloudprnt_token
  ON public.impresora (cloudprnt_token_hash)
  WHERE cloudprnt_token_hash IS NOT NULL;

COMMENT ON COLUMN public.impresora.cloudprnt_token_hash IS
  'SHA-256 (hex) del secreto de la URL CloudPRNT de esta impresora. El secreto nunca se guarda.';
COMMENT ON COLUMN public.impresora.cloudprnt_estado IS
  'Último estado que informó la impresora (p. ej. "200 OK", "Cover Open", "Out of Paper").';
