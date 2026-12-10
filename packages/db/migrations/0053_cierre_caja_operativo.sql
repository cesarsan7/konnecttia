-- =============================================================================
-- 0053 · Cierre de caja operativo (SIN valor fiscal)
--
-- Componente: apps/api (caja, turnos, cierres) + panel (pantalla «Caja») + base de datos
-- Reutiliza:  pedidos (estado, estado_pago, total, metodo_pago, sucursal_id, mesero_id),
--             pedido_linea (0052), sucursal, restaurante_config / config_clave (valor_inicial, 0051),
--             auditoria, el rol/permiso de 0001 y el modo `modo_operacion` de 0052.
-- Riesgo:     medio-bajo. Solo añade tablas, permisos y un trigger SECURITY DEFINER sobre `pedidos`
--             que NO cambia ninguna columna del pedido: solo anota cobros en un libro aparte.
--             Si el trigger fallara, el UPDATE del pedido fallaría; por eso solo lee y escribe en
--             tablas propias y se probó con pedidos legados (no los toca).
-- Fase:       MVP.
--
-- Qué NO es: no emite facturas simplificadas ni numeración fiscal ni Z fiscal (Verifactu queda
-- fuera). Es un cierre operativo interno: «CIERRE OPERATIVO - SIN VALOR FISCAL». Se diseña para
-- no impedir una facturación futura: ningún cobro, movimiento ni cierre se borra o se edita
-- (la corrección es un movimiento nuevo), con numeración correlativa propia y autor y hora.
--
-- Modelo:
--   · `caja`              caja registradora de un local (una principal por defecto, se crea al abrir).
--   · `caja_turno`        turno de una caja: apertura (fondo y fianza), abierto → cerrado.
--   · `caja_movimiento`   entradas y salidas de efectivo con motivo (inmutables).
--   · `pedido_cobro`      libro de cobros: cada cambio de lo cobrado de un pedido es una fila nueva
--                         (cobro, o devolución si el pedido se cancela o baja de importe). Lo registra
--                         un trigger sobre `pedidos`, así cubre panel, web y n8n sin tocar su código.
--   · `cierre_caja`       cierre numerado e inmutable (turno, día o «pedidos digitales»).
--   · `cierre_caja_contador` correlativo por restaurante y tipo, sin huecos ni repeticiones.
--
-- Cuándo cuenta un cobro: cuando el pedido pasa a estado_pago «pagado», o, si no tiene cobro
-- diferido (estado_pago «no_aplica»), cuando llega a «entregado». Un pedido cancelado o expirado
-- no cuenta. Los pedidos ya cobrados antes de esta migración NO se registran (legado).
--
-- Reversión (en este orden):
--   DROP TRIGGER trg_pedido_cobro_registrar ON public.pedidos;
--   DROP FUNCTION public.fn_pedido_cobro_registrar();
--   DROP TABLE public.cierre_caja, public.cierre_caja_contador, public.pedido_cobro,
--              public.caja_movimiento, public.caja_turno, public.caja;
--   DROP FUNCTION public.fn_caja_inmutable(), public.fn_cobro_inmutable(),
--                 public.fn_caja_turno_inmutable(), public.fn_caja_movimiento_check();
--   DELETE FROM public.rol_permiso WHERE permiso_code IN ('cash.view', 'cash.operate', 'cash.close');
--   DELETE FROM public.permiso WHERE code IN ('cash.view', 'cash.operate', 'cash.close');
--   DELETE FROM public.restaurante_config WHERE config_key IN
--     ('cierre_impuesto_nombre', 'cierre_impuesto_porcentaje');
--   DELETE FROM public.config_clave WHERE clave IN
--     ('cierre_impuesto_nombre', 'cierre_impuesto_porcentaje');
-- =============================================================================

-- ---------------------------------------------------------------------------
-- Permisos (módulo de pedidos: no hay módulo de pago nuevo)
-- ---------------------------------------------------------------------------
INSERT INTO public.permiso (code, modulo_code) VALUES
  ('cash.view', 'core.orders'),
  ('cash.operate', 'core.orders'),
  ('cash.close', 'core.orders');

