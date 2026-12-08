FROM rust:1.100 AS builder
WORKDIR /app
COPY . .
RUN cargo build --release --locked -p hrms-servicedesk

FROM debian:bookworm-slim
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates \
 && rm -rf /var/lib/apt/lists/*
COPY --from=builder /app/target/release/hrms-servicedesk /usr/local/bin/hrms-servicedesk
EXPOSE 8092
USER 10001:10001
ENTRYPOINT ["hrms-servicedesk"]
