ARG WIKI_VERSION=2.5.314
FROM ghcr.io/requarks/wiki:${WIKI_VERSION}

LABEL org.opencontainers.image.source="https://github.com/JSXiaoJun/Ai-Document" \
      org.opencontainers.image.description="Self-hosted Ai-Document powered by Wiki.js" \
      org.opencontainers.image.licenses="AGPL-3.0"

COPY bootstrap /wiki/bootstrap

HEALTHCHECK --interval=15s --timeout=5s --start-period=45s --retries=10 \
  CMD node -e "fetch('http://127.0.0.1:3000/').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