INSERT INTO public.rol_permiso (rol_id, permiso_code)
SELECT r.id, v.permiso_code
FROM (VALUES
  ('owner', 'cash.view'),
  ('owner', 'cash.operate'),
  ('owner', 'cash.close'),
  ('manager', 'cash.view'),
  ('manager', 'cash.operate'),
  ('manager', 'cash.close'),
  ('staff', 'cash.view'),
  ('staff', 'cash.operate')
) AS v(rol_code, permiso_code)
JOIN public.rol r ON r.code = v.rol_code AND r.restaurante_id IS NULL;

-- ---------------------------------------------------------------------------
-- Configuración documentada (el impuesto no está en el código)
-- ---------------------------------------------------------------------------
INSERT INTO public.config_clave (clave, descripcion, tipo, unidad, ejemplo, usado_por, valor_inicial) VALUES
  ('cierre_impuesto_nombre', 'Nombre del impuesto indirecto que se desglosa en el cierre de caja (informativo, sin valor fiscal): IGIC, IVA… Los precios de la carta se entienden con el impuesto incluido. Sin valor: el cierre no desglosa impuestos.', 'texto', NULL, 'IGIC', '{panel-easyorder,api-konnecttia}', 'IGIC'),
  ('cierre_impuesto_porcentaje', 'Porcentaje del impuesto que se desglosa en el cierre de caja (base y cuota, informativo). Sin valor: el cierre no desglosa impuestos.', 'decimal', '%', '7', '{panel-easyorder,api-konnecttia}', '7');

INSERT INTO public.restaurante_config (restaurante_id, config_key, config_value, description)
SELECT r.id, c.clave, c.valor_inicial, c.descripcion
FROM   public.restaurante r
CROSS  JOIN public.config_clave c
WHERE  c.clave IN ('cierre_impuesto_nombre', 'cierre_impuesto_porcentaje')
ON CONFLICT (config_key, restaurante_id) DO NOTHING;

-- ---------------------------------------------------------------------------
-- Cajas y turnos
-- ---------------------------------------------------------------------------
CREATE TABLE public.caja (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  restaurante_id  int4 NOT NULL REFERENCES public.restaurante (id) ON DELETE CASCADE,
  sucursal_id     int4 NOT NULL REFERENCES public.sucursal (id),
  nombre          text NOT NULL CHECK (length(btrim(nombre)) BETWEEN 1 AND 60),
  es_principal    boolean NOT NULL DEFAULT false,
  activa          boolean NOT NULL DEFAULT true,
  created_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (sucursal_id, nombre)
);
CREATE UNIQUE INDEX ux_caja_principal ON public.caja (sucursal_id) WHERE es_principal;
CREATE INDEX ix_caja_restaurante ON public.caja (restaurante_id, sucursal_id);

COMMENT ON TABLE public.caja IS
  'Caja registradora de un local. Los cobros se anotan en el turno abierto de la caja principal del local.';

CREATE TABLE public.caja_turno (
  id               bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  restaurante_id   int4   NOT NULL REFERENCES public.restaurante (id) ON DELETE CASCADE,
  sucursal_id      int4   NOT NULL REFERENCES public.sucursal (id),
  caja_id          bigint NOT NULL REFERENCES public.caja (id),
  estado           text   NOT NULL DEFAULT 'abierto' CHECK (estado IN ('abierto', 'cerrado')),
  fondo_centimos   int    NOT NULL DEFAULT 0 CHECK (fondo_centimos >= 0),
  fianza_centimos  int    NOT NULL DEFAULT 0 CHECK (fianza_centimos >= 0),
  abierto_por      text   NOT NULL,
  abierto_at       timestamptz NOT NULL DEFAULT now(),
  cerrado_por      text   NULL,
  cerrado_at       timestamptz NULL,
  CHECK ((estado = 'cerrado') = (cerrado_at IS NOT NULL))
);
-- Un solo turno abierto por caja.
CREATE UNIQUE INDEX ux_caja_turno_abierto ON public.caja_turno (caja_id) WHERE estado = 'abierto';
CREATE INDEX ix_caja_turno_local ON public.caja_turno (restaurante_id, sucursal_id, abierto_at DESC);

COMMENT ON TABLE public.caja_turno IS
  'Turno de una caja: fondo de cambio y fianza al abrir. Una vez cerrado no se modifica.';
COMMENT ON COLUMN public.caja_turno.fianza_centimos IS
  'Efectivo que ya estaba en caja al abrir y no es fondo de cambio. Cuenta en el efectivo esperado.';

