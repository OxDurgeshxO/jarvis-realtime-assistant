# Local use only: the backend has no login. docker-compose.yml publishes it on 127.0.0.1.
FROM python:3.11-slim

WORKDIR /app

COPY requirements.txt .
# The app does not need setuptools or wheel at run time, and their bundled copies carry known vulnerabilities.
RUN pip install --no-cache-dir -r requirements.txt \
    && pip uninstall -y setuptools wheel

COPY . .

RUN useradd --system appuser
USER appuser

EXPOSE 8000

CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
