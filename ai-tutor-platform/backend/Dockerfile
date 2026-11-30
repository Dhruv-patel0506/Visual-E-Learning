FROM python:3.13-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
# Only these proxies may set X-Forwarded-For (the client IP used for rate limits). Set it to your reverse proxy's IP.
ENV FORWARDED_ALLOW_IPS=127.0.0.1
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY alembic.ini ./
COPY migrations ./migrations
COPY app ./app
RUN useradd --create-home tutor && mkdir -p media && chown tutor media
USER tutor
EXPOSE 8000
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000", "--proxy-headers"]
