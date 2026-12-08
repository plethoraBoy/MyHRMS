FROM rust:1.100 AS builder
WORKDIR /app
COPY . .
RUN cargo build --release --locked -p hrms-auth

FROM debian:bookworm-slim
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates \
 && rm -rf /var/lib/apt/lists/*
COPY --from=builder /app/target/release/hrms-auth /usr/local/bin/hrms-auth
EXPOSE 8081
USER 10001:10001
ENTRYPOINT ["hrms-auth"]
