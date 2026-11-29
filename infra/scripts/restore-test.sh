#!/usr/bin/env bash
# Prueba de restauración: baja la última copia de Scaleway (o usa un fichero local), la restaura en un
# PostgreSQL TEMPORAL y compara con producción. NO toca producción: solo la lee con el rol de copias.
#
#   bash restore-test.sh                 # última copia del bucket
#   bash restore-test.sh /ruta/copia.dump  # un fichero local (p. ej. de backup-prod.sh --solo-local)
#
# Usa el mismo /root/.konnecttia-backup.env que backup-prod.sh.
# Resultado: tablas, filas de restaurante, última migración y una lectura real; borra el temporal.
set -euo pipefail

ENV_FILE="${BACKUP_ENV:-/root/.konnecttia-backup.env}"
[[ -f "$ENV_FILE" ]] || { echo "Falta $ENV_FILE" >&2; exit 1; }
set -a
# shellcheck disable=SC1090
. "$ENV_FILE"
set +a
NET="${DOCKER_NETWORK:-easypanel}"
TMP="$(mktemp -d)"
CT="restore-test-$$"
cleanup() {
  docker rm -f "$CT" >/dev/null 2>&1 || true
  rm -rf "$TMP"
}
trap cleanup EXIT

if [[ $# -ge 1 ]]; then
  cp "$1" "$TMP/copia.dump"
  ORIGEN="$1"
else
  : "${SCW_ACCESS_KEY:?}" "${SCW_SECRET_KEY:?}" "${SCW_BUCKET:?}" "${SCW_REGION:?}"
  aws_s3() {
    docker run --rm \
      -e AWS_ACCESS_KEY_ID="$SCW_ACCESS_KEY" -e AWS_SECRET_ACCESS_KEY="$SCW_SECRET_KEY" \
      -e AWS_DEFAULT_REGION="$SCW_REGION" -e AWS_EC2_METADATA_DISABLED=true \
      -v "$TMP:/out" amazon/aws-cli --endpoint-url "https://s3.$SCW_REGION.scw.cloud" "$@"
  }
  ULTIMA="$(aws_s3 s3 ls "s3://$SCW_BUCKET/db/" | awk '{print $4}' | grep '^konnecttia-prod-.*\.dump$' | sort | tail -1)"
  [[ -n "$ULTIMA" ]] || { echo "No hay copias en el bucket" >&2; exit 1; }
  echo "[1/5] Bajando $ULTIMA…"
  aws_s3 s3 cp "s3://$SCW_BUCKET/db/$ULTIMA" /out/copia.dump --only-show-errors
  ORIGEN="$ULTIMA"
fi
[[ -s "$TMP/copia.dump" ]] || { echo "Copia vacía" >&2; exit 1; }

echo "[2/5] Arrancando un PostgreSQL temporal…"
docker run -d --name "$CT" -e POSTGRES_PASSWORD=temporal postgres:17 >/dev/null
for _ in $(seq 1 30); do
  docker exec "$CT" pg_isready -U postgres >/dev/null 2>&1 && break
  sleep 1
done
docker exec "$CT" pg_isready -U postgres >/dev/null
docker exec "$CT" createdb -U postgres restauracion

echo "[3/5] Restaurando…"
docker cp "$TMP/copia.dump" "$CT:/tmp/copia.dump"
# --no-acl: los roles de producción no existen en el temporal; los permisos se reaplican en un desastre real.
docker exec "$CT" pg_restore -U postgres -d restauracion --no-owner --no-acl --exit-on-error /tmp/copia.dump

echo "[4/5] Comprobando lo restaurado…"
Q() { docker exec "$CT" psql -U postgres -d restauracion -At -c "$1"; }
echo "  tablas en public:        $(Q "SELECT count(*) FROM pg_tables WHERE schemaname='public'")"
echo "  última migración:        $(Q "SELECT max(name) FROM public.konnecttia_migrations")"
echo "  filas en restaurante:    $(Q "SELECT count(*) FROM public.restaurante")"
echo "  filas en menu_item:      $(Q "SELECT count(*) FROM public.menu_item")"
echo "  pedidos:                 $(Q "SELECT count(*) FROM public.pedido" 2>/dev/null || echo 'sin tabla pedido')"

echo "[5/5] Comparando con producción (solo lectura)…"
if [[ -n "${PGHOST:-}" && -n "${PGUSER:-}" && -n "${PGPASSWORD:-}" && -n "${PGDATABASE:-}" ]]; then
  P() {
    docker run --rm --network "$NET" -e PGPASSWORD postgres:17 \
      psql -h "$PGHOST" -U "$PGUSER" -d "$PGDATABASE" -At -c "$1"
  }
  echo "  producción · última migración: $(P "SELECT max(name) FROM public.konnecttia_migrations")"
  echo "  producción · filas restaurante: $(P "SELECT count(*) FROM public.restaurante")"
else
  echo "  (sin credenciales de producción en el .env: comparación omitida)"
fi

echo "Restauración correcta de: $ORIGEN"
