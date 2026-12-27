# Owner builds only from the tag whose ID matches the previously accepted
# metadata guard image (verified by canary_host.sh). No new apt downloads.
ARG BASE=felic-ai-phase5b2b-metadata:guarded-r1
FROM ${BASE}
WORKDIR /app
USER root
COPY --chmod=644 canary/*.mjs ./canary/
COPY --chmod=644 canary/test/*.mjs ./canary/test/
COPY --chmod=644 runtime/storage.mjs ./runtime/storage.mjs
COPY --chmod=755 canary/entrypoint.sh ./canary/entrypoint.sh
RUN chmod 755 /app /app/canary /app/canary/test /app/runtime && \
    setpriv --reuid=1000 --regid=1000 --clear-groups node --test /app/canary/test/canary.test.mjs
ENTRYPOINT ["/app/canary/entrypoint.sh"]
