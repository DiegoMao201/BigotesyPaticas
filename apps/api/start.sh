#!/bin/sh
set -e

alembic upgrade head
python -m app.cli.seed
python -m app.cli.seed_catalog
python -m app.cli.seed_partners

# Cron en background: publica posts y stories cada 5 min
while true; do
  python3 scripts/publish_scheduled_posts.py >> /tmp/publish_feed.log 2>&1
  python3 scripts/publish_stories.py >> /tmp/publish_stories.log 2>&1
  # Radar de noticias: el script decide solo si le toca (6, 11, 16 y 21 Bogotá)
  python3 scripts/radar_noticias.py >> /tmp/radar_noticias.log 2>&1
  # Facturas DIAN del correo de Bigotes → bandeja "Facturas por cargar" del admin
  python3 scripts/facturas_correo.py >> /tmp/facturas_correo.log 2>&1
  # Avisos de pago de los dos correos → Finanzas → Movimientos del correo
  python3 scripts/pagos_correo.py >> /tmp/pagos_correo.log 2>&1
  # Ventas por cobrar × avisos del banco y comprobantes de WhatsApp
  python3 scripts/cruce_pagos.py >> /tmp/cruce_pagos.log 2>&1
  # Favoritos que volvieron o bajaron de precio → aviso a quien lo pidió
  python3 scripts/avisar_favoritos.py >> /tmp/avisar_favoritos.log 2>&1
  sleep 300
done &

exec gunicorn app.main:app \
  -w 4 \
  -k uvicorn.workers.UvicornWorker \
  -b 0.0.0.0:8000 \
  --timeout 180 \
  --graceful-timeout 30 \
  --keep-alive 5 \
  --access-logfile - \
  --error-logfile -
