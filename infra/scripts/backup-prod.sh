#!/usr/bin/env bash
# Copia diaria de la base de producción a Scaleway Object Storage (UE). Se ejecuta EN EL VPS,
# a mano o desde cron. No instala nada: usa contenedores temporales (postgres:17 y amazon/aws-cli).
#
#   bash backup-prod.sh [--solo-local]
#
# Lee /root/.konnecttia-backup.env (chmod 600, fuera del repositorio) con:
#   PGHOST=prod_postgres-prod   PGDATABASE=easyorder_prd   PGUSER=backup_ro   PGPASSWORD=...
#   SCW_ACCESS_KEY=...  SCW_SECRET_KEY=...  SCW_BUCKET=...  SCW_REGION=fr-par
#   RETENCION_DIAS=30           (opcional; por defecto 30)
#   DOCKER_NETWORK=easypanel    (opcional; por defecto easypanel)
#
# --solo-local: genera y valida la copia pero no la sube (para probar antes de tener el bucket).
# Cada copia se comprueba con `pg_restore --list` antes de subirse; si algo falla, sale con error.
set -euo pipefail

SOLO_LOCAL=false
[[ "${1:-}" == "--solo-local" ]] && SOLO_LOCAL=true

ENV_FILE="${BACKUP_ENV:-/root/.konnecttia-backup.env}"
[[ -f "$ENV_FILE" ]] || { echo "Falta $ENV_FILE" >&2; exit 1; }
set -a
# shellcheck disable=SC1090
. "$ENV_FILE"
set +a

: "${PGHOST:?Falta PGHOST}" "${PGDATABASE:?Falta PGDATABASE}" "${PGUSER:?Falta PGUSER}" "${PGPASSWORD:?Falta PGPASSWORD}"
if ! $SOLO_LOCAL; then
  : "${SCW_ACCESS_KEY:?Falta SCW_ACCESS_KEY}" "${SCW_SECRET_KEY:?Falta SCW_SECRET_KEY}" \
    "${SCW_BUCKET:?Falta SCW_BUCKET}" "${SCW_REGION:?Falta SCW_REGION}"
fi
RETENCION_DIAS="${RETENCION_DIAS:-30}"
NET="${DOCKER_NETWORK:-easypanel}"

STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
NAME="konnecttia-prod-$STAMP.dump"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

echo "[1/4] Volcado de $PGDATABASE en $PGHOST…"
docker run --rm --network "$NET" -e PGPASSWORD -v "$TMP:/out" postgres:17 \
  pg_dump -h "$PGHOST" -U "$PGUSER" -d "$PGDATABASE" --format=custom --no-owner -f "/out/$NAME"

[[ -s "$TMP/$NAME" ]] || { echo "La copia salió vacía" >&2; exit 1; }

echo "[2/4] Comprobando que la copia se puede leer…"
docker run --rm -v "$TMP:/out:ro" postgres:17 pg_restore --list "/out/$NAME" >/dev/null
echo "      OK · $(du -h "$TMP/$NAME" | cut -f1)"

if $SOLO_LOCAL; then
  KEEP="/root/$NAME"
  cp "$TMP/$NAME" "$KEEP"
  echo "Copia local (no subida): $KEEP"
  exit 0
fi

aws_s3() {
  docker run --rm \
    -e AWS_ACCESS_KEY_ID="$SCW_ACCESS_KEY" -e AWS_SECRET_ACCESS_KEY="$SCW_SECRET_KEY" \
    -e AWS_DEFAULT_REGION="$SCW_REGION" -e AWS_EC2_METADATA_DISABLED=true \
    -v "$TMP:/out:ro" amazon/aws-cli --endpoint-url "https://s3.$SCW_REGION.scw.cloud" "$@"
}

echo "[3/4] Subiendo a s3://$SCW_BUCKET/db/ …"
aws_s3 s3 cp "/out/$NAME" "s3://$SCW_BUCKET/db/$NAME" --only-show-errors
aws_s3 s3 ls "s3://$SCW_BUCKET/db/$NAME" | grep -q "$NAME" || { echo "No aparece en el bucket" >&2; exit 1; }

echo "[4/4] Borrando copias de más de $RETENCION_DIAS días…"
CORTE="$(date -u -d "-$RETENCION_DIAS days" +%Y%m%d)"
aws_s3 s3 ls "s3://$SCW_BUCKET/db/" | awk '{print $4}' | while read -r f; do
  [[ "$f" == konnecttia-prod-*.dump ]] || continue
  dia="${f#konnecttia-prod-}"
  dia="${dia:0:8}"
  if [[ "$dia" < "$CORTE" ]]; then
    aws_s3 s3 rm "s3://$SCW_BUCKET/db/$f" --only-show-errors
    echo "      borrada $f"
  fi
done

echo "Copia terminada: $NAME"
