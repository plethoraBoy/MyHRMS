FROM rust:1.100 AS builder
WORKDIR /app
COPY . .
RUN cargo build --release --locked -p hrms-organization

FROM debian:bookworm-slim
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates \
 && rm -rf /var/lib/apt/lists/*
COPY --from=builder /app/target/release/hrms-organization /usr/local/bin/hrms-organization
EXPOSE 8082
USER 10001:10001
ENTRYPOINT ["hrms-organization"]
