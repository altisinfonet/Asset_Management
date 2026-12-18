# syntax=docker/dockerfile:1.7
# PostgreSQL with pgBackRest (M6-MON-03, AUDIT B.117): the database server of the Cloud with continuous WAL archiving
# and nightly full backups to S3-compatible object storage (Cloudflare R2 in production, MinIO locally), encrypted
# by pgBackRest before upload. One image for the server, the restore and the drill. Built from the REPOSITORY ROOT (it
# also takes the roles script of docker/postgres/init):
#
#   docker build -f docker/backup/Dockerfile -t assettracker-postgres-backup:18 .
#
# The Cloud's database on the Coolify server (ED-97, deploy/coolify/database.yml) is this image with the settings of
# that file: its own client authentication (pg_hba.conf below), the application roles made on the first start
# (at-roles), running as `postgres`, read-only.
#
# Same base as docker-compose.yml's `postgres` (the official postgres:18 image, pinned by digest, built 2026-11-12:
# PostgreSQL 18.7 on Debian 13 "trixie"). pgBackRest comes from the PostgreSQL project's own apt repository (PGDG),
# which the base image already trusts, pinned to an exact package version (2.60.1, published 2026-11-17; the Debian
# archive only has 2.55). Bump both together, and only to a release at least two weeks old.
ARG PG_IMAGE=postgres:18@sha256:2ea8630df176ad090ec92136dee850397c5af8781e4bcf2e4162593691c61bbc
FROM ${PG_IMAGE}

ARG PGBACKREST_VERSION=2.60.1-1.pgdg13+1

# pgBackRest, curl (signed S3 requests of the logical dump and the drill) and openssl (the logical dump's encryption,
# the drill's TLS certificates). The apt lists are removed again.
RUN apt-get update \
    && apt-get install -y --no-install-recommends \
       "pgbackrest=${PGBACKREST_VERSION}" curl openssl ca-certificates \
    && apt-get clean \
    && rm -rf /var/lib/apt/lists/* /var/cache/apt/* /var/log/apt /var/log/dpkg.log \
    && install -d -o postgres -g postgres -m 0750 /var/log/pgbackrest /var/spool/pgbackrest /var/lib/pgbackrest \
    && install -d -o postgres -g postgres -m 0755 /var/lib/pgbackrest-metrics \
    && install -d -m 0755 /usr/local/share/assettracker \
    && rm -f /etc/pgbackrest.conf /etc/pgbackrest/pgbackrest.conf

# Every pgBackRest setting comes from PGBACKREST_* environment variables (docker/backup/compose.backup.yml), never
# from a file in the image: the repository key and the encryption passphrase are secrets of the environment.
COPY --chmod=0755 docker/backup/bin/ /usr/local/bin/
# The application roles (the same script as development and CI) and the Cloud database's client authentication. The
# init script runs `at-roles` on the first start of an empty data directory when the APP_*_PASSWORD variables are set
# (the Cloud); a development stack mounts its own docker-entrypoint-initdb.d over it.
COPY --chmod=0644 docker/postgres/init/01-roles.sql docker/backup/pg_hba.conf /usr/local/share/assettracker/
COPY --chmod=0755 docker/backup/initdb/ /docker-entrypoint-initdb.d/
