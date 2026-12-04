"""FastAPI application entry point for Lotto 6/45 Science & EV Optimizer."""

from __future__ import annotations

from contextlib import asynccontextmanager
from pathlib import Path
from typing import AsyncIterator

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api.routes import router as api_router
from app.crawler.dhlottery import DhlotteryCrawler
from app.db import DEFAULT_DB_PATH, DEFAULT_SEED_PATH, LottoDatabase


def create_app(
    *,
    db_path: Path | str | None = None,
    seed_path: Path | str | None = None,
    crawler: DhlotteryCrawler | None = None,
) -> FastAPI:
    """Create and configure the FastAPI application with automatic offline seed initialization."""
    resolved_db_path = db_path if db_path is not None else DEFAULT_DB_PATH
    resolved_seed_path = seed_path if seed_path is not None else DEFAULT_SEED_PATH

    @asynccontextmanager
    async def lifespan(application: FastAPI) -> AsyncIterator[None]:
        application.state.db.seed_if_empty(resolved_seed_path)
        yield

    application = FastAPI(
        title="Lotto 6/45 Science & EV Optimizer API",
        version="1.0.0",
        description=(
            "통계적 무작위성 투명 검증(1/8,145,060) + 6대 가중치 모델 비교 + "
            "패리뮤추얼 게임이론 세후 기댓값(EV) 최적화 백엔드"
        ),
        lifespan=lifespan,
    )

    application.state.db = LottoDatabase(resolved_db_path)
    application.state.db.seed_if_empty(resolved_seed_path)
    application.state.crawler = crawler if crawler is not None else DhlotteryCrawler()
    application.state.popularity_cache = {}
    application.state.backtest_cache = {}

    application.add_middleware(
        CORSMiddleware,
        allow_origins=[
            "http://localhost:5173",
            "http://127.0.0.1:5173",
            "http://localhost:4173",
            "http://127.0.0.1:4173",
        ],
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    application.include_router(api_router)
    return application


app = create_app()
