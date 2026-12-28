FROM python:3.12-slim AS base
ARG SERVICE_DIR=services/planning-service
ARG SERVICE_PORT=8001
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 SERVICE_PORT=${SERVICE_PORT}
WORKDIR /app
COPY ${SERVICE_DIR}/requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt
COPY ${SERVICE_DIR}/app ./app
RUN useradd --create-home appuser && chown -R appuser:appuser /app
USER appuser
EXPOSE ${SERVICE_PORT}
HEALTHCHECK --interval=15s --timeout=5s --retries=3 CMD python -c "import os,urllib.request; urllib.request.urlopen(f'http://127.0.0.1:{os.environ[\"SERVICE_PORT\"]}/health')"
CMD ["sh", "-c", "uvicorn app.main:app --host 0.0.0.0 --port ${SERVICE_PORT}"]
