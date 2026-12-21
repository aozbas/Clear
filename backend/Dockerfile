FROM python:3.13-slim

WORKDIR /workspace

ENV PYTHONPATH=/workspace \
    PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    PIP_NO_CACHE_DIR=1

RUN apt-get update \
    && apt-get install -y --no-install-recommends libjpeg62-turbo libpng16-16 \
    && rm -rf /var/lib/apt/lists/*

COPY backend/requirements.txt backend/requirements-model.txt /tmp/
RUN python -m pip install --upgrade pip \
    && python -m pip install --index-url https://download.pytorch.org/whl/cpu -r /tmp/requirements-model.txt \
    && python -m pip install -r /tmp/requirements.txt

RUN groupadd --system clear \
    && useradd --system --gid clear --home-dir /nonexistent --shell /usr/sbin/nologin clear

COPY --chown=clear:clear backend ./backend
COPY --chown=clear:clear ml/__init__.py ml/decode.py ml/decision.py ml/manifest.py ml/model.json ml/infer.py ml/classifier.py ml/preprocessing.py ./ml/

USER clear

EXPOSE 8000

CMD ["uvicorn", "backend.app.main:app", "--host", "0.0.0.0", "--port", "8000", "--no-access-log", "--no-server-header"]
