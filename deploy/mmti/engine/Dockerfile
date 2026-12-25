# Dedicated MMTI Docker engine. Build only on the approved engine host.
# DOCKER_BASE_IMAGE must be an immutable docker:dind digest, for example
# docker:27-dind@sha256:<verified-digest>. This image is not a Render web
# service and it does not deploy anywhere by itself.
ARG DOCKER_BASE_IMAGE
FROM ${DOCKER_BASE_IMAGE}
ARG DOCKER_BASE_IMAGE
RUN case "${DOCKER_BASE_IMAGE}" in *@sha256:*) ;; *) echo "DOCKER_BASE_IMAGE must be pinned by sha256 digest" >&2; exit 1 ;; esac
RUN if command -v apk >/dev/null 2>&1; then apk add --no-cache nodejs; \
    elif command -v apt-get >/dev/null 2>&1; then apt-get update && apt-get install -y --no-install-recommends nodejs && rm -rf /var/lib/apt/lists/*; \
    else echo "No supported package manager for Node" >&2; exit 1; fi
COPY authz-policy.mjs authz-plugin.mjs engine-bind.mjs entrypoint.sh /opt/solvex-mmti-engine/
RUN chmod 0755 /opt/solvex-mmti-engine/entrypoint.sh
ENTRYPOINT ["/opt/solvex-mmti-engine/entrypoint.sh"]
