FROM rust:1.100 AS builder
WORKDIR /app
COPY . .
RUN cargo build --release --locked -p hrms-auth

FROM debian:trixie-slim
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates curl \
 && rm -rf /var/lib/apt/lists/*
COPY --from=builder /app/target/release/hrms-auth /usr/local/bin/hrms-auth
EXPOSE 8081
USER 10001:10001
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 CMD curl -fsS http://localhost:8081/health/live || exit 1
ENTRYPOINT ["hrms-auth"]
