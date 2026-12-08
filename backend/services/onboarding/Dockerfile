FROM rust:1.100 AS builder
WORKDIR /app
COPY . .
RUN cargo build --release --locked -p hrms-onboarding

FROM debian:bookworm-slim
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates \
 && rm -rf /var/lib/apt/lists/*
COPY --from=builder /app/target/release/hrms-onboarding /usr/local/bin/hrms-onboarding
EXPOSE 8093
USER 10001:10001
ENTRYPOINT ["hrms-onboarding"]
