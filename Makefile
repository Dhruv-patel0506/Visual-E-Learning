PY ?= backend/.venv/bin/python

setup:
	python3 -m venv backend/.venv && backend/.venv/bin/pip install -r backend/requirements-dev.txt
api:
	cd backend && ../$(PY) -m uvicorn app.main:app --reload
worker:
	cd backend && ../$(PY) -m app.worker
test:
	cd backend && ../$(PY) -m pytest -q
gallery:
	cd backend && ../$(PY) -m app.cli render ../docs/output-contract/visual_formats_gallery.spec.json ../docs/output-contract/visual_formats_gallery.standalone.html --inline

.PHONY: setup api worker test gallery
