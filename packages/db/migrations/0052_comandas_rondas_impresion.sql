-- =============================================================================
-- 0052 · Pedido con varias comandas (rondas) e impresión por destino
--
-- Componente: apps/api (mesas, comandas, impresión) + panel (ventana de mesa, impresoras)
-- Reutiliza:  pedidos, mesa, meseros, menu_category, sucursal, auditoria, pedido_estado_log
-- Riesgo:     medio. Solo añade tablas y una columna con valor por defecto; n8n y el
--             dashboard antiguo no las leen y el flujo de La Isla no cambia. Nada se borra.
--
-- Modelo:
--   · Un pedido de mesa (la cuenta) tiene N comandas (rondas 1, 2, 3…): `pedido_comanda`.
--   · Cada línea enviada vive en `pedido_linea` (comanda, destino, tiempo). `pedidos.items`
--     sigue siendo la copia que leen n8n y el seguimiento.
--   · Cada categoría de la carta tiene un destino de preparación (`menu_category.destino`).
--   · `impresora`: puestos de impresión por local y destino (navegador o CloudPRNT).
--   · `print_job`: un trabajo por comanda, destino e impresora, con clave única (anti-duplicado).
--     Una línea anulada tras enviarse genera un trabajo de tipo «anulacion»; nunca se borra.
--   · `pedido_pasado_tpv`: en modo `convive_tpv`, el pedido digital ya está en el TPV.
--   · `modo_operacion` ('independiente' | 'convive_tpv') en restaurante_config.
--
-- Las comandas y sus líneas no se borran ni se editan (salvo anular una línea): la corrección
-- es un movimiento nuevo. Los trabajos de impresión solo cambian de estado.
--
-- Reversión:
--   DROP TABLE public.pedido_pasado_tpv, public.print_job, public.pedido_linea,
--              public.pedido_comanda, public.impresora;
--   DROP FUNCTION public.fn_comanda_inmutable(), public.fn_linea_inmutable(),
--                 public.fn_check_comanda_tenant();
--   ALTER TABLE public.menu_category DROP COLUMN destino;
--   DELETE FROM public.restaurante_config
--    WHERE config_key IN ('modo_operacion', 'impresion_relevo_segundos', 'impresion_automatica_momento');
--   DELETE FROM public.config_clave
--    WHERE clave IN ('modo_operacion', 'impresion_relevo_segundos', 'impresion_automatica_momento');
-- =============================================================================

-- ---------------------------------------------------------------------------
-- Destino de preparación de cada categoría de la carta
-- ---------------------------------------------------------------------------
ALTER TABLE public.menu_category
  ADD COLUMN destino text NOT NULL DEFAULT 'cocina'
  CHECK (destino IN ('barra', 'cocina'));

COMMENT ON COLUMN public.menu_category.destino IS
  'Puesto de preparación de la categoría: barra o cocina. Cada ronda genera un ticket por destino.';

-- ---------------------------------------------------------------------------
-- Configuración documentada
-- ---------------------------------------------------------------------------
INSERT INTO public.config_clave (clave, descripcion, tipo, unidad, ejemplo, usado_por) VALUES
  ('modo_operacion', 'Cómo convive EasyOrder con el TPV del local: independiente (único sistema: rondas y cierre de caja completos) o convive_tpv (el TPV factura y cobra; EasyOrder solo imprime y concilia los pedidos digitales). Sin valor: independiente.', 'texto', NULL, 'convive_tpv', '{panel-easyorder,api-konnecttia}'),
  ('impresion_relevo_segundos', 'Segundos sin señal del equipo que imprime a partir de los cuales otro equipo en espera toma el relevo de esa impresora. Sin valor: 30.', 'entero', 'segundos', '30', '{api-konnecttia}'),
  ('impresion_automatica_momento', 'Cuándo se imprime sola la comanda de un pedido que no toma el personal: llegar (al entrar) o aceptar (al pulsar Aceptar pedido). Nunca las dos. Sin valor: no se imprime sola.', 'texto', NULL, 'aceptar', '{panel-easyorder,api-konnecttia}');

