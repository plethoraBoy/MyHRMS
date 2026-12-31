FROM rust:1.100@sha256:d8efef4176c256ac3b3a94cb964ce570e37906df5a818b4e8a0993a886b5932f AS builder
WORKDIR /app
COPY . .
RUN cargo build --release --locked -p hrms-school-reporting

FROM debian:trixie-slim@sha256:faa19aad47c2bab02ff384beff2e98af8a452d6a089015a639b502e123d48979
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates curl \
 && rm -rf /var/lib/apt/lists/*
COPY --from=builder /app/target/release/hrms-school-reporting /usr/local/bin/hrms-school-reporting
EXPOSE 8099
USER 10001:10001
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 CMD curl -fsS http://localhost:8099/health/live || exit 1
ENTRYPOINT ["hrms-school-reporting"]
