from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.core.logger import app_logger
from app.api.deps import get_db
from app.core.llm_client import llm_client
from app.services.ai_schedule_service import ai_schedule_service
from app.schemas.ai import (
    AIScheduleRequest,
    AIScheduleResponse,
    AIRescheduleRequest,
    AIRescheduleResponse,
    AIRewriteReasonsRequest,
    AIRewriteReasonsResponse,
)

router = APIRouter()


@router.post(
    "/schedule",
    response_model=AIScheduleResponse,
    status_code=status.HTTP_200_OK,
    summary="신규 맞춤형 여행 일정 생성 (AI.md 7.1)",
    description=(
        "백엔드로부터 여행 조건(지역, 날짜, 테마 등)과 당일 기상 예보 데이터를 전달받아, "
        "RAG(Vector DB) 시맨틱 검색 ➡️ 지리적 위경도 동선 최적화 ➡️ LLM 일정 빌드 3단계를 거쳐 "
        "환각 없는 완성형 여행 일정 JSON을 생성합니다."
    ),
)
async def generate_schedule(
    req: AIScheduleRequest,
    db: AsyncSession = Depends(get_db),
):
    try:
        return await ai_schedule_service.generate_schedule(db, req)
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(e),
        )
    except Exception as e:
        app_logger.exception(f"❌ [일정 생성 시스템 오류] {e}")
        error_detail = (
            f"일정 생성 중 시스템 오류가 발생했습니다: {str(e)}"
            if settings.DEBUG
            else "일정 생성 처리 중 시스템 오류가 발생했습니다. 잠시 후 다시 시도해 주세요."
        )
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=error_detail,
        )


@router.post(
    "/reasons",
    response_model=AIRewriteReasonsResponse,
    status_code=status.HTTP_200_OK,
    summary="편집 저장 후 또는 조건 변경 시 동선 설명·추천 이유 재생성 (이슈 #43, #46)",
    description=(
        "일정 편집 저장 후 또는 인원·동행·이동수단 변경 시 기존 장소와 방문 순서는 그대로 유지하고, "
        "각 장소의 추천 이유(reason)와 일자별 동선 설명(routeDescription)만 다시 생성합니다."
    ),
)
async def rewrite_reasons(req: AIRewriteReasonsRequest):
    try:
        return await llm_client.rewrite_reasons(req)
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(e),
        )
    except Exception as e:
        app_logger.exception(f"❌ [동선 설명·추천 이유 재생성 시스템 오류] {e}")
        error_detail = (
            f"동선 설명·추천 이유 재생성 중 시스템 오류가 발생했습니다: {str(e)}"
            if settings.DEBUG
            else "동선 설명·추천 이유 재생성 처리 중 시스템 오류가 발생했습니다. 잠시 후 다시 시도해 주세요."
        )
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=error_detail,
        )


@router.post(
    "/reschedule",
    response_model=AIRescheduleResponse,
    status_code=status.HTTP_200_OK,
    summary="기상 악화 대응 실시간 대체 일정 재추천 (AI.md 7.2)",
    description=(
        "여행 중 갑작스러운 기상 악화(우천/폭설 등) 발생 시, 현재 사용자의 위경도 좌표 기준 "
        "반경 내 실내 안전 명소를 즉각 추출하여 대체 동선을 재산출합니다."
    ),
)
async def reschedule(
    req: AIRescheduleRequest,
    db: AsyncSession = Depends(get_db),
):
    try:
        return await ai_schedule_service.reschedule(db, req)
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(e),
        )
    except Exception as e:
        app_logger.exception(f"❌ [대체 일정 재추천 시스템 오류] {e}")
        error_detail = (
            f"대체 일정 재추천 중 시스템 오류가 발생했습니다: {str(e)}"
            if settings.DEBUG
            else "대체 일정 재추천 처리 중 시스템 오류가 발생했습니다. 잠시 후 다시 시도해 주세요."
        )
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=error_detail,
        )


@router.post(
    "/reasons",
    response_model=AIRewriteReasonsResponse,
    status_code=status.HTTP_200_OK,
    summary="편집 저장 후 또는 조건 변경 시 동선 설명·추천 이유 재생성 (이슈 #43, #46)",
    description=(
        "일정 편집 저장 후 또는 인원·동행·이동수단 변경 시 기존 장소와 방문 순서는 그대로 유지하고, "
        "각 장소의 추천 이유(reason)와 일자별 동선 설명(routeDescription)만 다시 생성합니다."
    ),
)
async def rewrite_reasons(req: AIRewriteReasonsRequest):
    try:
        return await llm_client.rewrite_reasons(req)
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(e),
        )
    except Exception as e:
        app_logger.exception(f"❌ [동선 설명·추천 이유 재생성 시스템 오류] {e}")
        error_detail = (
            f"동선 설명·추천 이유 재생성 중 시스템 오류가 발생했습니다: {str(e)}"
            if settings.DEBUG
            else "동선 설명·추천 이유 재생성 처리 중 시스템 오류가 발생했습니다. 잠시 후 다시 시도해 주세요."
        )
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=error_detail,
        )