-- ---------------------------------------------------------------------------
-- Impresoras (puestos de impresión) por local
-- ---------------------------------------------------------------------------
CREATE TABLE public.impresora (
  id               bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  restaurante_id   int4   NOT NULL REFERENCES public.restaurante (id) ON DELETE CASCADE,
  sucursal_id      int4   NOT NULL REFERENCES public.sucursal (id) ON DELETE CASCADE,
  nombre           text   NOT NULL CHECK (length(btrim(nombre)) BETWEEN 1 AND 80),
  tipo             text   NOT NULL DEFAULT 'navegador' CHECK (tipo IN ('navegador', 'cloudprnt')),
  destinos         text[] NOT NULL CHECK (
                     cardinality(destinos) >= 1 AND destinos <@ ARRAY['barra', 'cocina']::text[]),
  papel_mm         smallint NOT NULL DEFAULT 80 CHECK (papel_mm IN (58, 80)),
  copia            text   NOT NULL DEFAULT 'cocina' CHECK (copia IN ('cocina', 'cliente')),
  activa           boolean NOT NULL DEFAULT true,
  -- Equipo (navegador) titular: solo él imprime. Si deja de dar señal, otro toma el relevo.
  equipo_id        text   NULL,
  equipo_nombre    text   NULL,
  equipo_latido_at timestamptz NULL,
  -- CloudPRNT: la impresora se identifica por su MAC y se anuncia sola.
  cloudprnt_mac    text   NULL,
  cloudprnt_visto_at timestamptz NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (restaurante_id, id)
);
CREATE INDEX ix_impresora_local ON public.impresora (restaurante_id, sucursal_id, activa);
CREATE UNIQUE INDEX ux_impresora_cloudprnt_mac ON public.impresora (lower(cloudprnt_mac))
  WHERE cloudprnt_mac IS NOT NULL;

COMMENT ON TABLE public.impresora IS
  'Puestos de impresión de comandas por local y destino. Un equipo titular (navegador) o una impresora CloudPRNT.';

-- ---------------------------------------------------------------------------
-- Comandas (rondas) y líneas
-- ---------------------------------------------------------------------------
CREATE TABLE public.pedido_comanda (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  restaurante_id  int4 NOT NULL REFERENCES public.restaurante (id) ON DELETE CASCADE,
  pedido_id       int4 NOT NULL REFERENCES public.pedidos (id) ON DELETE CASCADE,
  ronda           int4 NOT NULL CHECK (ronda >= 1),
  mesero_id       int4 NULL REFERENCES public.meseros (id) ON DELETE SET NULL,
  enviado_por     text NOT NULL,
  estado          text NOT NULL DEFAULT 'enviada' CHECK (estado IN ('enviada', 'servida')),
  servida_at      timestamptz NULL,
  -- Reenviar la misma ronda (red lenta, doble toque) devuelve la original, no crea otra.
  idempotency_key text NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (pedido_id, ronda)
);
CREATE UNIQUE INDEX ux_pedido_comanda_idempotencia
  ON public.pedido_comanda (restaurante_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE INDEX ix_pedido_comanda_restaurante ON public.pedido_comanda (restaurante_id, created_at DESC);

CREATE TABLE public.pedido_linea (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  restaurante_id  int4 NOT NULL REFERENCES public.restaurante (id) ON DELETE CASCADE,
  pedido_id       int4 NOT NULL REFERENCES public.pedidos (id) ON DELETE CASCADE,
  comanda_id      bigint NOT NULL REFERENCES public.pedido_comanda (id),
  destino         text NOT NULL CHECK (destino IN ('barra', 'cocina')),
  -- «Marchar segundo» (futuro): 1 = primeros, 2 = segundos. NULL = sin tiempo.
  tiempo          smallint NULL CHECK (tiempo IS NULL OR tiempo BETWEEN 1 AND 9),
  menu_item_id    bigint NULL,
  linea           jsonb  NOT NULL,
  total_centimos  int4   NOT NULL CHECK (total_centimos >= 0),
  estado          text   NOT NULL DEFAULT 'activa' CHECK (estado IN ('activa', 'anulada')),
  anulada_at      timestamptz NULL,
  anulada_por     text NULL,
  anulada_motivo  text NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  CHECK ((estado = 'anulada') = (anulada_at IS NOT NULL))
);
CREATE INDEX ix_pedido_linea_pedido ON public.pedido_linea (pedido_id, comanda_id);

COMMENT ON TABLE public.pedido_linea IS
  'Líneas enviadas en cada comanda. Nunca se borran: una línea anulada queda marcada y genera un ticket de anulación.';

-- La comanda y la línea deben ser del mismo restaurante y pedido que su fila.
CREATE FUNCTION public.fn_check_comanda_tenant() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.pedidos p WHERE p.id = NEW.pedido_id AND p.restaurante_id = NEW.restaurante_id
  ) THEN
    RAISE EXCEPTION 'El pedido % es de otro restaurante', NEW.pedido_id;
  END IF;
  IF TG_TABLE_NAME = 'pedido_linea' THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.pedido_comanda c
      WHERE  c.id = NEW.comanda_id AND c.pedido_id = NEW.pedido_id AND c.restaurante_id = NEW.restaurante_id
    ) THEN
      RAISE EXCEPTION 'La comanda % no pertenece al pedido %', NEW.comanda_id, NEW.pedido_id;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_pedido_comanda_tenant
  BEFORE INSERT OR UPDATE ON public.pedido_comanda
  FOR EACH ROW EXECUTE FUNCTION public.fn_check_comanda_tenant();
