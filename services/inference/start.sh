#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/../.." && pwd)"

# Load root .env variables when not already explicitly provided in caller environment
if [[ -f "${REPO_ROOT}/.env" ]]; then
  set -a
  # shellcheck disable=SC1091
  source "${REPO_ROOT}/.env"
  set +a
fi

VENV_PY="${SCRIPT_DIR}/.venv/bin/python"
if [[ ! -x "${VENV_PY}" ]]; then
  VENV_PY="/Users/akshatshukla/Work/manwha/Aniflow/venv/bin/python"
fi

export PORT="${INFERENCE_PORT:-${PORT:-8100}}"
export HOST="${INFERENCE_HOST:-0.0.0.0}"

cd "${SCRIPT_DIR}"
exec "${VENV_PY}" -m uvicorn app.main:app --host "${HOST}" --port "${PORT}"
