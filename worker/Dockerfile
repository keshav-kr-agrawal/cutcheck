# Built from the repository root: docker build -f worker/Dockerfile .
FROM python:3.12-slim
# pg_dump comes from the Postgres project so that it matches the server's version. A newer one writes
# dumps that Postgres 16 does not restore cleanly.
RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates postgresql-common \
  && /usr/share/postgresql-common/pgdg/apt.postgresql.org.sh -y \
  && apt-get install -y --no-install-recommends ffmpeg fonts-noto-core fonts-dejavu-core postgresql-client-16 \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /app/worker
COPY worker/pyproject.toml ./
# Only the dependencies, so a change to the code does not install them again.
RUN python -c "import tomllib; p = tomllib.load(open('pyproject.toml','rb'))['project']; print('\n'.join(p['dependencies'] + p['optional-dependencies']['speech']))" > /tmp/deps.txt \
  && pip install --no-cache-dir -r /tmp/deps.txt
COPY worker/cutcheck ./cutcheck
COPY rules /app/rules
COPY demo/*.py /app/demo/
RUN useradd --uid 1000 --create-home app && install -d -o app -g app /data /app/demo/out
USER app
ENV PYTHONUNBUFFERED=1 STORAGE_DIR=/data SPEECH_DIR=/data/speech-model
EXPOSE 8000
HEALTHCHECK --interval=20s --timeout=5s --start-period=15s CMD ["python", "-c", "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/health', timeout=4)"]
CMD ["uvicorn", "cutcheck.main:app", "--host", "0.0.0.0", "--port", "8000"]
