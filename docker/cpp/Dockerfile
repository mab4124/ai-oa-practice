# AI OA Practice C++ execution image: GCC (C++20), CMake, CTest and zlib.
# Built once, then used offline: test runs have no network access.
FROM alpine:3.21

RUN apk add --no-cache g++ make cmake zlib-dev zlib-static coreutils \
    && adduser -D -u 10001 -h /tmp runner

COPY run-tests.sh /opt/oa-practice/run-tests.sh
RUN chmod 0555 /opt/oa-practice/run-tests.sh

USER 10001:10001
WORKDIR /workspace
ENV HOME=/tmp LANG=C.UTF-8
