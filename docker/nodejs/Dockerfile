# RepoJudge Node.js execution image: Node.js 22 with the built-in test runner.
# Built once, then used offline: test runs have no network access.
FROM node:22-alpine

RUN apk add --no-cache coreutils \
    && adduser -D -u 10001 -h /tmp runner

COPY run-tests.sh run-suite.sh syntax-check.cjs /opt/repojudge/
RUN chmod 0555 /opt/repojudge/run-tests.sh /opt/repojudge/run-suite.sh /opt/repojudge/syntax-check.cjs

USER 10001:10001
WORKDIR /workspace
ENV HOME=/tmp \
    LANG=C.UTF-8 \
    NODE_ENV=test \
    NO_UPDATE_NOTIFIER=1 \
    NODE_DISABLE_COLORS=1
