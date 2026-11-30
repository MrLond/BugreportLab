FROM node:22-bookworm-slim AS frontend
WORKDIR /build
COPY frontend/ ./
ARG BUILD_CA_CERT_BASE64
RUN if [ -n "$BUILD_CA_CERT_BASE64" ]; then \
        printf '%s' "$BUILD_CA_CERT_BASE64" | base64 -d > /tmp/build-ca.pem; \
        export NODE_EXTRA_CA_CERTS=/tmp/build-ca.pem; \
    fi \
    && npm ci --cache /tmp/bugreport-npm \
    && npm run build \
    && rm -rf node_modules /tmp/bugreport-npm /tmp/build-ca.pem

FROM python:3.12-slim
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 FRONTEND_DIR=/app/static
WORKDIR /app
COPY backend/ ./
COPY scripts/entrypoint.sh /usr/local/bin/bugreport-web
COPY --from=frontend /build/dist ./static
ARG BUILD_CA_CERT_BASE64
RUN if [ -n "$BUILD_CA_CERT_BASE64" ]; then \
        printf '%s' "$BUILD_CA_CERT_BASE64" | base64 -d > /tmp/build-ca.pem; \
        export PIP_CERT=/tmp/build-ca.pem; \
    fi \
    && pip install --no-cache-dir --no-compile -r requirements.txt \
    && groupadd --gid 10001 lab \
    && useradd --no-log-init --uid 10001 --gid lab lab \
    && install -d -o lab -g lab -m 750 /app/data \
    && chmod 755 /usr/local/bin/bugreport-web \
    && chmod a+r alembic.ini \
    && chmod -R a+rX lab migrations static \
    && rm -f /tmp/build-ca.pem
USER lab
EXPOSE 8080
CMD ["sh", "/usr/local/bin/bugreport-web"]
