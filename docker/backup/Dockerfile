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
# Debian's packages are taken as the archive stood at this time (snapshot.debian.org), not as it stands on the day of
# the build: the same packages on every build, and none younger than the time named here. Move it forward on purpose,
# and only to a time at least two weeks in the past (the rule for every new image and package).
ARG DEBIAN_SNAPSHOT=20261208T000000Z

# pgBackRest, curl (signed S3 requests of the logical dump and the drill) and openssl (the logical dump's encryption,
# the drill's TLS certificates); then Debian's security updates up to DEBIAN_SNAPSHOT on top of the pinned base, as
# apps/api/Dockerfile does (AUDIT B.146: the base of 2026-11-12 had 65 fixable HIGH findings in glibc, krb5, zstd,
# zlib and shadow). PostgreSQL and pgBackRest are held first, so the upgrade never moves them: PostgreSQL's version
# comes with the base image's digest and pgBackRest's with PGBACKREST_VERSION, both changed on purpose only. The
# image keeps the base's own apt sources; the apt lists are removed again.
RUN cp /etc/apt/sources.list.d/debian.sources /tmp/debian.sources \
    && sed -i \
       -e "s|^URIs: http://deb.debian.org/debian-security\$|URIs: http://snapshot.debian.org/archive/debian-security/${DEBIAN_SNAPSHOT}|" \
       -e "s|^URIs: http://deb.debian.org/debian\$|URIs: http://snapshot.debian.org/archive/debian/${DEBIAN_SNAPSHOT}|" \
       /etc/apt/sources.list.d/debian.sources \
    && grep -q "snapshot.debian.org/archive/debian/${DEBIAN_SNAPSHOT}" /etc/apt/sources.list.d/debian.sources \
    && grep -q "snapshot.debian.org/archive/debian-security/${DEBIAN_SNAPSHOT}" /etc/apt/sources.list.d/debian.sources \
    && apt-get -o Acquire::Check-Valid-Until=false -o Acquire::Retries=5 update \
    && apt-get -o Acquire::Retries=5 install -y --no-install-recommends \
       "pgbackrest=${PGBACKREST_VERSION}" curl openssl ca-certificates \
    && apt-mark hold pgbackrest postgresql-18 postgresql-18-jit postgresql-client-18 libpq5 \
       postgresql-common postgresql-client-common >/dev/null \
    && apt-get -o Acquire::Retries=5 -y --no-install-recommends upgrade \
    && mv /tmp/debian.sources /etc/apt/sources.list.d/debian.sources \
    && apt-get clean \
    && rm -rf /var/lib/apt/lists/* /var/cache/apt/* /var/log/apt /var/log/dpkg.log \
    && install -d -o postgres -g postgres -m 0750 /var/log/pgbackrest /var/spool/pgbackrest /var/lib/pgbackrest \
    && install -d -o postgres -g postgres -m 0755 /var/lib/pgbackrest-metrics \
    && install -d -m 0755 /usr/local/share/assettracker \
    && rm -f /etc/pgbackrest.conf /etc/pgbackrest/pgbackrest.conf \
    && rm /usr/local/bin/gosu

# Every pgBackRest setting comes from PGBACKREST_* environment variables (docker/backup/compose.backup.yml), never
# from a file in the image: the repository key and the encryption passphrase are secrets of the environment.
COPY --chmod=0755 docker/backup/bin/ /usr/local/bin/
# The application roles (the same script as development and CI) and the Cloud database's client authentication. The
# init script runs `at-roles` on the first start of an empty data directory when the APP_*_PASSWORD variables are set
# (the Cloud); a development stack mounts its own docker-entrypoint-initdb.d over it.
COPY --chmod=0644 docker/postgres/init/01-roles.sql docker/backup/pg_hba.conf /usr/local/share/assettracker/
COPY --chmod=0755 docker/backup/initdb/ /docker-entrypoint-initdb.d/
# The base image's `gosu` (1.20, built with Go 1.24.6: 30 fixable HIGH and CRITICAL findings in Go's standard library,
# AUDIT B.146) is deleted above and replaced by the same step down done by Debian's own `setpriv` (util-linux); deleted
# in an earlier layer, not only covered by this one, so that it is gone from the image and from the scan. The entrypoint
# calls it only when the container starts as root (the local drill); the Cloud's database runs as `postgres`.
COPY --chmod=0755 docker/backup/gosu /usr/local/bin/gosu
RUN gosu nobody true \
    && [ "$(gosu postgres id -u):$(gosu postgres id -g):$(gosu postgres sh -c 'echo $HOME')" = \
         "$(id -u postgres):$(id -g postgres):$(getent passwd postgres | cut -d: -f6)" ]