CREATE TRIGGER trg_pedido_linea_tenant
  BEFORE INSERT OR UPDATE ON public.pedido_linea
  FOR EACH ROW EXECUTE FUNCTION public.fn_check_comanda_tenant();

-- Inmutabilidad: de una comanda solo cambia el estado a «servida»; de una línea, solo se anula.
CREATE FUNCTION public.fn_comanda_inmutable() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    -- El borrado en cascada de un pedido (borrar el restaurante) sí está permitido.
    IF EXISTS (SELECT 1 FROM public.pedidos p WHERE p.id = OLD.pedido_id) THEN
      RAISE EXCEPTION 'Una comanda no se puede borrar';
    END IF;
    RETURN OLD;
  END IF;
  IF (NEW.pedido_id, NEW.ronda, NEW.restaurante_id, NEW.enviado_por, NEW.created_at, NEW.mesero_id)
     IS DISTINCT FROM
     (OLD.pedido_id, OLD.ronda, OLD.restaurante_id, OLD.enviado_por, OLD.created_at, OLD.mesero_id) THEN
    RAISE EXCEPTION 'Una comanda enviada no se puede modificar';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_pedido_comanda_inmutable
  BEFORE UPDATE OR DELETE ON public.pedido_comanda
  FOR EACH ROW EXECUTE FUNCTION public.fn_comanda_inmutable();

CREATE FUNCTION public.fn_linea_inmutable() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF EXISTS (SELECT 1 FROM public.pedidos p WHERE p.id = OLD.pedido_id) THEN
      RAISE EXCEPTION 'Una línea enviada no se puede borrar: anúlala';
    END IF;
    RETURN OLD;
  END IF;
  IF OLD.estado = 'anulada' THEN
    RAISE EXCEPTION 'Una línea anulada no se puede modificar';
  END IF;
  IF (NEW.pedido_id, NEW.comanda_id, NEW.restaurante_id, NEW.destino, NEW.linea,
      NEW.total_centimos, NEW.created_at, NEW.tiempo, NEW.menu_item_id)
     IS DISTINCT FROM
     (OLD.pedido_id, OLD.comanda_id, OLD.restaurante_id, OLD.destino, OLD.linea,
      OLD.total_centimos, OLD.created_at, OLD.tiempo, OLD.menu_item_id) THEN
    RAISE EXCEPTION 'Una línea enviada no se puede editar: anúlala y añade otra';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_pedido_linea_inmutable
  BEFORE UPDATE OR DELETE ON public.pedido_linea
  FOR EACH ROW EXECUTE FUNCTION public.fn_linea_inmutable();