CREATE TABLE public.caja_movimiento (
  id               bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  restaurante_id   int4   NOT NULL REFERENCES public.restaurante (id) ON DELETE CASCADE,
  turno_id         bigint NOT NULL REFERENCES public.caja_turno (id),
  tipo             text   NOT NULL CHECK (tipo IN ('entrada', 'salida')),
  importe_centimos int    NOT NULL CHECK (importe_centimos > 0),
  motivo           text   NOT NULL CHECK (length(btrim(motivo)) BETWEEN 3 AND 200),
  creado_por       text   NOT NULL,
  created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ix_caja_movimiento_turno ON public.caja_movimiento (turno_id);

COMMENT ON TABLE public.caja_movimiento IS
  'Entradas y salidas de efectivo de un turno, con motivo. No se editan ni se borran: se corrige con otro movimiento.';

-- ---------------------------------------------------------------------------
-- Libro de cobros de los pedidos
-- ---------------------------------------------------------------------------
CREATE TABLE public.pedido_cobro (
  id               bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  restaurante_id   int4   NOT NULL REFERENCES public.restaurante (id) ON DELETE CASCADE,
  sucursal_id      int4   NOT NULL REFERENCES public.sucursal (id),
  pedido_id        int4   NOT NULL REFERENCES public.pedidos (id) ON DELETE CASCADE,
  turno_id         bigint NULL REFERENCES public.caja_turno (id),
  tipo             text   NOT NULL CHECK (tipo IN ('cobro', 'devolucion')),
  metodo           text   NOT NULL,
  importe_centimos int    NOT NULL CHECK (importe_centimos > 0),
  creado_por       text   NOT NULL,
  created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ix_pedido_cobro_pedido ON public.pedido_cobro (pedido_id);
CREATE INDEX ix_pedido_cobro_turno ON public.pedido_cobro (turno_id);
CREATE INDEX ix_pedido_cobro_local ON public.pedido_cobro (restaurante_id, sucursal_id, created_at);

COMMENT ON TABLE public.pedido_cobro IS
  'Libro de cobros: cada cambio de lo cobrado de un pedido es una fila (cobro o devolución). Lo escribe el trigger de pedidos; no se edita.';

-- ---------------------------------------------------------------------------
-- Cierres
-- ---------------------------------------------------------------------------
CREATE TABLE public.cierre_caja_contador (
  restaurante_id int4 NOT NULL REFERENCES public.restaurante (id) ON DELETE CASCADE,
  tipo           text NOT NULL CHECK (tipo IN ('turno', 'dia', 'digital')),
  ultimo         int  NOT NULL DEFAULT 0,
  PRIMARY KEY (restaurante_id, tipo)
);

CREATE TABLE public.cierre_caja (
  id                 bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  restaurante_id     int4   NOT NULL REFERENCES public.restaurante (id) ON DELETE CASCADE,
  sucursal_id        int4   NOT NULL REFERENCES public.sucursal (id),
  tipo               text   NOT NULL CHECK (tipo IN ('turno', 'dia', 'digital')),
  numero             int    NOT NULL CHECK (numero > 0),
  caja_id            bigint NULL REFERENCES public.caja (id),
  turno_id           bigint NULL REFERENCES public.caja_turno (id),
  fecha              date   NOT NULL,
  periodo_desde      timestamptz NOT NULL,
  periodo_hasta      timestamptz NOT NULL,
  efectivo_esperado_centimos  int NULL,
  efectivo_declarado_centimos int NULL CHECK (efectivo_declarado_centimos IS NULL OR efectivo_declarado_centimos >= 0),
  descuadre_centimos int    NULL,
  resumen            jsonb  NOT NULL,
  cerrado_por        text   NOT NULL,
  cerrado_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (restaurante_id, tipo, numero),
  -- Un turno se cierra una sola vez.
  CHECK (tipo <> 'turno' OR turno_id IS NOT NULL)
);
CREATE UNIQUE INDEX ux_cierre_caja_turno ON public.cierre_caja (turno_id) WHERE turno_id IS NOT NULL;
-- Un cierre del día por local y fecha.
CREATE UNIQUE INDEX ux_cierre_caja_dia ON public.cierre_caja (restaurante_id, sucursal_id, fecha) WHERE tipo = 'dia';
CREATE INDEX ix_cierre_caja_local ON public.cierre_caja (restaurante_id, sucursal_id, cerrado_at DESC);

COMMENT ON TABLE public.cierre_caja IS
  'CIERRE OPERATIVO - SIN VALOR FISCAL. Numerado e inmutable. tipo: turno, dia (suma de turnos) o digital (conciliación de pedidos digitales con TPV propio).';

-- ---------------------------------------------------------------------------
-- Inmutabilidad
-- ---------------------------------------------------------------------------
-- Cierres, cajas y movimientos: ni se editan ni se borran (salvo el borrado en cascada del restaurante).
CREATE FUNCTION public.fn_caja_inmutable() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' AND NOT EXISTS (SELECT 1 FROM public.restaurante r WHERE r.id = OLD.restaurante_id) THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'Un cierre o movimiento de caja no se puede modificar ni borrar: corrígelo con un movimiento nuevo';
END;
$$;

CREATE TRIGGER trg_cierre_caja_inmutable
  BEFORE UPDATE OR DELETE ON public.cierre_caja
  FOR EACH ROW EXECUTE FUNCTION public.fn_caja_inmutable();
CREATE TRIGGER trg_caja_movimiento_inmutable
  BEFORE UPDATE OR DELETE ON public.caja_movimiento
  FOR EACH ROW EXECUTE FUNCTION public.fn_caja_inmutable();

-- Los cobros también son inmutables; se permite el borrado si ya no existe su pedido.
CREATE FUNCTION public.fn_cobro_inmutable() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' AND NOT EXISTS (SELECT 1 FROM public.pedidos p WHERE p.id = OLD.pedido_id) THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'Un cobro registrado no se puede modificar ni borrar';
END;
$$;

CREATE TRIGGER trg_pedido_cobro_inmutable
  BEFORE UPDATE OR DELETE ON public.pedido_cobro
  FOR EACH ROW EXECUTE FUNCTION public.fn_cobro_inmutable();

-- Turno: solo se pasa de abierto a cerrado (y se anota quién y cuándo); cerrado no cambia.
CREATE FUNCTION public.fn_caja_turno_inmutable() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF NOT EXISTS (SELECT 1 FROM public.restaurante r WHERE r.id = OLD.restaurante_id) THEN
      RETURN OLD;
    END IF;
    RAISE EXCEPTION 'Un turno de caja no se puede borrar';
  END IF;
  IF OLD.estado = 'cerrado' THEN
    RAISE EXCEPTION 'Un turno cerrado no se puede modificar';
  END IF;
  IF (NEW.restaurante_id, NEW.sucursal_id, NEW.caja_id, NEW.fondo_centimos, NEW.fianza_centimos,
      NEW.abierto_por, NEW.abierto_at)
     IS DISTINCT FROM
     (OLD.restaurante_id, OLD.sucursal_id, OLD.caja_id, OLD.fondo_centimos, OLD.fianza_centimos,
      OLD.abierto_por, OLD.abierto_at) THEN
    RAISE EXCEPTION 'La apertura de un turno no se puede modificar';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_caja_turno_inmutable
  BEFORE UPDATE OR DELETE ON public.caja_turno
  FOR EACH ROW EXECUTE FUNCTION public.fn_caja_turno_inmutable();

-- Un movimiento solo entra en un turno abierto y del mismo restaurante.
CREATE FUNCTION public.fn_caja_movimiento_check() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  v_turno public.caja_turno%ROWTYPE;
BEGIN
  SELECT * INTO v_turno FROM public.caja_turno WHERE id = NEW.turno_id;
  IF NOT FOUND OR v_turno.restaurante_id <> NEW.restaurante_id THEN
    RAISE EXCEPTION 'El turno % es de otro restaurante', NEW.turno_id;
  END IF;
  IF v_turno.estado <> 'abierto' THEN
    RAISE EXCEPTION 'El turno % está cerrado', NEW.turno_id;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_caja_movimiento_check
  BEFORE INSERT ON public.caja_movimiento
  FOR EACH ROW EXECUTE FUNCTION public.fn_caja_movimiento_check();

-- ---------------------------------------------------------------------------
-- Registro de cobros desde `pedidos` (SECURITY DEFINER: cualquier rol que actualice un pedido,
-- incluido n8n, anota el cobro sin necesitar permisos sobre las tablas de caja).
-- ---------------------------------------------------------------------------
CREATE FUNCTION public.fn_pedido_cobro_registrar() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_cobrado_nuevo boolean;
  v_cobrado_antes boolean := false;
  v_target        int;
  v_actual        int;
  v_delta         int;
  v_hay_libro     boolean;
  v_sucursal      int4;
  v_turno         bigint;
  v_actor         text;
BEGIN
  v_cobrado_nuevo := NEW.estado NOT IN ('cancelado', 'expirado', 'en_curso')
    AND (NEW.estado_pago = 'pagado' OR (NEW.estado_pago = 'no_aplica' AND NEW.estado = 'entregado'));

  IF TG_OP = 'UPDATE' THEN
    v_cobrado_antes := OLD.estado NOT IN ('cancelado', 'expirado', 'en_curso')
      AND (OLD.estado_pago = 'pagado' OR (OLD.estado_pago = 'no_aplica' AND OLD.estado = 'entregado'));
  END IF;

  SELECT EXISTS (SELECT 1 FROM public.pedido_cobro c WHERE c.pedido_id = NEW.id) INTO v_hay_libro;

  -- Pedido ya cobrado antes de esta migración y sin libro: es legado, no se toca.
  IF NOT v_hay_libro AND v_cobrado_antes THEN
    RETURN NEW;
  END IF;
  -- Nada cobrado ni antes ni ahora: no hay nada que anotar.
  IF NOT v_hay_libro AND NOT v_cobrado_nuevo THEN
    RETURN NEW;
  END IF;

  v_target := CASE WHEN v_cobrado_nuevo THEN round(COALESCE(NEW.total, 0) * 100)::int ELSE 0 END;
  SELECT COALESCE(SUM(CASE c.tipo WHEN 'cobro' THEN c.importe_centimos ELSE -c.importe_centimos END), 0)
    INTO v_actual
    FROM public.pedido_cobro c WHERE c.pedido_id = NEW.id;
  v_delta := v_target - v_actual;
  IF v_delta = 0 THEN
    RETURN NEW;
  END IF;

  v_sucursal := COALESCE(
    NEW.sucursal_id,
    (SELECT s.id FROM public.sucursal s WHERE s.restaurante_id = NEW.restaurante_id AND s.es_principal LIMIT 1)
  );
  IF v_sucursal IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT t.id INTO v_turno
    FROM public.caja_turno t
    JOIN public.caja c ON c.id = t.caja_id
   WHERE t.restaurante_id = NEW.restaurante_id AND t.sucursal_id = v_sucursal AND t.estado = 'abierto'
   ORDER BY c.es_principal DESC, t.id
   LIMIT 1;

  v_actor := COALESCE(NULLIF(current_setting('app.actor', true), ''), 'sistema');

  INSERT INTO public.pedido_cobro
    (restaurante_id, sucursal_id, pedido_id, turno_id, tipo, metodo, importe_centimos, creado_por)
  VALUES
    (NEW.restaurante_id, v_sucursal, NEW.id, v_turno,
     CASE WHEN v_delta > 0 THEN 'cobro' ELSE 'devolucion' END,
     COALESCE(NEW.metodo_pago, 'sin_metodo'), abs(v_delta), v_actor);
  RETURN NEW;
END;
$$;

COMMENT ON FUNCTION public.fn_pedido_cobro_registrar() IS
  'Anota en pedido_cobro cada cambio de lo cobrado de un pedido (0053). No modifica el pedido.';

CREATE TRIGGER trg_pedido_cobro_registrar
  AFTER INSERT OR UPDATE OF estado, estado_pago, total ON public.pedidos
  FOR EACH ROW EXECUTE FUNCTION public.fn_pedido_cobro_registrar();

-- ---------------------------------------------------------------------------
-- Permisos de base de datos (solo si existen los roles de servicio)
-- ---------------------------------------------------------------------------
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'konnecttia_app') THEN
    GRANT SELECT, INSERT, UPDATE ON public.caja, public.caja_turno, public.cierre_caja_contador
      TO konnecttia_app;
    GRANT SELECT, INSERT ON public.caja_movimiento, public.pedido_cobro, public.cierre_caja
      TO konnecttia_app;
    GRANT USAGE, SELECT ON SEQUENCE public.caja_id_seq, public.caja_turno_id_seq,
      public.caja_movimiento_id_seq, public.pedido_cobro_id_seq, public.cierre_caja_id_seq
      TO konnecttia_app;
  END IF;
END
$$;
