# AI OA Practice Python execution image: CPython 3.12 with pinned test and lint tooling.
# Built once, then used offline: test runs have no network access.
FROM python:3.12-slim-bookworm

RUN pip install --no-cache-dir --disable-pip-version-check \
      pytest==8.3.4 \
      pytest-timeout==2.3.1 \
      ruff==0.8.4 \
    && useradd --uid 10001 --home-dir /tmp --shell /usr/sbin/nologin runner

COPY run-tests.sh syntax_check.py /opt/oa-practice/
RUN chmod 0555 /opt/oa-practice/run-tests.sh /opt/oa-practice/syntax_check.py

USER 10001:10001
WORKDIR /workspace
ENV HOME=/tmp \
    LANG=C.UTF-8 \
    PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PYTHONHASHSEED=0 \
    RUFF_NO_CACHE=true