-- ---------------------------------------------------------------------------
-- Trabajos de impresión (cola del servidor)
-- ---------------------------------------------------------------------------
CREATE TABLE public.print_job (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  restaurante_id  int4 NOT NULL REFERENCES public.restaurante (id) ON DELETE CASCADE,
  sucursal_id     int4 NOT NULL REFERENCES public.sucursal (id) ON DELETE CASCADE,
  pedido_id       int4 NOT NULL REFERENCES public.pedidos (id) ON DELETE CASCADE,
  comanda_id      bigint NULL REFERENCES public.pedido_comanda (id),
  linea_id        bigint NULL REFERENCES public.pedido_linea (id),
  impresora_id    bigint NOT NULL REFERENCES public.impresora (id) ON DELETE CASCADE,
  destino         text   NOT NULL CHECK (destino IN ('barra', 'cocina')),
  tipo            text   NOT NULL CHECK (tipo IN ('comanda', 'anulacion', 'copia')),
  -- Clave única: (pedido, comanda, destino, impresora, tipo, línea, nº de copia).
  -- Reenviar o recargar nunca crea otro trabajo; una reimpresión manual lleva su propio nº.
  clave           text   NOT NULL UNIQUE,
  copia_n         int4   NOT NULL DEFAULT 0,
  estado          text   NOT NULL DEFAULT 'pendiente' CHECK (estado IN ('pendiente', 'reclamado', 'impreso', 'error')),
  intentos        int4   NOT NULL DEFAULT 0,
  reclamado_por   text   NULL,
  reclamado_at    timestamptz NULL,
  impreso_at      timestamptz NULL,
  error           text   NULL,
  creado_por      text   NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ix_print_job_cola ON public.print_job (impresora_id, estado, id);
CREATE INDEX ix_print_job_pedido ON public.print_job (restaurante_id, pedido_id);

COMMENT ON TABLE public.print_job IS
  'Cola de impresión del servidor: un trabajo por comanda, destino e impresora, con clave única (anti-duplicado).';

-- ---------------------------------------------------------------------------
-- Pedidos digitales pasados al TPV (modo convive_tpv)
-- ---------------------------------------------------------------------------
CREATE TABLE public.pedido_pasado_tpv (
  pedido_id       int4 PRIMARY KEY REFERENCES public.pedidos (id) ON DELETE CASCADE,
  restaurante_id  int4 NOT NULL REFERENCES public.restaurante (id) ON DELETE CASCADE,
  referencia      text NULL CHECK (referencia IS NULL OR length(referencia) <= 80),
  marcado_por     text NOT NULL,
  marcado_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ix_pedido_pasado_tpv_restaurante ON public.pedido_pasado_tpv (restaurante_id, marcado_at DESC);

COMMENT ON TABLE public.pedido_pasado_tpv IS
  'Pedido digital que el local ya ha pasado a su TPV (referencia opcional, quién y cuándo). Para conciliar el cierre.';

-- ---------------------------------------------------------------------------
-- Permisos de base de datos (solo si existen los roles de servicio)
-- ---------------------------------------------------------------------------
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'konnecttia_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON public.impresora, public.print_job,
      public.pedido_pasado_tpv TO konnecttia_app;
    GRANT SELECT, INSERT, UPDATE ON public.pedido_comanda, public.pedido_linea TO konnecttia_app;
    GRANT USAGE, SELECT ON SEQUENCE public.impresora_id_seq, public.print_job_id_seq,
      public.pedido_comanda_id_seq, public.pedido_linea_id_seq TO konnecttia_app;
  END IF;
END
$$;
