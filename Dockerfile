FROM node:22-bookworm-slim AS frontend
WORKDIR /build
RUN --mount=type=bind,source=frontend,target=/source \
    --mount=type=secret,id=build_ca \
    if [ -f /run/secrets/build_ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/build_ca; fi \
    && cp -R /source/. . \
    && npm ci --cache /tmp/bugreport-npm \
    && npm run build \
    && rm -rf node_modules /tmp/bugreport-npm

FROM python:3.12-slim
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 FRONTEND_DIR=/app/static
WORKDIR /app
RUN --mount=type=bind,source=backend,target=/source \
    --mount=type=bind,source=scripts,target=/scripts \
    --mount=type=bind,from=frontend,source=/build/dist,target=/site \
    --mount=type=secret,id=build_ca \
    if [ -f /run/secrets/build_ca ]; then export PIP_CERT=/run/secrets/build_ca; fi \
    && pip install --no-cache-dir --no-compile -r /source/requirements.txt \
    && groupadd --gid 10001 lab \
    && useradd --no-log-init --uid 10001 --gid lab lab \
    && install -d -o lab -g lab -m 750 /app/data \
    && install -m 644 /source/alembic.ini /app/alembic.ini \
    && install -m 755 /scripts/entrypoint.sh /usr/local/bin/bugreport-web \
    && cp -R /source/lab /source/migrations /app/ \
    && cp -R /site /app/static \
    && chmod -R a+rX /app/lab /app/migrations /app/static
USER lab
EXPOSE 8080
CMD ["sh", "/usr/local/bin/bugreport-web"]
