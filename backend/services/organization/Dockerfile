FROM rust:1.100 AS builder
WORKDIR /app
COPY . .
RUN cargo build --release --locked -p hrms-organization

FROM debian:trixie-slim
# docker-cli: tenant provisioning shells out to the docker CLI (local_docker
# provider). It talks to whatever DOCKER_HOST the deployment provides (Kiri
# socket in dev, Docker socket on a Docker host).
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates docker-cli \
 && rm -rf /var/lib/apt/lists/*
COPY --from=builder /app/target/release/hrms-organization /usr/local/bin/hrms-organization
EXPOSE 8082
USER 10001:10001
ENTRYPOINT ["hrms-organization"]
