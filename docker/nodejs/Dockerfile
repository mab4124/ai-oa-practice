# AI OA Practice Node.js execution image: Node.js 22 with the built-in test runner.
# Built once, then used offline: test runs have no network access.
FROM node:22-alpine

RUN apk add --no-cache coreutils \
    && adduser -D -u 10001 -h /tmp runner

COPY run-tests.sh run-suite.sh syntax-check.cjs /opt/oa-practice/
RUN chmod 0555 /opt/oa-practice/run-tests.sh /opt/oa-practice/run-suite.sh /opt/oa-practice/syntax-check.cjs

USER 10001:10001
WORKDIR /workspace
ENV HOME=/tmp \
    LANG=C.UTF-8 \
    NODE_ENV=test \
    NO_UPDATE_NOTIFIER=1 \
    NODE_DISABLE_COLORS=1
