"""FastAPI entrypoint for the Vaani TTS Inference microservice."""

from __future__ import annotations

import logging
from contextlib import asynccontextmanager

from fastapi import Depends, FastAPI, HTTPException, Request

from .config import Settings, get_settings
from .schemas import (
    HealthResponse,
    ModelsResponse,
    RegisterModelRequest,
    RegisterModelResponse,
    SynthesizeRequest,
    SynthesizeResponse,
    VoicesResponse,
)
from .security import require_internal_api_key
from .service import AllowlistError, InferenceService

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
)
logger = logging.getLogger("vaani.inference")


def create_app(settings: Settings | None = None) -> FastAPI:
    """Construct the FastAPI application with singleton Kokoro & Engine B lifecycle."""
    resolved_settings = settings or get_settings()

    @asynccontextmanager
    async def lifespan(app_instance: FastAPI):
        service = InferenceService(resolved_settings)
        service.startup()
        app_instance.state.settings = resolved_settings
        app_instance.state.inference_service = service
        try:
            yield
        finally:
            service.shutdown()

    app_instance = FastAPI(
        title="Vaani TTS Inference Service",
        version="1.0.0",
        lifespan=lifespan,
    )
    app_instance.state.settings = resolved_settings

    def _get_service(request: Request) -> InferenceService:
        svc = getattr(request.app.state, "inference_service", None)
        if svc is None:
            raise HTTPException(status_code=503, detail="Inference service is not initialized")
        return svc

    @app_instance.get("/health", response_model=HealthResponse)
    async def health(request: Request) -> HealthResponse:
        return _get_service(request).health()

    @app_instance.get(
        "/internal/voices",
        response_model=VoicesResponse,
        dependencies=[Depends(require_internal_api_key)],
    )
    async def list_voices(request: Request) -> VoicesResponse:
        return _get_service(request).list_voices()

    @app_instance.get(
        "/internal/models",
        response_model=ModelsResponse,
        dependencies=[Depends(require_internal_api_key)],
    )
    async def list_models(request: Request) -> ModelsResponse:
        return _get_service(request).list_models()

    @app_instance.post(
        "/internal/synthesize",
        response_model=SynthesizeResponse,
        dependencies=[Depends(require_internal_api_key)],
    )
    async def synthesize(
        payload: SynthesizeRequest,
        request: Request,
    ) -> SynthesizeResponse:
        svc = _get_service(request)
        try:
            return await svc.synthesize(payload)
        except AllowlistError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
        except Exception as exc:
            logger.exception("Synthesis failed for model=%s", payload.model_version)
            raise HTTPException(status_code=500, detail=f"Synthesis failed: {exc}") from exc

    @app_instance.post(
        "/internal/models/register",
        response_model=RegisterModelResponse,
        dependencies=[Depends(require_internal_api_key)],
    )
    async def register_model(
        payload: RegisterModelRequest,
        request: Request,
    ) -> RegisterModelResponse:
        svc = _get_service(request)
        try:
            return svc.register_model(payload)
        except AllowlistError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc
        except FileNotFoundError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
        except Exception as exc:
            logger.exception("Failed registering Engine B model slug=%s", payload.slug)
            raise HTTPException(status_code=500, detail=f"Model registration failed: {exc}") from exc

    return app_instance


app = create_app()
